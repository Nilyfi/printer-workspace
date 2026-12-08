using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;

namespace Printer.Worker;

// Reads only the dedicated HP LEDM management interface. It never opens the
// printer's print/scan pipes, submits a print job, or sends a settings request.
internal static class HpLedmUsb
{
    private static readonly Guid LedmInterface = new("03ED8E60-777A-48C8-903E-73A76923F00A");
    private const int MaxResponseBytes = 1024 * 1024;

    internal static string? ReadSupplies(string printerId)
    {
        using var queue = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Control\Print\Printers\" + printerId + @"\PnPData");
        if (queue?.GetValue("DeviceContainerId") is not byte[] { Length: 16 } containerBytes) return null;
        var container = new Guid(containerBytes);
        var path = FindInterface(container);
        if (path is null) return null;
        using var file = CreateFile(path, 0xc0000000, 3, IntPtr.Zero, 3, 0x40000000, IntPtr.Zero);
        if (file.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error());
        if (!WinUsb_Initialize(file, out var usb)) throw new Win32Exception(Marshal.GetLastWin32Error());
        try
        {
            if (!WinUsb_QueryInterfaceSettings(usb, 0, out var descriptor)) throw new Win32Exception(Marshal.GetLastWin32Error());
            byte input = 0, output = 0;
            for (byte index = 0; index < descriptor.EndpointCount; index++)
            {
                if (!WinUsb_QueryPipe(usb, 0, index, out var pipe)) throw new Win32Exception(Marshal.GetLastWin32Error());
                if (pipe.Type != 2) continue; // bulk pipes only; interrupt events are not needed
                // Per-handle host I/O timeout; this does not change printer settings.
                uint timeout = 1000;
                if (!WinUsb_SetPipePolicy(usb, pipe.Id, 3, sizeof(uint), ref timeout)) throw new Win32Exception(Marshal.GetLastWin32Error());
                if ((pipe.Id & 0x80) != 0) input = pipe.Id;
                else output = pipe.Id;
            }
            if (input == 0 || output == 0) throw new InvalidDataException("HP LEDM bulk endpoints are unavailable.");
            // This is the same GET framing used by the installed HP USB Bidi
            // extension. No PJL, reset, scan, print, or PUT/POST commands.
            var request = Encoding.ASCII.GetBytes("GET /DevMgmt/ConsumableConfigDyn.xml HTTP/1.1\r\nHOST:localhost\r\n\r\n");
            if (!WinUsb_WritePipe(usb, output, request, (uint)request.Length, out var written, IntPtr.Zero) || written != request.Length)
                throw new Win32Exception(Marshal.GetLastWin32Error());
            var timer = Stopwatch.StartNew();
            using var response = new MemoryStream();
            var buffer = new byte[512];
            while (timer.Elapsed < TimeSpan.FromSeconds(6))
            {
                if (!WinUsb_ReadPipe(usb, input, buffer, (uint)buffer.Length, out var length, IntPtr.Zero))
                    throw new Win32Exception(Marshal.GetLastWin32Error());
                if (length > 0)
                {
                    if (response.Length + length > MaxResponseBytes) throw new InvalidDataException("HP response is too large.");
                    response.Write(buffer, 0, (int)length);
                    if (TryReadHttpBody(response.ToArray(), out var body)) return body;
                }
                else Thread.Sleep(10); // some firmware emits empty USB transfers between response blocks
            }
            throw new TimeoutException("HP LEDM supplies response was incomplete.");
        }
        finally { WinUsb_Free(usb); }
    }

