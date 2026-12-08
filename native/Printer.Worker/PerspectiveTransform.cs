using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace Printer.Worker;

/// <summary>Inverse homography with bilinear sampling; source files remain immutable.</summary>
public static class PerspectiveTransform
{
    public static Bitmap Rectify(Bitmap input, SourcePoint[] points, int? maxDimension)
    {
        Validate(points, input.Width, input.Height);
        var length = (SourcePoint a, SourcePoint b) => Math.Sqrt(Math.Pow(a.X - b.X, 2) + Math.Pow(a.Y - b.Y, 2));
        var width = Math.Max(1, (int)Math.Round(Math.Max(length(points[0], points[1]), length(points[3], points[2])), MidpointRounding.AwayFromZero));
        var height = Math.Max(1, (int)Math.Round(Math.Max(length(points[0], points[3]), length(points[1], points[2])), MidpointRounding.AwayFromZero));
        var ratio = maxDimension is { } max ? Math.Min(1.0, (double)max / Math.Max(width, height)) : 1;
        var targetWidth = Math.Max(1, (int)Math.Round(width * ratio));
        var targetHeight = Math.Max(1, (int)Math.Round(height * ratio));
        // Includes the HP's full flatbed at its 1200-DPI optical resolution.
        if ((long)input.Width * input.Height > 200_000_000 || (long)targetWidth * targetHeight > 200_000_000)
            throw new WorkerException("IMAGE_TOO_LARGE", "Perspective images are limited to 200 million pixels.");
        var p0 = points[0]; var p1 = points[1]; var p2 = points[2]; var p3 = points[3];
        var inputWidth = input.Width; var inputHeight = input.Height;
        var dx1 = p1.X - p2.X; var dx2 = p3.X - p2.X; var dx3 = p0.X - p1.X + p2.X - p3.X;
        var dy1 = p1.Y - p2.Y; var dy2 = p3.Y - p2.Y; var dy3 = p0.Y - p1.Y + p2.Y - p3.Y;
        var denominator = dx1 * dy2 - dx2 * dy1;
        var g = (dx3 * dy2 - dx2 * dy3) / denominator;
        var h = (dx1 * dy3 - dx3 * dy1) / denominator;
        var a = p1.X - p0.X + g * p1.X; var b = p3.X - p0.X + h * p3.X;
        var d = p1.Y - p0.Y + g * p1.Y; var e = p3.Y - p0.Y + h * p3.Y;
        using var source = input.Clone(new Rectangle(0, 0, input.Width, input.Height), PixelFormat.Format32bppArgb);
        var sourceData = source.LockBits(new Rectangle(0, 0, source.Width, source.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        var result = new Bitmap(targetWidth, targetHeight, PixelFormat.Format24bppRgb);
        try
        {
            var pixels = new byte[sourceData.Stride * source.Height];
            Marshal.Copy(sourceData.Scan0, pixels, 0, pixels.Length);
            var outputData = result.LockBits(new Rectangle(0, 0, targetWidth, targetHeight), ImageLockMode.WriteOnly, PixelFormat.Format24bppRgb);
            try
            {
                var output = new byte[outputData.Stride * targetHeight];
                Parallel.For(0, targetHeight, new ParallelOptions { MaxDegreeOfParallelism = 4 }, y =>
                {
                    var v = (y + .5) / targetHeight;
                    for (var x = 0; x < targetWidth; x++)
                    {
                        var u = (x + .5) / targetWidth;
                        var w = g * u + h * v + 1;
                        var sx = Math.Clamp((a * u + b * v + p0.X) / w - .5, 0, inputWidth - 1);
                        var sy = Math.Clamp((d * u + e * v + p0.Y) / w - .5, 0, inputHeight - 1);
                        var x0 = (int)sx; var y0 = (int)sy;
                        var x1 = Math.Min(x0 + 1, inputWidth - 1); var y1 = Math.Min(y0 + 1, inputHeight - 1);
                        var fx = sx - x0; var fy = sy - y0;
                        var i00 = y0 * sourceData.Stride + x0 * 4; var i10 = y0 * sourceData.Stride + x1 * 4;
                        var i01 = y1 * sourceData.Stride + x0 * 4; var i11 = y1 * sourceData.Stride + x1 * 4;
                        for (var channel = 0; channel < 3; channel++)
                        {
                            double sample(int index) => (pixels[index + channel] * pixels[index + 3] + 255.0 * (255 - pixels[index + 3])) / 255;
                            var top = sample(i00) * (1 - fx) + sample(i10) * fx;
                            var bottom = sample(i01) * (1 - fx) + sample(i11) * fx;
                            output[y * outputData.Stride + x * 3 + channel] = (byte)Math.Clamp((int)Math.Round(top * (1 - fy) + bottom * fy), 0, 255);
                        }
                    }
                });
                Marshal.Copy(output, 0, outputData.Scan0, output.Length);
            }
            finally { result.UnlockBits(outputData); }
            var dpiX = float.IsFinite(input.HorizontalResolution) && input.HorizontalResolution > 0 ? input.HorizontalResolution : 96;
            var dpiY = float.IsFinite(input.VerticalResolution) && input.VerticalResolution > 0 ? input.VerticalResolution : 96;
            result.SetResolution((float)(dpiX * targetWidth / width), (float)(dpiY * targetHeight / height));
            return result;
        }
        catch { result.Dispose(); throw; }
        finally { source.UnlockBits(sourceData); }
    }

    public static void Validate(SourcePoint[] points, int width, int height)
    {
        if (points.Length != 4 || points.Any(p => p is null || !double.IsFinite(p.X) || !double.IsFinite(p.Y) || p.X < 0 || p.Y < 0 || p.X > width || p.Y > height))
            throw new WorkerException("INVALID_PERSPECTIVE", "Four source-image corners are required.");
        for (var i = 0; i < 4; i++)
        {
            var a = points[i]; var b = points[(i + 1) % 4]; var c = points[(i + 2) % 4];
            if ((b.X - a.X) * (c.Y - b.Y) - (b.Y - a.Y) * (c.X - b.X) < 1 || Math.Pow(b.X - a.X, 2) + Math.Pow(b.Y - a.Y, 2) < 1)
                throw new WorkerException("INVALID_PERSPECTIVE", "Corners must form a convex clockwise quadrilateral.");
        }
    }
}
