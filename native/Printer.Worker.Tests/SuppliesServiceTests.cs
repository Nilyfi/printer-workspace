using System.Diagnostics;
using System.Text;
using Printer.Worker;
using Xunit;

namespace Printer.Worker.Tests;

public class SuppliesServiceTests
{
    [Fact]
    public void ParsesCurrentHpCartridgesAndKeepsUnknownLevelsNull()
    {
        const string xml = """
            <cc:ConsumableConfigDyn xmlns:cc="urn:hp:consumables" xmlns:dd="urn:hp:dd">
              <cc:ConsumableInfo><dd:ConsumableLabelCode>K</dd:ConsumableLabelCode><dd:ConsumableTypeEnum>toner</dd:ConsumableTypeEnum><dd:ConsumablePercentageLevelRemaining>100</dd:ConsumablePercentageLevelRemaining><dd:ConsumableSelectibilityNumber>216A</dd:ConsumableSelectibilityNumber></cc:ConsumableInfo>
              <cc:ConsumableInfo><dd:ConsumableLabelCode>C</dd:ConsumableLabelCode><dd:ConsumableTypeEnum>toner</dd:ConsumableTypeEnum><dd:ConsumablePercentageLevelRemaining>0</dd:ConsumablePercentageLevelRemaining></cc:ConsumableInfo>
              <cc:ConsumableInfo><dd:ConsumableLabelCode>M</dd:ConsumableLabelCode><dd:ConsumableTypeEnum>toner</dd:ConsumableTypeEnum><dd:ConsumablePercentageLevelRemaining>-1</dd:ConsumablePercentageLevelRemaining><cc:PreviousCartridgeData><dd:ConsumablePercentageLevelRemaining>91</dd:ConsumablePercentageLevelRemaining></cc:PreviousCartridgeData></cc:ConsumableInfo>
              <cc:ConsumableInfo><dd:ConsumableLabelCode>Y</dd:ConsumableLabelCode><dd:ConsumableTypeEnum>toner</dd:ConsumableTypeEnum><cc:PreviousCartridgeData><dd:ConsumablePercentageLevelRemaining>75</dd:ConsumablePercentageLevelRemaining></cc:PreviousCartridgeData></cc:ConsumableInfo>
              <cc:ConsumableInfo><dd:ConsumableLabelCode>CMY</dd:ConsumableLabelCode><dd:ConsumableTypeEnum>toner</dd:ConsumableTypeEnum><dd:ConsumablePercentageLevelRemaining>42</dd:ConsumablePercentageLevelRemaining></cc:ConsumableInfo>
            </cc:ConsumableConfigDyn>
            """;
        var result = SupplyParser.FromLedm("USB printer", xml);
        Assert.Equal("ok", result.Status);
        Assert.Equal(new int?[] { 100, 0, null, null }, result.Cartridges.Select(c => c.LevelPercent));
        Assert.Equal("216A", result.Cartridges[0].Name);
        Assert.Equal(new[] { "black", "cyan", "magenta", "yellow" }, result.Cartridges.Select(c => c.Color));
        Assert.True(DateTimeOffset.TryParse(result.CheckedAt, out _));
    }

    [Theory]
    [InlineData("-1")]
    [InlineData("-3")]
    [InlineData("101")]
    [InlineData("unknown")]
    [InlineData("")]
    public void NeverConvertsInvalidOrUnknownHpLevelsToZero(string value)
    {
        var result = SupplyParser.FromLedm("p", $"<ConsumableConfigDyn><ConsumableInfo><ConsumableLabelCode>K</ConsumableLabelCode><ConsumableTypeEnum>toner</ConsumableTypeEnum><ConsumablePercentageLevelRemaining>{value}</ConsumablePercentageLevelRemaining></ConsumableInfo></ConsumableConfigDyn>");
        Assert.Equal("unavailable", result.Status);
        Assert.All(result.Cartridges, c => Assert.Null(c.LevelPercent));
    }

    [Fact]
    public void RejectsDtdAndUnexpectedDocuments()
    {
        Assert.ThrowsAny<Exception>(() => SupplyParser.FromLedm("p", "<!DOCTYPE x [<!ENTITY e SYSTEM 'file:///never-read'>]><ConsumableConfigDyn>&e;</ConsumableConfigDyn>"));
        Assert.Throws<InvalidDataException>(() => SupplyParser.FromLedm("p", "<ProductStatusDyn/>"));
    }

