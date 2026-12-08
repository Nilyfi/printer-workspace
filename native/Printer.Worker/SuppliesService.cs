using System.Diagnostics;
using System.Drawing.Printing;
using System.Text.Json;
using System.Xml;
using System.Xml.Linq;
using System.Globalization;

namespace Printer.Worker;

public record SuppliesRequest(string PrinterId);
public record CartridgeSupply(string Color, int? LevelPercent, string? Name = null);
public record PrinterSupplies(string PrinterId, string Status, CartridgeSupply[] Cartridges, string CheckedAt, string? Message = null);

public static class SuppliesService
{
    private static readonly SemaphoreSlim ProbeGate = new(1, 1);
    internal static readonly string[] Colors = ["black", "cyan", "magenta", "yellow"];
    internal static PrinterSupplies Unknown(string printerId, string status, string message) => new(printerId, status,
        Colors.Select(c => new CartridgeSupply(c, null)).ToArray(), DateTimeOffset.UtcNow.ToString("O"), message);

    // Driver COM and USB calls are synchronous. Keep them in a disposable child process:
    // a timed-out vendor driver must never strand the protocol worker or its scanner.
    public static Task<PrinterSupplies> GetAsync(string printerId, CancellationToken cancellationToken)
        => ProbeAsync(printerId, cancellationToken, CreateProbeStartInfo, TimeSpan.FromSeconds(9));

    internal static async Task<PrinterSupplies> ProbeAsync(string printerId, CancellationToken cancellationToken,
        Func<string, ProcessStartInfo> startInfo, TimeSpan timeout)
    {
        if (string.IsNullOrWhiteSpace(printerId) || printerId.Length > 1024 || printerId.Contains('\0'))
            throw new WorkerException("INVALID_PARAMS", "Printer id is required.");
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        deadline.CancelAfter(timeout);
        Process? process = null;
        var entered = false;
        try
        {
            await ProbeGate.WaitAsync(deadline.Token);
            entered = true;
            process = new Process { StartInfo = startInfo(printerId) };
            if (!process.Start()) return Unknown(printerId, "unavailable", "Не удалось запустить чтение состояния принтера.");
            var output = ReadBoundedAsync(process.StandardOutput, deadline.Token);
            var errors = ReadBoundedAsync(process.StandardError, deadline.Token);
            await process.WaitForExitAsync(deadline.Token);
            var json = await output;
            await errors;
            if (process.ExitCode != 0) return Unknown(printerId, "unavailable", "Драйвер не смог прочитать уровни картриджей.");
            var result = JsonSerializer.Deserialize<PrinterSupplies>(json, Protocol.Json);
            return IsValidResult(result, printerId) ? result! : Unknown(printerId, "unavailable", "Принтер вернул некорректное состояние картриджей.");
        }
        catch (OperationCanceledException)
        {
            return Unknown(printerId, "unavailable", cancellationToken.IsCancellationRequested
                ? "Чтение состояния принтера отменено."
                : "Принтер не ответил за 9 секунд. Проверьте питание и USB-подключение.");
        }
        catch (Exception e) when (e is not OutOfMemoryException)
        {
            return Unknown(printerId, "unavailable", "Не удалось прочитать уровни картриджей. Проверьте подключение принтера.");
        }
        finally
        {
            if (process is not null)
            {
                try { if (!process.HasExited) process.Kill(entireProcessTree: true); } catch (InvalidOperationException) { } catch (System.ComponentModel.Win32Exception) { }
                process.Dispose();
            }
            if (entered) ProbeGate.Release();
        }
    }

    internal static ProcessStartInfo CreateProbeStartInfo(string printerId)
    {
        var assembly = typeof(SuppliesService).Assembly.Location;
        var executable = Path.ChangeExtension(assembly, ".exe");
        var info = new ProcessStartInfo(File.Exists(executable) ? executable : "dotnet")
        {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = System.Text.Encoding.UTF8, StandardErrorEncoding = System.Text.Encoding.UTF8
        };
        if (!File.Exists(executable)) info.ArgumentList.Add(assembly);
        info.ArgumentList.Add("--read-supplies");
        info.ArgumentList.Add(printerId);
        return info;
    }

    private static async Task<string> ReadBoundedAsync(StreamReader reader, CancellationToken token)
    {
        var text = new System.Text.StringBuilder();
        var buffer = new char[4096];
        int read;
        while ((read = await reader.ReadAsync(buffer.AsMemory(), token)) > 0)
        {
            if (text.Length + read > 64 * 1024) throw new InvalidDataException("Supply response exceeds its limit.");
            text.Append(buffer, 0, read);
        }
        return text.ToString();
    }

