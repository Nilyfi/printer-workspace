using System.Text.Json;
namespace Printer.Worker;

public record CropRect(double X, double Y, double Width, double Height);
public record SourcePoint(double X, double Y);
public record ImageRequest(string SourcePath, string OutputPath, CropRect? Crop, int Rotation, string Format, int? Quality = null, int? MaxDimension = null, SourcePoint[]? Perspective = null);
public record ImageResult(string FilePath, int WidthPx, int HeightPx, double DpiX, double DpiY);
public record PdfRenderRequest(string SourcePath, string OutputPath, int PageIndex, int MaxDimension = 1000);
public record ScanSettings(string ScannerId, string Driver, string Source, int Dpi, string Color, string PageSize, CropRect? RegionMm = null);
public record PrintRequest(string PdfPath, string PrinterId, string Color, string Orientation, string PaperSizeId, string PaperTypeId, string JobName);
public record WorkerRequest(int Version, string RequestId, string Method, JsonElement Params);
public class WorkerException(string code, string message) : Exception(message) { public string Code { get; } = code; }