    [Fact]
    public void ParsesBidiSchemaByExplicitColorAndSkipsErroredQueries()
    {
        var result = SupplyParser.FromBidi("p", """
            <bidi:Get xmlns:bidi="http://schemas.microsoft.com/windows/2005/03/printing/bidi">
              <Query schema="\Printer.Consumables">
                <Schema name="\Printer.Consumables.Item001:Type"><BIDI_STRING>Toner</BIDI_STRING></Schema>
                <Schema name="\Printer.Consumables.Item001:Installed"><BIDI_BOOL>true</BIDI_BOOL></Schema>
                <Schema name="\Printer.Consumables.Item001:Color"><BIDI_STRING>Black</BIDI_STRING></Schema>
                <Schema name="\Printer.Consumables.Item001:Level"><BIDI_INT>27</BIDI_INT></Schema>
                <Schema name="\Printer.Consumables.CyanToner:Type"><BIDI_STRING>Toner</BIDI_STRING></Schema>
                <Schema name="\Printer.Consumables.CyanToner:Installed"><BIDI_BOOL>1</BIDI_BOOL></Schema>
                <Schema name="\Printer.Consumables.CyanToner:Level"><BIDI_INT>0</BIDI_INT></Schema>
                <Schema name="\Printer.Consumables.FuserOil:Level"><BIDI_INT>88</BIDI_INT></Schema>
              </Query>
              <Query schema="\Printer.Consumables.YellowToner:Level"><Error>50</Error><Schema name="\Printer.Consumables.YellowToner:Level"><BIDI_INT>99</BIDI_INT></Schema></Query>
            </bidi:Get>
            """);
        Assert.Equal("ok", result.Status);
        Assert.Equal(new int?[] { 27, 0, null, null }, result.Cartridges.Select(c => c.LevelPercent));
    }

    [Fact]
    public void UnsupportedBidiDriverReturnsFourUnknownCartridges()
    {
        var result = SupplyParser.FromBidi("p", "<Get><Query schema='\\Printer.Consumables'><Error>50</Error></Query></Get>");
        Assert.Equal("unsupported", result.Status);
        Assert.Equal(4, result.Cartridges.Length);
        Assert.All(result.Cartridges, c => Assert.Null(c.LevelPercent));
    }

    [Theory]
    [InlineData("Developer")]
    [InlineData("Drum")]
    [InlineData("WasteToner")]
    [InlineData("WasteInk")]
    [InlineData("Cleaner")]
    public void NonCartridgeBidiSuppliesNeverOverwriteToner(string otherType)
    {
        var result = SupplyParser.FromBidi("p", $"""
            <Get><Query schema="\Printer.Consumables">
              <Schema name="\Printer.Consumables.Toner1:Type"><BIDI_STRING>Toner</BIDI_STRING></Schema>
              <Schema name="\Printer.Consumables.Toner1:Color"><BIDI_STRING>Black</BIDI_STRING></Schema>
              <Schema name="\Printer.Consumables.Toner1:Installed"><BIDI_BOOL>true</BIDI_BOOL></Schema>
              <Schema name="\Printer.Consumables.Toner1:Level"><BIDI_INT>27</BIDI_INT></Schema>
              <Schema name="\Printer.Consumables.Other:Type"><BIDI_STRING>{otherType}</BIDI_STRING></Schema>
              <Schema name="\Printer.Consumables.Other:Color"><BIDI_STRING>Black</BIDI_STRING></Schema>
              <Schema name="\Printer.Consumables.Other:Installed"><BIDI_BOOL>true</BIDI_BOOL></Schema>
              <Schema name="\Printer.Consumables.Other:Level"><BIDI_INT>88</BIDI_INT></Schema>
            </Query></Get>
            """);
        Assert.Equal(27, result.Cartridges.Single(c => c.Color == "black").LevelPercent);
    }

    [Theory]
    [InlineData("false")]
    [InlineData("0")]
    [InlineData("")]
    [InlineData("unknown")]
    public void UninstalledOrUnknownInstallationBidiCartridgeNeverShowsStaleLevel(string installed)
    {
        var result = SupplyParser.FromBidi("p", $"""
            <Get><Query schema="\Printer.Consumables">
              <Schema name="\Printer.Consumables.BlackToner:Type"><BIDI_STRING>Toner</BIDI_STRING></Schema>
              <Schema name="\Printer.Consumables.BlackToner:Installed"><BIDI_BOOL>{installed}</BIDI_BOOL></Schema>
              <Schema name="\Printer.Consumables.BlackToner:Level"><BIDI_INT>88</BIDI_INT></Schema>
            </Query></Get>
            """);
        Assert.Equal("unavailable", result.Status);
        Assert.All(result.Cartridges, c => Assert.Null(c.LevelPercent));
    }

