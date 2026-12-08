using System.Runtime.InteropServices;
using Printer.Worker;
using Xunit;
namespace Printer.Worker.Tests;

public class SpoolerServiceTests
{
    [Fact]
    public void MediaNameStopsAtFirstNullInsideFixedWidthBuffer()
    {
        var pointer = Marshal.StringToHGlobalUni("Обычная\0padding-data");
        try { Assert.Equal("Обычная", SpoolerService.ReadMediaName(pointer, 20)); }
        finally { Marshal.FreeHGlobal(pointer); }
    }
}