    private static string? FindInterface(Guid container)
    {
        var guid = LedmInterface;
        var set = SetupDiGetClassDevs(ref guid, null, IntPtr.Zero, 0x12); // PRESENT | DEVICEINTERFACE
        if (set == new IntPtr(-1)) throw new Win32Exception(Marshal.GetLastWin32Error());
        try
        {
            for (uint index = 0; index < 64; index++)
            {
                var data = new DeviceInterfaceData { Size = Marshal.SizeOf<DeviceInterfaceData>() };
                if (!SetupDiEnumDeviceInterfaces(set, IntPtr.Zero, ref guid, index, ref data))
                {
                    if (Marshal.GetLastWin32Error() == 259) return null;
                    throw new Win32Exception(Marshal.GetLastWin32Error());
                }
                var device = new DeviceInfoData { Size = Marshal.SizeOf<DeviceInfoData>() };
                SetupDiGetDeviceInterfaceDetail(set, ref data, IntPtr.Zero, 0, out var size, ref device);
                if (size is < 8 or > 64 * 1024) throw new InvalidDataException("Invalid USB device path length.");
                var detail = Marshal.AllocHGlobal((int)size);
                try
                {
                    Marshal.WriteInt32(detail, IntPtr.Size == 8 ? 8 : 6);
                    if (!SetupDiGetDeviceInterfaceDetail(set, ref data, detail, size, out _, ref device)) throw new Win32Exception(Marshal.GetLastWin32Error());
                    var id = new StringBuilder(1024);
                    if (!SetupDiGetDeviceInstanceId(set, ref device, id, id.Capacity, out _)) throw new Win32Exception(Marshal.GetLastWin32Error());
                    using var instance = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Enum\" + id);
                    // A queue's Windows device container must match this interface.
                    // A model-name match alone could read a different physical printer.
                    if (!Guid.TryParse(instance?.GetValue("ContainerID") as string, out var candidate) || candidate != container) continue;
                    if (!string.Equals(instance?.GetValue("Service") as string, "WINUSB", StringComparison.OrdinalIgnoreCase)) continue;
                    return Marshal.PtrToStringUni(detail + 4);
                }
                finally { Marshal.FreeHGlobal(detail); }
            }
            return null;
        }
        finally { SetupDiDestroyDeviceInfoList(set); }
    }