    [Theory]
    [InlineData("Toner", "true")]
    [InlineData("Ink", "1")]
    public void AmbiguousMultipleInstalledBidiCartridgesRemainUnknown(string type, string installed)
    {
        var result = SupplyParser.FromBidi("p", $"""
            <Get><Query schema="\Printer.Consumables">
              <Schema name="\Printer.Consumables.Black1:Type"><BIDI_STRING>{type}</BIDI_STRING></Schema>
              <Schema name="\Printer.Consumables.Black1:Color"><BIDI_STRING>Black</BIDI_STRING></Schema>
              <Schema name="\Printer.Consumables.Black1:Installed"><BIDI_BOOL>{installed}</BIDI_BOOL></Schema>
              <Schema name="\Printer.Consumables.Black1:Level"><BIDI_INT>27</BIDI_INT></Schema>
              <Schema name="\Printer.Consumables.Black2:Type"><BIDI_STRING>{type}</BIDI_STRING></Schema>
              <Schema name="\Printer.Consumables.Black2:Color"><BIDI_STRING>Black</BIDI_STRING></Schema>
              <Schema name="\Printer.Consumables.Black2:Installed"><BIDI_BOOL>{installed}</BIDI_BOOL></Schema>
              <Schema name="\Printer.Consumables.Black2:Level"><BIDI_INT>88</BIDI_INT></Schema>
            </Query></Get>
            """);
        Assert.Equal("unavailable", result.Status);
        Assert.All(result.Cartridges, c => Assert.Null(c.LevelPercent));
    }

    [Theory]
    [InlineData("<Schema name='\\Printer.Consumables.CyanInk:Type'><BIDI_STRING>Ink</BIDI_STRING></Schema>")]
    [InlineData("<Schema name='\\Printer.Consumables.CyanInk:Installed'><BIDI_BOOL>true</BIDI_BOOL></Schema>")]
    [InlineData("<Schema name='\\Printer.Consumables.CyanInk:Type'><BIDI_STRING>Ink</BIDI_STRING></Schema><Schema name='\\Printer.Consumables.CyanInk:Installed'><BIDI_STRING>true</BIDI_STRING></Schema>")]
    public void MissingOrWronglyTypedBidiCartridgeIdentityStaysUnknown(string identity)
    {
        var result = SupplyParser.FromBidi("p", $"<Get><Query schema='\\Printer.Consumables'>{identity}<Schema name='\\Printer.Consumables.CyanInk:Level'><BIDI_INT>88</BIDI_INT></Schema></Query></Get>");
        Assert.Equal("unavailable", result.Status);
        Assert.All(result.Cartridges, c => Assert.Null(c.LevelPercent));
    }

    [Fact]
    public void InstalledInkCartridgeCanReportRealZero()
    {
        const string xml = """
            <Get><Query schema="\Printer.Consumables">
              <Schema name="\Printer.Consumables.CyanInk:Type"><BIDI_STRING>Ink</BIDI_STRING></Schema>
              <Schema name="\Printer.Consumables.CyanInk:Installed"><BIDI_BOOL>1</BIDI_BOOL></Schema>
              <Schema name="\Printer.Consumables.CyanInk:Level"><BIDI_INT>0</BIDI_INT></Schema>
            </Query></Get>
            """;
        var result = SupplyParser.FromBidi("p", xml);
        Assert.Equal("ok", result.Status);
        Assert.Equal(0, result.Cartridges.Single(c => c.Color == "cyan").LevelPercent);
    }

    [Fact]
    public void HpDeveloperAndExplicitlyMissingCartridgeCannotOverrideCurrentToner()
    {
        const string xml = """
            <ConsumableConfigDyn>
              <ConsumableInfo><ConsumableLabelCode>K</ConsumableLabelCode><ConsumableTypeEnum>toner</ConsumableTypeEnum><ConsumablePercentageLevelRemaining>27</ConsumablePercentageLevelRemaining></ConsumableInfo>
              <ConsumableInfo><ConsumableLabelCode>K</ConsumableLabelCode><ConsumableTypeEnum>developer</ConsumableTypeEnum><ConsumablePercentageLevelRemaining>88</ConsumablePercentageLevelRemaining></ConsumableInfo>
              <ConsumableInfo><ConsumableLabelCode>C</ConsumableLabelCode><ConsumableTypeEnum>toner</ConsumableTypeEnum><ConsumableLifeState><ConsumableState>missing</ConsumableState></ConsumableLifeState><ConsumablePercentageLevelRemaining>88</ConsumablePercentageLevelRemaining></ConsumableInfo>
              <ConsumableInfo><ConsumableLabelCode>M</ConsumableLabelCode><ConsumableTypeEnum>ink</ConsumableTypeEnum><Installed>false</Installed><ConsumablePercentageLevelRemaining>88</ConsumablePercentageLevelRemaining></ConsumableInfo>
            </ConsumableConfigDyn>
            """;
        var result = SupplyParser.FromLedm("p", xml);
        Assert.Equal(new int?[] { 27, null, null, null }, result.Cartridges.Select(c => c.LevelPercent));
    }

