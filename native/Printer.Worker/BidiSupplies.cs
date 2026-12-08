using System.Runtime.InteropServices;

namespace Printer.Worker;

internal static class BidiSupplies
{
    private const uint BidiAccessUser = 0x2;
    // Microsoft IBidiSpl2. Only Get is exposed here; no Set or maintenance calls.
    internal static string Read(string printerId)
    {
        var type = Type.GetTypeFromCLSID(new Guid("2A614240-A4C5-4C33-BD87-1BC709331639"), throwOnError: true)!;
        var bidi = (IBidiSpl2)Activator.CreateInstance(type)!;
        var bound = false;
        try
        {
            Marshal.ThrowExceptionForHR(bidi.BindDevice(printerId, BidiAccessUser));
            bound = true;
            Marshal.ThrowExceptionForHR(bidi.SendRecvXMLString("<bidi:Get xmlns:bidi=\"http://schemas.microsoft.com/windows/2005/03/printing/bidi\"><Query schema=\"\\Printer.Consumables\"/></bidi:Get>", out var response));
            return response;
        }
        finally
        {
            if (bound) bidi.UnbindDevice();
            Marshal.FinalReleaseComObject(bidi);
        }
    }

    [ComImport, Guid("0E8F51B8-8273-4906-8E7B-BE453FFD2E2B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IBidiSpl2
    {
        [PreserveSig] int BindDevice([MarshalAs(UnmanagedType.LPWStr)] string device, uint access);
        [PreserveSig] int UnbindDevice();
        [PreserveSig] int SendRecvXMLString([MarshalAs(UnmanagedType.BStr)] string request, [MarshalAs(UnmanagedType.BStr)] out string response);
        [PreserveSig] int SendRecvXMLStream(IntPtr request, out IntPtr response);
    }
}
