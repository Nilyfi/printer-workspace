using NAPS2.Images;
using Printer.Worker;
using Xunit;

namespace Printer.Worker.Tests;

public class ScanAreasTests
{
    [Fact]
    public void FullBedRetainsReportedWidthAndOnlyFittingPresets()
    {
        var reported = new PageSize(8.5m, 11.7m, PageSizeUnit.Inch);
        var areas = ScanAreas.List(reported);
        Assert.Equal("full", areas[0].Id);
        Assert.Equal(215.9, areas[0].WidthMm, 3);
        Assert.Contains(areas, a => a.Id == "A4");
        Assert.Contains(areas, a => a.Id == "Letter");
        Assert.DoesNotContain(areas, a => a.HeightMm > (double)reported.HeightInMm + .05);
        Assert.Same(reported, ScanAreas.Resolve("full", reported));
    }

    [Fact]
    public void SmallBedDoesNotAdvertiseA4OrLetter()
    {
        var reported = new PageSize(150, 210, PageSizeUnit.Millimetre);
        var areas = ScanAreas.List(reported);
        Assert.DoesNotContain(areas, a => a.Id is "A4" or "Letter");
        Assert.Contains(areas, a => a.Id == "A5");
        Assert.Throws<WorkerException>(() => ScanAreas.Resolve("A4", reported));
    }

    [Fact]
    public void FullRegionCanExtendPastA4ButCannotExceedDriverBed()
    {
        var reported = new PageSize(8.5m, 11.7m, PageSizeUnit.Inch);
        var settings = new ScanSettings("scanner", "wia", "glass", 300, "gray", "full", new(0, 0, 215.9, 297));
        ScanService.Validate(settings);
        ScanAreas.ValidateRegion(settings.RegionMm, reported);
        Assert.Throws<WorkerException>(() => ScanAreas.ValidateRegion(new(210, 0, 10, 10), reported));
        Assert.Throws<WorkerException>(() => ScanAreas.Resolve("full", null));
        Assert.Empty(ScanAreas.List(null));
    }
}
