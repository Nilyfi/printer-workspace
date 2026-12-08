using NAPS2.Images;
using NAPS2.Scan;

namespace Printer.Worker;

public record ScanAreaInfo(string Id, string Name, double WidthMm, double HeightMm);

public static class ScanAreas
{
    private static readonly (string Id, string Name, PageSize Size)[] Presets =
    [
        ("A4", "A4", PageSize.A4),
        ("Letter", "Letter", PageSize.Letter),
        ("A5", "A5", PageSize.A5),
        ("Photo10x15", "Фото 10 × 15 см", new PageSize(100, 150, PageSizeUnit.Millimetre))
    ];

    public static ScanAreaInfo[] List(PageSize? reported)
    {
        if (reported is null) return [];
        var width = (double)reported.WidthInMm;
        var height = (double)reported.HeightInMm;
        var result = new List<ScanAreaInfo> { new("full", "Вся область сканирования", width, height) };
        result.AddRange(Presets.Where(p => (double)p.Size.WidthInMm <= width + .05 && (double)p.Size.HeightInMm <= height + .05)
            .Select(p => new ScanAreaInfo(p.Id, p.Name, (double)p.Size.WidthInMm, (double)p.Size.HeightInMm)));
        return result.ToArray();
    }

    public static bool IsKnown(string id) => id == "full" || Presets.Any(p => p.Id == id);

    public static PageSize Resolve(string id, PageSize? reported)
    {
        if (id == "full") return reported ?? throw new WorkerException("SCAN_AREA_UNAVAILABLE", "The driver did not report the full scanning area. Select a paper size.");
        var preset = Presets.FirstOrDefault(p => p.Id == id);
        if (preset.Size is null) throw new WorkerException("INVALID_PARAMS", "Unknown scanning area.");
        if (reported is not null && !List(reported).Any(p => p.Id == id))
            throw new WorkerException("SCAN_AREA_UNSUPPORTED", "Selected scanning area exceeds the area reported by the driver.");
        return preset.Size;
    }

    public static void ValidateRegion(CropRect? rect, PageSize area)
    {
        if (rect is { } r && (r.X + r.Width > (double)area.WidthInMm + .05 || r.Y + r.Height > (double)area.HeightInMm + .05))
            throw new WorkerException("INVALID_REGION", "Scan region must fit within the selected scanning area.");
    }
}
