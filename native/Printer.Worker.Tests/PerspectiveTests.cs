using System.Drawing;
using System.Drawing.Imaging;
using Printer.Worker;
using Xunit;

namespace Printer.Worker.Tests;
public class PerspectiveTests : IDisposable
{
    private readonly string directory = Path.Combine(Path.GetTempPath(), "perspective-test-" + Guid.NewGuid());
    public PerspectiveTests() => Directory.CreateDirectory(directory);
    public void Dispose() => Directory.Delete(directory, true);
    [Fact]
    public void RectifiesFourCornersAndRotationAppliesAfterWarp()
    {
        var source = Path.Combine(directory, "original.png");
        using (var image = new Bitmap(100, 100))
        {
            image.SetResolution(300, 300);
            using var g = Graphics.FromImage(image);
            g.Clear(Color.White);
            g.FillRectangle(Brushes.Red, 10, 10, 10, 10);
            g.FillRectangle(Brushes.Blue, 70, 20, 10, 10);
            g.FillRectangle(Brushes.Yellow, 70, 70, 10, 10);
            g.FillRectangle(Brushes.Green, 20, 70, 10, 10);
            image.Save(source, ImageFormat.Png);
        }
        SourcePoint[] quad = [new(10, 10), new(80, 20), new(80, 80), new(20, 80)];
        var result = new ImageService().Render(new(source, Path.Combine(directory, "warp.png"), null, 0, "png", Perspective: quad));
        Assert.Equal(71, result.WidthPx);
        Assert.Equal(71, result.HeightPx);
        using var actual = new Bitmap(result.FilePath);
        Assert.True(actual.GetPixel(2, 2).R > 200 && actual.GetPixel(2, 2).B < 40);
        Assert.True(actual.GetPixel(68, 2).B > 200);
        Assert.True(actual.GetPixel(68, 68).R > 200 && actual.GetPixel(68, 68).G > 200 && actual.GetPixel(68, 68).B < 40);
        Assert.True(actual.GetPixel(2, 68).G > 90 && actual.GetPixel(2, 68).R < 40);
        var rotated = new ImageService().Render(new(source, Path.Combine(directory, "rotate.png"), null, 90, "png", Perspective: quad));
        using var turn = new Bitmap(rotated.FilePath);
        Assert.Equal(actual.GetPixel(2, 2).ToArgb(), turn.GetPixel(68, 2).ToArgb());
        Assert.InRange(rotated.DpiX, 299.9, 300.1);
        var preview = new ImageService().Render(new(source, Path.Combine(directory, "preview.png"), null, 0, "png", MaxDimension: 35, Perspective: quad));
        Assert.Equal(35, preview.WidthPx);
        Assert.Equal(35, preview.HeightPx);
        Assert.InRange(preview.WidthPx / preview.DpiX, result.WidthPx / result.DpiX - .001, result.WidthPx / result.DpiX + .001);
    }
    [Fact]
    public void InvalidOrCrossedCornersNeverProduceOutput()
    {
        var source = Path.Combine(directory, "original.png");
        using (var image = new Bitmap(20, 20)) image.Save(source, ImageFormat.Png);
        var output = Path.Combine(directory, "warp.png");
        Assert.Throws<WorkerException>(() => new ImageService().Render(new(source, output, null, 0, "png", Perspective: [new(0,0), new(20,20), new(20,0), new(0,20)])));
        Assert.False(File.Exists(output));
    }
}
