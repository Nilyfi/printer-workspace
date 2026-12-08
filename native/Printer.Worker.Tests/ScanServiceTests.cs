using Printer.Worker;
using Xunit;

namespace Printer.Worker.Tests;

public class ScanServiceTests
{
    [Theory]
    [InlineData(0, "glass", "gray")]
    [InlineData(300, "duplex", "gray")]
    [InlineData(300, "glass", "rainbow")]
    public void RejectsInvalidScanBeforeContactingDriver(int dpi, string source, string color)
        => Assert.Throws<WorkerException>(() => ScanService.Validate(new("scanner", "wia", source, dpi, color, "A4")));

    [Fact]
    public void RejectsRegionOutsideA4()
        => Assert.Throws<WorkerException>(() => ScanService.Validate(new("scanner", "wia", "glass", 300, "gray", "A4", new(200, 0, 20, 20))));
}
