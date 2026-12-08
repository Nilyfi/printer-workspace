using System.Text;
using System.Text.Json;
namespace Printer.Worker;
public static class Protocol
{
    public const int MaxMessageBytes = 1024 * 1024;
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly HashSet<string> Methods = ["devices/list", "printer/margins", "printer/supplies", "scan/start", "scan/preview", "cancel", "image/render", "pdf/render", "print/submit"];
    public static WorkerRequest Parse(string line)
    {
        try
        {
            if (Encoding.UTF8.GetByteCount(line) > MaxMessageBytes) throw new WorkerException("MESSAGE_TOO_LARGE", "Control message exceeds 1 MiB.");
            var request = JsonSerializer.Deserialize<WorkerRequest>(line, Json);
            if (request is null || request.Version != 1 || string.IsNullOrWhiteSpace(request.RequestId) || request.RequestId.Length > 200 || string.IsNullOrEmpty(request.Method))
                throw new WorkerException("INVALID_REQUEST", "Expected version 1, requestId and method.");
            if (!Methods.Contains(request.Method)) throw new WorkerException("UNKNOWN_METHOD", "Unknown worker method.");
            return request;
        }
        catch (JsonException) { throw new WorkerException("INVALID_JSON", "Malformed JSON request."); }
    }

    public static T Parameters<T>(WorkerRequest request)
    {
        try { return request.Params.Deserialize<T>(Json) ?? throw new WorkerException("INVALID_PARAMS", "Missing parameters."); }
        catch (JsonException) { throw new WorkerException("INVALID_PARAMS", "Invalid method parameters."); }
    }
}