    internal static bool IsValidResult(PrinterSupplies? result, string printerId) => result is not null && result.PrinterId == printerId
        && result.Status is "ok" or "unavailable" or "unsupported" && DateTimeOffset.TryParse(result.CheckedAt, out _)
        && result.Cartridges is { Length: <= 4 } && result.Cartridges.All(c => c is not null && Colors.Contains(c.Color)
            && (c.LevelPercent is null or >= 0 and <= 100)) && result.Cartridges.Select(c => c.Color).Distinct().Count() == result.Cartridges.Length;

    internal static PrinterSupplies ReadDirect(string printerId)
    {
        if (!PrinterSettings.InstalledPrinters.Cast<string>().Contains(printerId, StringComparer.OrdinalIgnoreCase))
            return Unknown(printerId, "unavailable", "Выбранный принтер больше не установлен. Обновите список устройств.");
        var usbFailed = false;
        try
        {
            var usb = HpLedmUsb.ReadSupplies(printerId);
            if (usb is not null) return SupplyParser.FromLedm(printerId, usb);
        }
        catch (Exception e) when (e is not OutOfMemoryException)
        {
            usbFailed = true;
            // Try the Windows spooler's read-only Bidi schema when the dedicated
            // USB management endpoint is missing, busy, or not supported.
        }
        try
        {
            var result = SupplyParser.FromBidi(printerId, BidiSupplies.Read(printerId));
            return usbFailed && result.Status != "ok"
                ? Unknown(printerId, "unavailable", "Не удалось получить уровни по USB. Проверьте питание и подключение принтера и повторите обновление.")
                : result;
        }
        catch (Exception e) when (e is not OutOfMemoryException)
        {
            return Unknown(printerId, "unavailable", "Не удалось получить уровни картриджей через USB или драйвер Windows. Проверьте питание и подключение принтера.");
        }
    }
}