    [Fact]
    public void AmbiguousMultipleHpCartridgesOfOneColorRemainUnknown()
    {
        const string xml = """
            <ConsumableConfigDyn>
              <ConsumableInfo><ConsumableLabelCode>K</ConsumableLabelCode><ConsumableTypeEnum>toner</ConsumableTypeEnum><ConsumableStation>1</ConsumableStation><ConsumablePercentageLevelRemaining>27</ConsumablePercentageLevelRemaining></ConsumableInfo>
              <ConsumableInfo><ConsumableLabelCode>K</ConsumableLabelCode><ConsumableTypeEnum>toner</ConsumableTypeEnum><ConsumableStation>2</ConsumableStation><ConsumablePercentageLevelRemaining>88</ConsumablePercentageLevelRemaining></ConsumableInfo>
            </ConsumableConfigDyn>
            """;
        var result = SupplyParser.FromLedm("p", xml);
        Assert.Equal("unavailable", result.Status);
        Assert.All(result.Cartridges, c => Assert.Null(c.LevelPercent));
    }

    [Fact]
    public void ReadsFragmentedHttpBodyOnlyWhenComplete()
    {
        var header = "HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\n";
        Assert.False(HpLedmUsb.TryReadHttpBody(Encoding.ASCII.GetBytes(header + "<x>"), out _));
        Assert.True(HpLedmUsb.TryReadHttpBody(Encoding.ASCII.GetBytes(header + "<x/>  "), out var body));
        Assert.Equal("<x/>  ", body);
    }

    [Fact]
    public void SkipsIncompletePriorClientPayloadBeforeHttpResponse()
    {
        Assert.True(HpLedmUsb.TryReadHttpBody(Encoding.ASCII.GetBytes("</prior-client>\r\nHTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\n<x/>"), out var body));
        Assert.Equal("<x/>", body);
    }

    [Fact]
    public void ReadsChunkedHpResponse()
    {
        var response = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n<x\r\n2;extension=yes\r\n/>\r\n0\r\n\r\n";
        Assert.False(HpLedmUsb.TryReadHttpBody(Encoding.ASCII.GetBytes(response[..^7]), out _));
        Assert.False(HpLedmUsb.TryReadHttpBody(Encoding.ASCII.GetBytes(response[..^2]), out _));
        Assert.True(HpLedmUsb.TryReadHttpBody(Encoding.ASCII.GetBytes(response), out var body));
        Assert.Equal("<x/>", body);
    }

    [Theory]
    [InlineData("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n")]
    [InlineData("HTTP/1.1 200 OK\r\nContent-Length: 1048577\r\n\r\n")]
    [InlineData("HTTP/1.1 200 OK\r\nContent-Length: -1\r\n\r\n")]
    [InlineData("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nZ\r\n")]
    public void RejectsHttpErrorsAndUnboundedOrInvalidLengths(string response)
        => Assert.Throws<InvalidDataException>(() => HpLedmUsb.TryReadHttpBody(Encoding.ASCII.GetBytes(response), out _));

    [Fact]
    public void AddsSupplyMethodToWorkerProtocol()
    {
        var request = Protocol.Parse("{\"version\":1,\"requestId\":\"supply-1\",\"method\":\"printer/supplies\",\"params\":{\"printerId\":\"HP USB\"}}");
        Assert.Equal("HP USB", Protocol.Parameters<SuppliesRequest>(request).PrinterId);
    }

    [Fact]
    public void HelperArgumentsPreservePrinterNamesWithoutShellParsing()
    {
        const string id = "HP printer & unusual name; $value";
        var start = SuppliesService.CreateProbeStartInfo(id);
        Assert.False(start.UseShellExecute);
        Assert.True(start.CreateNoWindow);
        Assert.Equal("--read-supplies", start.ArgumentList[^2]);
        Assert.Equal(id, start.ArgumentList[^1]);
    }

