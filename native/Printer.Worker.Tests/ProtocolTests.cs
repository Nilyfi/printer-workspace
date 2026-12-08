using Printer.Worker;
using Xunit;

namespace Printer.Worker.Tests;

public class ProtocolTests
{
    [Theory]
    [InlineData("{}")]
    [InlineData("{\"version\":2,\"requestId\":\"x\",\"method\":\"devices/list\"}")]
    [InlineData("{\"version\":1,\"requestId\":\"\",\"method\":\"devices/list\"}")]
    public void RejectsMalformedEnvelope(string json) => Assert.Throws<WorkerException>(() => Protocol.Parse(json));

    [Fact]
    public void RejectsUnknownMethod() => Assert.Throws<WorkerException>(() => Protocol.Parse("{\"version\":1,\"requestId\":\"x\",\"method\":\"arbitrary/execute\"}"));

    [Fact]
    public void RetainsRequestIdForValidEnvelope()
    {
        var request = Protocol.Parse("{\"version\":1,\"requestId\":\"a-42\",\"method\":\"devices/list\",\"params\":{}}");
        Assert.Equal("a-42", request.RequestId);
        Assert.Equal("devices/list", request.Method);
    }
}