internal static class SupplyParser
{
    private static XDocument Document(string xml)
    {
        using var source = new StringReader(xml);
        using var reader = XmlReader.Create(source, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = 1024 * 1024 });
        return XDocument.Load(reader);
    }

    private static string? Color(string? value) => value?.Trim().ToLowerInvariant() switch
    {
        "k" or "black" or "blacktoner" or "blackink" => "black",
        "c" or "cyan" or "cyantoner" or "cyanink" => "cyan",
        "m" or "magenta" or "magentatoner" or "magentaink" => "magenta",
        "y" or "yellow" or "yellowtoner" or "yellowink" => "yellow",
        _ => null
    };

    private static int? Level(string? text) => int.TryParse(text, NumberStyles.Integer, CultureInfo.InvariantCulture, out var level) && level is >= 0 and <= 100 ? level : null;
    private static bool IsCartridgeType(string? value) => value?.Trim().ToLowerInvariant() is "toner" or "ink";
    private static bool IsInstalled(string? value) => value?.Trim().ToLowerInvariant() is "true" or "1";
    private static bool IsAbsent(string? value) => value?.Trim().ToLowerInvariant() is
        "missing" or "notpresent" or "notinstalled" or "removed" or "absent" or "cartridgemissing" or "nocartridge" or "supplymissing";

    private static void AddCartridge(Dictionary<string, CartridgeSupply> supplies, CartridgeSupply cartridge)
    {
        // The protocol has one entry per color. Multiple installed cartridges of
        // the same color cannot be represented as a truthful single percentage.
        if (!supplies.TryAdd(cartridge.Color, cartridge)) supplies[cartridge.Color] = new(cartridge.Color, null);
    }

    private static PrinterSupplies Result(string printerId, Dictionary<string, CartridgeSupply> supplies, string emptyMessage)
    {
        var cartridges = SuppliesService.Colors.Select(c => supplies.GetValueOrDefault(c) ?? new CartridgeSupply(c, null)).ToArray();
        var any = cartridges.Any(c => c.LevelPercent.HasValue);
        return new(printerId, any ? "ok" : "unavailable", cartridges, DateTimeOffset.UtcNow.ToString("O"),
            any ? cartridges.Any(c => !c.LevelPercent.HasValue) ? "Принтер сообщил уровень не для всех картриджей." : null : emptyMessage);
    }

    internal static PrinterSupplies FromLedm(string printerId, string xml)
    {
        var document = Document(xml);
        if (document.Root?.Name.LocalName != "ConsumableConfigDyn") throw new InvalidDataException("Unexpected HP supplies document.");
        var supplies = new Dictionary<string, CartridgeSupply>();
        foreach (var node in document.Descendants().Where(e => e.Name.LocalName == "ConsumableInfo"
            && !e.Ancestors().Any(a => a.Name.LocalName is "PreviousCartridgeData" or "ConsumableInfo")))
        {
            // Only direct children describe the installed cartridge. PreviousCartridgeData
            // and capability/threshold values must never become a current percentage.
            string? Value(string name) => node.Elements().FirstOrDefault(e => e.Name.LocalName == name)?.Value;
            if (!IsCartridgeType(Value("ConsumableTypeEnum"))) continue;
            var installed = Value("Installed") ?? Value("ConsumableInstalled") ?? Value("ConsumablePresent");
            if (installed is not null && !IsInstalled(installed)) continue;
            // This firmware has no Installed boolean. Its current ConsumableInfo
            // has ConsumableLifeState entries, while previous-cartridge history
            // is a separate subtree. Respect an explicit missing/removed state.
            var states = node.Elements().Where(e => e.Name.LocalName is "ConsumableLifeState" or "ConsumableState")
                .SelectMany(e => e.DescendantsAndSelf()).Where(e => e.Name.LocalName == "ConsumableState");
            if (states.Any(e => IsAbsent(e.Value))) continue;
            var color = Color(Value("ConsumableLabelCode")) ?? Color(Value("MarkerColor"));
            if (color is null) continue; // CMY group, imaging drum, waste container, etc.
            AddCartridge(supplies, new(color, Level(Value("ConsumablePercentageLevelRemaining")), Value("ConsumableSelectibilityNumber")));
        }
        return Result(printerId, supplies, "Принтер не сообщил числовые уровни картриджей. Неизвестный уровень не означает 0%.");
    }

    internal static PrinterSupplies FromBidi(string printerId, string xml)
    {
        var document = Document(xml);
        var groups = new Dictionary<string, Dictionary<string, BidiValue>>(StringComparer.OrdinalIgnoreCase);
        var hasErrors = document.Descendants().Any(e => e.Name.LocalName == "Error");
        foreach (var schema in document.Descendants().Where(e => e.Name.LocalName == "Schema" && !e.Ancestors().Any(a => a.Elements().Any(c => c.Name.LocalName == "Error"))))
        {
            var path = (string?)schema.Attribute("name");
            const string prefix = "\\Printer.Consumables.";
            if (path is null || !path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) continue;
            var separator = path.LastIndexOf(':');
            if (separator <= prefix.Length) continue;
            var key = path[prefix.Length..separator];
            if (!groups.TryGetValue(key, out var fields)) groups[key] = fields = new(StringComparer.OrdinalIgnoreCase);
            var value = schema.Elements().FirstOrDefault(e => e.Name.LocalName is "BIDI_INT" or "BIDI_STRING" or "BIDI_TEXT" or "BIDI_BOOL");
            if (value is not null) fields[path[(separator + 1)..]] = new(value.Name.LocalName, value.Value);
        }
        var supplies = new Dictionary<string, CartridgeSupply>();
        foreach (var (key, fields) in groups)
        {
            string? Text(string field) => fields.GetValueOrDefault(field)?.Value;
            // Microsoft defines Type and Installed separately from Color. A
            // black developer/drum/waste item is never a black toner cartridge.
            if (!IsCartridgeType(Text("Type"))) continue;
            var installed = fields.GetValueOrDefault("Installed");
            if (installed?.Type != "BIDI_BOOL" || !IsInstalled(installed.Value)) continue;
            var color = Color(Text("Color")) ?? Color(key);
            if (color is null) continue;
            var level = fields.GetValueOrDefault("Level");
            AddCartridge(supplies, new(color, level?.Type == "BIDI_INT" ? Level(level.Value) : null, Text("Model") ?? Text("Name")));
        }
        if (groups.Count == 0 && hasErrors) return SuppliesService.Unknown(printerId, "unsupported", "Драйвер Windows не предоставляет уровни картриджей для этого подключения.");
        return Result(printerId, supplies, "Драйвер не сообщил числовые уровни картриджей.");
    }

    private sealed record BidiValue(string Type, string Value);
}