    [Fact]
    public async Task CancelledReadReturnsUnavailableWithoutStartingTheDriver()
    {
        using var cancelled = new CancellationTokenSource();
        cancelled.Cancel();
        var result = await SuppliesService.ProbeAsync("p", cancelled.Token, _ => throw new Exception("must not start"), TimeSpan.FromSeconds(1));
        Assert.Equal("unavailable", result.Status);
        Assert.All(result.Cartridges, c => Assert.Null(c.LevelPercent));
    }

    [Fact]
    public async Task TerminatesAnUnresponsiveChildWithinDeadline()
    {
        ProcessStartInfo Start(string _)
        {
            var info = new ProcessStartInfo("powershell.exe") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
            info.ArgumentList.Add("-NoProfile");
            info.ArgumentList.Add("-Command");
            info.ArgumentList.Add("Start-Sleep -Seconds 30");
            return info;
        }
        var timer = Stopwatch.StartNew();
        var result = await SuppliesService.ProbeAsync("p", CancellationToken.None, Start, TimeSpan.FromMilliseconds(200));
        Assert.Equal("unavailable", result.Status);
        Assert.InRange(timer.Elapsed.TotalSeconds, 0, 5);
    }

    [Fact]
    public async Task MissingHelperReturnsUnavailable()
    {
        var result = await SuppliesService.ProbeAsync("p", CancellationToken.None, _ => new ProcessStartInfo("nonexistent-printer-supplies-helper.exe") { UseShellExecute = false }, TimeSpan.FromSeconds(1));
        Assert.Equal("unavailable", result.Status);
    }

    [Theory]
    [InlineData("")]
    [InlineData(" ")]
    [InlineData("bad\0id")]
    public async Task RejectsInvalidPrinterIdBeforeStartingHelper(string printerId)
        => await Assert.ThrowsAsync<WorkerException>(() => SuppliesService.GetAsync(printerId, CancellationToken.None));

    [Fact]
    public void RejectsWrongPrinterOrImpossiblePercentInChildResponse()
    {
        var result = SuppliesService.Unknown("p", "unavailable", "unavailable");
        Assert.True(SuppliesService.IsValidResult(result, "p"));
        Assert.False(SuppliesService.IsValidResult(result with { PrinterId = "another" }, "p"));
        Assert.False(SuppliesService.IsValidResult(result with { Cartridges = [new("black", 101)] }, "p"));
        Assert.False(SuppliesService.IsValidResult(result with { Cartridges = [new("black", 20), new("black", 30)] }, "p"));
    }

    [Fact]
    public void HelperArmsItsOwnHardDeadlineWithoutParentCancellation()
    {
        Action? expire = null;
        TimeSpan? due = null;
        var terminations = 0;
        using var lifetime = new SuppliesProbeLifetime(() => terminations++, (delay, callback) =>
        {
            due = delay;
            expire = callback;
            return new DeadlineAlarm();
        });
        Assert.Equal(TimeSpan.FromMilliseconds(9500), due);
        Assert.InRange(due!.Value.TotalSeconds, 0.001, 10);
        Assert.Equal(0, terminations);
        expire!(); // No parent token, parent process, or driver completion is needed.
        Assert.Equal(1, terminations);
        expire();
        Assert.Equal(1, terminations);
    }

    [Fact]
    public void CompletedHelperDisarmsDeadlineAndIgnoresAlreadyQueuedCallback()
    {
        Action? expire = null;
        var terminations = 0;
        var alarm = new DeadlineAlarm();
        var lifetime = new SuppliesProbeLifetime(() => terminations++, (_, callback) =>
        {
            expire = callback;
            return alarm;
        });
        lifetime.Dispose();
        Assert.True(alarm.Disposed);
        expire!();
        Assert.Equal(0, terminations);
    }

    [Fact]
    public void HelperDeadlineCanTerminateWhileSynchronousWorkIsBlocked()
    {
        using var terminated = new ManualResetEventSlim();
        using var blockedWork = new ManualResetEventSlim();
        Action? expire = null;
        using var lifetime = new SuppliesProbeLifetime(terminated.Set, (_, callback) =>
        {
            expire = callback;
            return new DeadlineAlarm();
        });
        var thread = new Thread(() =>
        {
            expire!();
            blockedWork.Set();
        });
        thread.Start();
        // Stand in for a synchronous native call: no await, protocol loop, or
        // cancellation-token polling on the helper's main thread.
        Assert.True(terminated.Wait(TimeSpan.FromSeconds(2)));
        Assert.True(blockedWork.Wait(TimeSpan.FromSeconds(2)));
        Assert.True(thread.Join(TimeSpan.FromSeconds(2)));
    }

    private sealed class DeadlineAlarm : IDisposable
    {
        internal bool Disposed { get; private set; }
        public void Dispose() => Disposed = true;
    }
}
