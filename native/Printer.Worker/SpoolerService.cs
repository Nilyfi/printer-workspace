using System.Runtime.InteropServices;
using System.Drawing.Printing;
namespace Printer.Worker;

public static class SpoolerService
{
    internal static string ReadMediaName(IntPtr pointer, int characters) => Marshal.PtrToStringUni(pointer, characters)!.Split('\0')[0].Trim();
    public record MediaType(string Id, string Name);
    public static MediaType[] MediaTypes(string printer)
    {
        var count = DeviceCapabilities(printer, null, 35, IntPtr.Zero, IntPtr.Zero);
        if (count <= 0 || count > 1024) return [new("default", "По умолчанию драйвера")];
        var ids = Marshal.AllocHGlobal(count * 4);
        var names = Marshal.AllocHGlobal(count * 64 * 2);
        try
        {
            if (DeviceCapabilities(printer, null, 35, ids, IntPtr.Zero) != count || DeviceCapabilities(printer, null, 34, names, IntPtr.Zero) != count)
                return [new("default", "По умолчанию драйвера")];
            return Enumerable.Range(0, count).Select(i => new MediaType(Marshal.ReadInt32(ids, i * 4).ToString(), ReadMediaName(names + i * 128, 64))).ToArray();
        }
        finally { Marshal.FreeHGlobal(ids); Marshal.FreeHGlobal(names); }
    }

    public static void ApplyMediaType(PrinterSettings printer, PageSettings page, string id)
    {
        if (id == "default") return;
        if (!int.TryParse(id, out var media)) throw new WorkerException("PAPER_TYPE_UNSUPPORTED", "Invalid paper media type.");
        var handle = printer.GetHdevmode(page);
        try
        {
            var memory = GlobalLock(handle);
            if (memory == IntPtr.Zero) throw new WorkerException("DRIVER_ERROR", "Unable to lock printer settings.");
            try
            {
                if ((ushort)Marshal.ReadInt16(memory, 68) < 200) throw new WorkerException("DRIVER_ERROR", "Printer DEVMODE does not expose media type.");
                Marshal.WriteInt32(memory, 72, Marshal.ReadInt32(memory, 72) | 0x02000000);
                Marshal.WriteInt32(memory, 196, media);
            }
            finally { GlobalUnlock(handle); }
            printer.SetHdevmode(handle);
            page.SetHdevmode(handle);
        }
        finally { GlobalFree(handle); }
    }

    [DllImport("winspool.drv", EntryPoint = "DeviceCapabilitiesW", CharSet = CharSet.Unicode)]
    private static extern int DeviceCapabilities(string device, string? port, short capability, IntPtr output, IntPtr devmode);
    [DllImport("kernel32.dll")] private static extern IntPtr GlobalLock(IntPtr handle);
    [DllImport("kernel32.dll")] private static extern bool GlobalUnlock(IntPtr handle);
    [DllImport("kernel32.dll")] private static extern IntPtr GlobalFree(IntPtr handle);
}
