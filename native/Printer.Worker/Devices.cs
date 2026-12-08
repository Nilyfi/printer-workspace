using System.Drawing.Printing;
using NAPS2.Images.Gdi;
using NAPS2.Scan;
namespace Printer.Worker;

public sealed class Devices : IDisposable
{
    public GdiImageContext ImageContext { get; } = new();
    public ScanningContext Context { get; }
    public ScanController Controller { get; }
    public SemaphoreSlim HardwareGate { get; } = new(1, 1);
    public Devices()
    {
        Context = new(ImageContext);
        Context.SetUpWin32Worker();
        Controller = new(Context);
    }
    public async Task<ScanDevice> FindScanner(string id, string driver, CancellationToken token)
    {
        var list = await Controller.GetDeviceList(driver == "twain" ? Driver.Twain : Driver.Wia);
        token.ThrowIfCancellationRequested();
        return list.SingleOrDefault(x => x.ID == id) ?? throw new WorkerException("SCANNER_NOT_FOUND", "Selected scanner is no longer available. Refresh devices.");
    }
    public async Task<object> List(bool includeTwain, CancellationToken token)
    {
        var warnings = new List<string>();
        var printers = new List<object>();
        foreach (string name in PrinterSettings.InstalledPrinters)
        {
            try
            {
                var p = new PrinterSettings { PrinterName = name };
                var sizes = p.PaperSizes.Cast<PaperSize>().Select(s => new { id = s.RawKind.ToString(), name = s.PaperName, widthMm = Math.Round(s.Width * 0.254, 1), heightMm = Math.Round(s.Height * 0.254, 1) }).ToArray();
                printers.Add(new { id = name, name, isDefault = p.IsDefaultPrinter, capabilities = new { color = p.SupportsColor, maxCopies = Math.Max(1, (int)p.MaximumCopies), paperSizes = sizes, paperTypes = SpoolerService.MediaTypes(name) } });
            }
            catch (Exception e) { warnings.Add($"Printer {name}: {e.Message}"); }
        }
        var scanners = new List<object>();
        await HardwareGate.WaitAsync(token);
        try
        {
            foreach (var driver in includeTwain ? new[] { Driver.Wia, Driver.Twain } : new[] { Driver.Wia })
            {
                try
                {
                    foreach (var d in await Controller.GetDeviceList(driver))
                    {
                        try
                        {
                            var caps = await Controller.GetCaps(d, token);
                            var sources = new List<string>();
                            if (caps.PaperSourceCaps?.SupportsFlatbed == true) sources.Add("glass");
                            if (caps.PaperSourceCaps?.SupportsFeeder == true) sources.Add("adf");
                            var dpi = (caps.FlatbedCaps?.DpiCaps?.CommonValues ?? caps.FlatbedCaps?.DpiCaps?.Values)?.ToArray() ?? [];
                            var feederDpi = (caps.FeederCaps?.DpiCaps?.CommonValues ?? caps.FeederCaps?.DpiCaps?.Values)?.ToArray();
                            scanners.Add(new { id = d.ID, name = d.Name, driver = driver == Driver.Wia ? "wia" : "twain", sources, dpi, feederDpi, scanAreas = ScanAreas.List(caps.FlatbedCaps?.PageSizeCaps?.ScanArea), feederScanAreas = ScanAreas.List(caps.FeederCaps?.PageSizeCaps?.ScanArea), regionMode = "software", verified = false });
                        }
                        catch (Exception e) when (e is not OperationCanceledException) { warnings.Add($"Scanner {d.Name}: capabilities unavailable: {e.Message}"); }
                    }
                }
                catch (Exception e) when (e is not OperationCanceledException) { warnings.Add($"{driver} enumeration: {e.Message}"); }
            }
        }
        finally { HardwareGate.Release(); }
        return new { printers, scanners, warnings };
    }
    public void Dispose() { Context.Dispose(); HardwareGate.Dispose(); }
    public static object Margins(string printerId, string paperSizeId)
    {
        var printer = new PrinterSettings { PrinterName = printerId };
        if (!printer.IsValid) throw new WorkerException("PRINTER_NOT_FOUND", "Selected printer is unavailable.");
        var paper = printer.PaperSizes.Cast<PaperSize>().FirstOrDefault(p => p.RawKind.ToString() == paperSizeId) ?? throw new WorkerException("PAPER_SIZE_UNSUPPORTED", "Selected paper size is unavailable.");
        var settings = new PageSettings(printer) { PaperSize = paper, Landscape = false };
        var area = settings.PrintableArea;
        return new { left = Math.Max(0, area.Left * .254), top = Math.Max(0, area.Top * .254), right = Math.Max(0, (paper.Width - area.Right) * .254), bottom = Math.Max(0, (paper.Height - area.Bottom) * .254) };
    }
}