    internal static bool TryReadHttpBody(byte[] bytes, out string body)
    {
        body = "";
        // A previously closed management client may have left an incomplete
        // response in the device. HP's own Bidi reader also searches for HTTP.
        var start = -1;
        for (var i = 0; i < bytes.Length - 4; i++)
            if (bytes[i] == 'H' && bytes[i + 1] == 'T' && bytes[i + 2] == 'T' && bytes[i + 3] == 'P' && bytes[i + 4] == '/') { start = i; break; }
        if (start < 0) { if (bytes.Length > 64 * 1024) throw new InvalidDataException("HP HTTP response is missing."); return false; }
        var headerEnd = -1;
        for (var i = start; i < bytes.Length - 3; i++)
            if (bytes[i] == 13 && bytes[i + 1] == 10 && bytes[i + 2] == 13 && bytes[i + 3] == 10) { headerEnd = i; break; }
        if (headerEnd < 0) { if (bytes.Length - start > 16 * 1024) throw new InvalidDataException("HP HTTP header is too large."); return false; }
        var lines = Encoding.ASCII.GetString(bytes, start, headerEnd - start).Split("\r\n");
        if (!(lines[0].StartsWith("HTTP/1.1 200 ", StringComparison.Ordinal) || lines[0].StartsWith("HTTP/1.0 200 ", StringComparison.Ordinal)))
            throw new InvalidDataException("HP supplies endpoint did not return HTTP 200.");
        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var line in lines.Skip(1))
        {
            var colon = line.IndexOf(':');
            if (colon > 0) headers[line[..colon].Trim()] = line[(colon + 1)..].Trim();
        }
        var offset = headerEnd + 4;
        if (headers.TryGetValue("Transfer-Encoding", out var encoding) && encoding.Equals("chunked", StringComparison.OrdinalIgnoreCase))
        {
            using var decoded = new MemoryStream();
            while (true)
            {
                var end = -1;
                for (var i = offset; i < bytes.Length - 1; i++) if (bytes[i] == 13 && bytes[i + 1] == 10) { end = i; break; }
                if (end < 0) return false;
                var chunk = Encoding.ASCII.GetString(bytes, offset, end - offset).Split(';')[0];
                if (!int.TryParse(chunk, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var size) || size < 0 || size > MaxResponseBytes)
                    throw new InvalidDataException("Invalid HP HTTP chunk size.");
                offset = end + 2;
                if (size == 0)
                {
                    if (offset + 2 > bytes.Length) return false;
                    if (bytes[offset] != 13 || bytes[offset + 1] != 10) throw new InvalidDataException("HP HTTP trailers are unsupported.");
                    body = Encoding.UTF8.GetString(decoded.ToArray());
                    return true;
                }
                if ((long)offset + size + 2 > bytes.Length) return false;
                if (bytes[offset + size] != 13 || bytes[offset + size + 1] != 10) throw new InvalidDataException("Invalid HP HTTP chunk delimiter.");
                decoded.Write(bytes, offset, size);
                offset += size + 2;
            }
        }
        if (!headers.TryGetValue("Content-Length", out var value) || !int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var length) || length < 0 || length > MaxResponseBytes)
            throw new InvalidDataException("HP supplies response has no valid length.");
        if ((long)offset + length > bytes.Length) return false;
        body = Encoding.UTF8.GetString(bytes, offset, length);
        return true;
    }

    [StructLayout(LayoutKind.Sequential)] private struct DeviceInterfaceData { public int Size; public Guid InterfaceClass; public int Flags; public IntPtr Reserved; }
    [StructLayout(LayoutKind.Sequential)] private struct DeviceInfoData { public int Size; public Guid Class; public int DevInst; public IntPtr Reserved; }
    [StructLayout(LayoutKind.Sequential, Pack = 1)] private struct InterfaceDescriptor { public byte Length, Type, Number, Alternate, EndpointCount, Class, Subclass, Protocol, Index; }
    [StructLayout(LayoutKind.Sequential)] private struct PipeInfo { public int Type; public byte Id; public ushort PacketSize; public byte Interval; }
    [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr SetupDiGetClassDevs(ref Guid guid, string? enumerator, IntPtr parent, uint flags);
    [DllImport("setupapi.dll", SetLastError = true)] private static extern bool SetupDiEnumDeviceInterfaces(IntPtr set, IntPtr device, ref Guid guid, uint index, ref DeviceInterfaceData data);
    [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool SetupDiGetDeviceInterfaceDetail(IntPtr set, ref DeviceInterfaceData data, IntPtr detail, uint size, out uint required, ref DeviceInfoData device);
    [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool SetupDiGetDeviceInstanceId(IntPtr set, ref DeviceInfoData device, StringBuilder instanceId, int size, out int required);
    [DllImport("setupapi.dll")] private static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern SafeFileHandle CreateFile(string path, uint access, uint sharing, IntPtr security, uint creation, uint flags, IntPtr template);
    [DllImport("winusb.dll", SetLastError = true)] private static extern bool WinUsb_Initialize(SafeFileHandle file, out IntPtr usb);
    [DllImport("winusb.dll")] private static extern bool WinUsb_Free(IntPtr usb);
    [DllImport("winusb.dll", SetLastError = true)] private static extern bool WinUsb_QueryInterfaceSettings(IntPtr usb, byte alternate, out InterfaceDescriptor descriptor);
    [DllImport("winusb.dll", SetLastError = true)] private static extern bool WinUsb_QueryPipe(IntPtr usb, byte alternate, byte index, out PipeInfo pipe);
    [DllImport("winusb.dll", SetLastError = true)] private static extern bool WinUsb_SetPipePolicy(IntPtr usb, byte pipe, uint policy, uint size, ref uint value);
    [DllImport("winusb.dll", SetLastError = true)] private static extern bool WinUsb_WritePipe(IntPtr usb, byte pipe, byte[] buffer, uint length, out uint transferred, IntPtr overlapped);
    [DllImport("winusb.dll", SetLastError = true)] private static extern bool WinUsb_ReadPipe(IntPtr usb, byte pipe, byte[] buffer, uint length, out uint transferred, IntPtr overlapped);
}
