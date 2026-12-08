using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
namespace Printer.Worker;
public class ImageService
{
    public ImageResult Render(ImageRequest request)
    {
        if (request.Rotation is not (0 or 90 or 180 or 270) || request.Format is not ("png" or "jpg") || request.Quality is < 1 or > 100 || request.MaxDimension is < 1 or > 20000)
            throw new WorkerException("INVALID_PARAMS", "Invalid image rotation, format, quality or preview size.");
        var source = Path.GetFullPath(request.SourcePath);
        var output = Path.GetFullPath(request.OutputPath);
        if (string.Equals(source, output, StringComparison.OrdinalIgnoreCase)) throw new WorkerException("IMMUTABLE_SOURCE", "Output must differ from original.");
        if (!File.Exists(source)) throw new WorkerException("FILE_NOT_FOUND", "Source image was not found.");
        using var input = new Bitmap(source);
        if (request.Perspective is not null && request.Crop is not null)
            throw new WorkerException("INVALID_PARAMS", "Choose rectangular or perspective crop, not both.");
        var crop = request.Crop ?? new CropRect(0, 0, input.Width, input.Height);
        var values = new[] { crop.X, crop.Y, crop.Width, crop.Height };
        if (values.Any(x => !double.IsFinite(x) || x != Math.Floor(x)) || crop.X < 0 || crop.Y < 0 || crop.Width < 1 || crop.Height < 1 || crop.X + crop.Width > input.Width || crop.Y + crop.Height > input.Height)
            throw new WorkerException("INVALID_CROP", "Crop must contain whole source pixels within the image.");
        using var cropped = request.Perspective is { } corners
            ? PerspectiveTransform.Rectify(input, corners, request.MaxDimension)
            : input.Clone(new Rectangle((int)crop.X, (int)crop.Y, (int)crop.Width, (int)crop.Height), PixelFormat.Format32bppArgb);
        var dpiX = ValidDpi(request.Perspective is null ? input.HorizontalResolution : cropped.HorizontalResolution);
        var dpiY = ValidDpi(request.Perspective is null ? input.VerticalResolution : cropped.VerticalResolution);
        cropped.RotateFlip(request.Rotation switch { 90 => RotateFlipType.Rotate90FlipNone, 180 => RotateFlipType.Rotate180FlipNone, 270 => RotateFlipType.Rotate270FlipNone, _ => RotateFlipType.RotateNoneFlipNone });
        if (request.Rotation is 90 or 270) (dpiX, dpiY) = (dpiY, dpiX);
        var ratio = request.MaxDimension is { } max ? Math.Min(1.0, (double)max / Math.Max(cropped.Width, cropped.Height)) : 1.0;
        using var rendered = new Bitmap(Math.Max(1, (int)Math.Round(cropped.Width * ratio)), Math.Max(1, (int)Math.Round(cropped.Height * ratio)), PixelFormat.Format24bppRgb);
        rendered.SetResolution((float)(dpiX * ratio), (float)(dpiY * ratio));
        using (var graphics = Graphics.FromImage(rendered))
        {
            graphics.Clear(Color.White);
            graphics.CompositingMode = CompositingMode.SourceOver;
            graphics.InterpolationMode = ratio < 1 ? InterpolationMode.HighQualityBicubic : InterpolationMode.NearestNeighbor;
            graphics.PixelOffsetMode = PixelOffsetMode.Half;
            graphics.DrawImage(cropped, new Rectangle(0, 0, rendered.Width, rendered.Height), 0, 0, cropped.Width, cropped.Height, GraphicsUnit.Pixel);
        }
        WriteDurable(rendered, output, request.Format, request.Quality ?? 82);
        return new(output, rendered.Width, rendered.Height, rendered.HorizontalResolution, rendered.VerticalResolution);
    }

    public static void WriteDurable(Bitmap bitmap, string output, string format = "png", int quality = 82)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(output))!);
        var temporary = output + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                if (format == "jpg")
                {
                    var codec = ImageCodecInfo.GetImageEncoders().Single(x => x.FormatID == ImageFormat.Jpeg.Guid);
                    using var parameters = new EncoderParameters(1);
                    parameters.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
                    bitmap.Save(stream, codec, parameters);
                }
                else bitmap.Save(stream, ImageFormat.Png);
                stream.Flush(true);
            }
            File.Move(temporary, output, false);
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }
    private static double ValidDpi(float dpi) => float.IsFinite(dpi) && dpi > 0 ? dpi : 96;
}
