using NAPS2.Images.Gdi;
using NAPS2.Scan;
using NAPS2.Images;
namespace Printer.Worker;
public class ScanService(Devices devices, Action<object> emit)
{
    public static void Validate(ScanSettings settings)
    {
        if (string.IsNullOrWhiteSpace(settings.ScannerId) || settings.Driver is not ("wia" or "twain") || settings.Source is not ("glass" or "adf") || settings.Dpi is < 50 or > 1200 || settings.Color is not ("gray" or "color" or "bw") || !ScanAreas.IsKnown(settings.PageSize))
            throw new WorkerException("INVALID_PARAMS", "Invalid scanner, driver, source, resolution, color or page size.");
        if (settings.RegionMm is { } r && (new[] { r.X, r.Y, r.Width, r.Height }.Any(x => !double.IsFinite(x)) || r.X < 0 || r.Y < 0 || r.Width <= 0 || r.Height <= 0))
            throw new WorkerException("INVALID_REGION", "Scan region must have finite positive dimensions.");
        if (settings.PageSize != "full") ScanAreas.ValidateRegion(settings.RegionMm, ScanAreas.Resolve(settings.PageSize, null));
    }

    public async Task<ImageResult?> Acquire(string jobId, ScanSettings settings, string outputDirectory, bool preview, CancellationToken token)
    {
        Validate(settings);
        if (preview && settings.Source != "glass") throw new WorkerException("INVALID_SOURCE", "Preview requires the flatbed glass.");
        Directory.CreateDirectory(outputDirectory);
        await devices.HardwareGate.WaitAsync(token);
        try
        {
            var device = await devices.FindScanner(settings.ScannerId, settings.Driver, token);
            var controller = devices.Controller;
            var caps = await controller.GetCaps(device, token);
            var sourceCaps = settings.Source == "adf" ? caps.FeederCaps : caps.FlatbedCaps;
            // Preview always covers the driver's entire bed; the selected region
            // is only applied to committed scans, never to this preview image.
            var scanArea = ScanAreas.Resolve(preview ? "full" : settings.PageSize, sourceCaps?.PageSizeCaps?.ScanArea);
            if (!preview) ScanAreas.ValidateRegion(settings.RegionMm, scanArea);
            if (settings.Source == "adf" && caps.PaperSourceCaps?.SupportsFeeder != true || settings.Source == "glass" && caps.PaperSourceCaps?.SupportsFlatbed == false)
                throw new WorkerException("SOURCE_UNSUPPORTED", "The scanner driver does not report the requested source.");
            var dpi = settings.Dpi;
            if (preview)
            {
                var candidates = sourceCaps?.DpiCaps?.Values;
                dpi = candidates?.Where(x => x >= 75 && x <= 150).Order().FirstOrDefault() ?? 150;
                if (dpi == 0) dpi = candidates?.Order().FirstOrDefault() ?? 150;
            }
            if (sourceCaps?.DpiCaps?.Values is { Count: > 0 } allowed && !allowed.Contains(dpi)) throw new WorkerException("DPI_UNSUPPORTED", "Requested DPI is not reported by this scanner source.");
            var options = new ScanOptions
            {
                Device = device, Driver = device.Driver, PaperSource = settings.Source == "adf" ? PaperSource.Feeder : PaperSource.Flatbed,
                Dpi = dpi, PageSize = scanArea, UseNativeUI = false, MaxQuality = true,
                BitDepth = settings.Color switch { "color" => BitDepth.Color, "bw" => BitDepth.BlackAndWhite, _ => BitDepth.Grayscale },
                AutoDeskew = false, ExcludeBlankPages = false, CropToPageSize = true
            };
            emit(new { version = 1, @event = "progress", jobId, message = preview ? "Получение предварительного скана со стекла…" : "Сканирование…" });
            ImageResult? last = null;
            var pageNumber = 0;
            await foreach (var image in controller.Scan(options, token))
            {
                using (image)
                using (var bitmap = devices.ImageContext.RenderToBitmap(image))
                {
                    token.ThrowIfCancellationRequested();
                    // A full-bed frame is not a committed selected-region result.
                    // Prefix incomplete region intermediates so startup recovery never
                    // appends pixels outside the user's requested acquisition region.
                    var prefix = !preview && settings.RegionMm is not null ? ".pending-" : "";
                    var path = Path.Combine(outputDirectory, $"{prefix}{Guid.NewGuid():N}.png");
                    ImageService.WriteDurable(bitmap, path);
                    last = new(path, bitmap.Width, bitmap.Height, bitmap.HorizontalResolution, bitmap.VerticalResolution);
                    if (!preview && settings.RegionMm is { } region)
                    {
                        var x = (int)Math.Round(region.X * last.DpiX / 25.4);
                        var y = (int)Math.Round(region.Y * last.DpiY / 25.4);
                        var w = Math.Min(last.WidthPx - x, (int)Math.Round(region.Width * last.DpiX / 25.4));
                        var h = Math.Min(last.HeightPx - y, (int)Math.Round(region.Height * last.DpiY / 25.4));
                        var croppedPath = Path.Combine(outputDirectory, $"{Guid.NewGuid():N}.png");
                        var cropped = new ImageService().Render(new(path, croppedPath, new(x, y, w, h), 0, "png"));
                        File.Delete(path);
                        last = cropped;
                    }
                    if (preview) return last;
                    pageNumber++;
                    emit(new { version = 1, @event = "pageAcquired", jobId, pageNumber, last.FilePath, last.WidthPx, last.HeightPx, last.DpiX, last.DpiY });
                }
            }
            if (last is null) throw new WorkerException("NO_PAGES", "The scanner returned no pages.");
            return last;
        }
        finally { devices.HardwareGate.Release(); }
    }
}
