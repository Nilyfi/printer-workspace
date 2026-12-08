using System.Collections.Concurrent;
using System.Text;
using System.Text.Json;
namespace Printer.Worker;
internal static class Program
{
    public static async Task Main(string[] args)
    {
        Console.InputEncoding = new UTF8Encoding(false);
        Console.OutputEncoding = new UTF8Encoding(false);
        if (args.Length == 2 && args[0] == "--read-supplies")
        {
            using var lifetime = new SuppliesProbeLifetime(() => Environment.Exit(SuppliesProbeLifetime.TimeoutExitCode));
            Console.WriteLine(JsonSerializer.Serialize(SuppliesService.ReadDirect(args[1]), Protocol.Json));
            return;
        }
        using var devices = new Devices();
        using var shutdown = new CancellationTokenSource();
        var jobs = new ConcurrentDictionary<string, CancellationTokenSource>();
        var tasks = new ConcurrentDictionary<string, Task>();
        var outputGate = new object();
        void Send(object message) { lock (outputGate) { Console.WriteLine(JsonSerializer.Serialize(message, Protocol.Json)); Console.Out.Flush(); } }
        var scan = new ScanService(devices, Send);
        async Task Handle(string line)
        {
            WorkerRequest? request = null;
            var fallbackId = "";
            try
            {
                try { using var envelope = JsonDocument.Parse(line); if (envelope.RootElement.TryGetProperty("requestId", out var id) && id.ValueKind == JsonValueKind.String) fallbackId = id.GetString() ?? ""; } catch (JsonException) { }
                request = Protocol.Parse(line);
                object result;
                switch (request.Method)
                {
                    case "devices/list":
                        var twain = request.Params.ValueKind == JsonValueKind.Object && request.Params.TryGetProperty("includeTwain", out var include) && include.ValueKind == JsonValueKind.True;
                        result = await devices.List(twain, shutdown.Token);
                        break;
                    case "image/render": result = new ImageService().Render(Protocol.Parameters<ImageRequest>(request)); break;
                    case "printer/margins":
                        var media = Protocol.Parameters<MarginRequest>(request);
                        result = Devices.Margins(media.PrinterId, media.PaperSizeId);
                        break;
                    case "printer/supplies":
                        var supplies = Protocol.Parameters<SuppliesRequest>(request);
                        result = await SuppliesService.GetAsync(supplies.PrinterId, shutdown.Token);
                        break;
                    case "pdf/render": result = new PdfPrintService().RenderPdf(Protocol.Parameters<PdfRenderRequest>(request)); break;
                    case "print/submit": result = new PdfPrintService().Submit(Protocol.Parameters<PrintRequest>(request)); break;
                    case "cancel":
                        var cancel = Protocol.Parameters<CancelRequest>(request);
                        var found = jobs.TryGetValue(cancel.JobId, out var cancellation);
                        if (found) cancellation!.Cancel();
                        result = new { cancelled = found };
                        break;
                    case "scan/start":
                        var start = Protocol.Parameters<ScanRequest>(request);
                        ScanService.Validate(start.Settings);
                        if (string.IsNullOrWhiteSpace(start.JobId) || string.IsNullOrWhiteSpace(start.OutputDirectory)) throw new WorkerException("INVALID_PARAMS", "Job id and output directory are required.");
                        var cts = CancellationTokenSource.CreateLinkedTokenSource(shutdown.Token);
                        if (!jobs.TryAdd(start.JobId, cts)) { cts.Dispose(); throw new WorkerException("JOB_EXISTS", "This job id is already active."); }
                        Send(new { version = 1, request.RequestId, result = new { accepted = true, jobId = start.JobId } });
                        var running = Task.Run(async () =>
                        {
                            try
                            {
                                await scan.Acquire(start.JobId, start.Settings, Path.GetFullPath(start.OutputDirectory), false, cts.Token);
                                cts.Token.ThrowIfCancellationRequested();
                                Send(new { version = 1, @event = "jobCompleted", jobId = start.JobId });
                            }
                            catch (OperationCanceledException) { Send(new { version = 1, @event = "jobCancelled", jobId = start.JobId }); }
                            catch (Exception e) { Console.Error.WriteLine(e); Send(new { version = 1, @event = "jobFailed", jobId = start.JobId, error = new { code = e is WorkerException we ? we.Code : "SCAN_FAILED", message = e.Message } }); }
                            finally { jobs.TryRemove(start.JobId, out _); cts.Dispose(); }
                        });
                        tasks[start.JobId] = running;
                        _ = running.ContinueWith(_ => { tasks.TryRemove(start.JobId, out var removed); }, TaskScheduler.Default);
                        return;
                    case "scan/preview":
                        var preview = Protocol.Parameters<PreviewRequest>(request);
                        var previewId = string.IsNullOrWhiteSpace(preview.JobId) ? request.RequestId : preview.JobId;
                        var previewCts = CancellationTokenSource.CreateLinkedTokenSource(shutdown.Token);
                        if (!jobs.TryAdd(previewId, previewCts)) { previewCts.Dispose(); throw new WorkerException("JOB_EXISTS", "This job id is already active."); }
                        try
                        {
                            var page = (await scan.Acquire(previewId, preview.Settings with { RegionMm = null }, preview.OutputDirectory, true, previewCts.Token))!;
                            result = new { page.FilePath, page.WidthPx, page.HeightPx, widthMm = page.WidthPx / page.DpiX * 25.4, heightMm = page.HeightPx / page.DpiY * 25.4, regionMode = "software" };
                        }
                        finally { jobs.TryRemove(previewId, out _); previewCts.Dispose(); }
                        break;
                    default: throw new WorkerException("UNKNOWN_METHOD", "Unknown method.");
                }
                Send(new { version = 1, request.RequestId, result });
            }
            catch (Exception e)
            {
                Console.Error.WriteLine(e);
                Send(new { version = 1, requestId = request?.RequestId ?? fallbackId, error = new { code = e is WorkerException we ? we.Code : e is OperationCanceledException ? "CANCELLED" : "WORKER_ERROR", message = e.Message } });
            }
        }

        // Limit buffered input before parsing, including requests without a newline.
        var buffer = new char[4096];
        var pending = new StringBuilder();
        var byteCount = 0;
        var oversized = false;
        var requests = new List<Task>();
        while (true)
        {
            var read = await Console.In.ReadAsync(buffer.AsMemory());
            if (read == 0) break;
            for (var i = 0; i < read; i++)
            {
                var c = buffer[i];
                if (c == '\n')
                {
                    if (oversized) Send(new { version = 1, requestId = "", error = new { code = "MESSAGE_TOO_LARGE", message = "Control message exceeds 1 MiB." } });
                    else if (pending.Length > 0)
                    {
                        var requestLine = pending.ToString().TrimEnd('\r');
                        requests.RemoveAll(t => t.IsCompleted);
                        if (requests.Count >= 16) await Task.WhenAny(requests);
                        requests.Add(Task.Run(() => Handle(requestLine)));
                    }
                    pending.Clear(); byteCount = 0; oversized = false;
                }
                else if (!oversized)
                {
                    byteCount += c <= 0x7f ? 1 : c <= 0x7ff ? 2 : 3;
                    if (byteCount > Protocol.MaxMessageBytes) { pending.Clear(); oversized = true; }
                    else pending.Append(c);
                }
            }
        }
        // Stdio closure means parent has gone away; never keep acquiring in background.
        shutdown.Cancel();
        await Task.WhenAll(requests);
        await Task.WhenAll(tasks.Values);
    }
    private record ScanRequest(string JobId, ScanSettings Settings, string OutputDirectory);
    private record PreviewRequest(ScanSettings Settings, string OutputDirectory, string? JobId = null);
    private record CancelRequest(string JobId);
    private record MarginRequest(string PrinterId, string PaperSizeId);
}
