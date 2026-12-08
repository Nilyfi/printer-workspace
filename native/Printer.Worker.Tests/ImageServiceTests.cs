using System.Drawing;
using System.Drawing.Imaging;
using System.Security.Cryptography;
using Printer.Worker;
using Xunit;

namespace Printer.Worker.Tests;

public class ImageServiceTests : IDisposable
{
    private readonly string directory = Path.Combine(Path.GetTempPath(), "worker-tests-" + Guid.NewGuid());
    public ImageServiceTests() => Directory.CreateDirectory(directory);
    public void Dispose() => Directory.Delete(directory, true);

    [Fact]
    public void CropThenRotateUsesSourcePixelsAndPreservesPhysicalResolution()
    {
        var source = Path.Combine(directory, "исходник.png");
        var output = Path.Combine(directory, "результат.png");
        using (var bitmap = new Bitmap(4, 3))
        {
            bitmap.SetResolution(300, 150);
            using var g = Graphics.FromImage(bitmap);
            g.Clear(Color.White);
            bitmap.SetPixel(1, 0, Color.Red);
            bitmap.SetPixel(2, 0, Color.Blue);
            bitmap.SetPixel(1, 2, Color.Green);
            bitmap.SetPixel(2, 2, Color.Yellow);
            bitmap.Save(source, ImageFormat.Png);
        }
        var before = SHA256.HashData(File.ReadAllBytes(source));
        var result = new ImageService().Render(new(source, output, new(1, 0, 2, 3), 90, "png"));
        using var actual = new Bitmap(output);
        Assert.Equal(3, result.WidthPx);
        Assert.Equal(2, result.HeightPx);
        Assert.Equal(Color.Green.ToArgb(), actual.GetPixel(0, 0).ToArgb());
        Assert.Equal(Color.Red.ToArgb(), actual.GetPixel(2, 0).ToArgb());
        Assert.InRange(result.DpiX, 149.9, 150.1);
        Assert.InRange(result.DpiY, 299.9, 300.1);
        Assert.Equal(before, SHA256.HashData(File.ReadAllBytes(source)));
    }

    [Fact]
    public void InvalidCropDoesNotProduceOutput()
    {
        var source = Path.Combine(directory, "source.png");
        var output = Path.Combine(directory, "output.png");
        using (var b = new Bitmap(4, 3)) b.Save(source);
        Assert.Throws<WorkerException>(() => new ImageService().Render(new(source, output, new(3, 0, 2, 2), 0, "png")));
        Assert.False(File.Exists(output));
    }

    [Fact]
    public void JpegQualityChangesDoNotChangePixelGeometry()
    {
        var source = Path.Combine(directory, "source.png");
        using (var b = new Bitmap(20, 30)) { b.SetResolution(300, 300); b.Save(source); }
        foreach (var quality in new[] { 100, 92, 82, 65 })
        {
            var result = new ImageService().Render(new(source, Path.Combine(directory, $"q{quality}.jpg"), null, 0, "jpg", quality));
            Assert.Equal(20, result.WidthPx);
            Assert.Equal(30, result.HeightPx);
            Assert.InRange(result.DpiX, 299.9, 300.1);
        }
    }
}
