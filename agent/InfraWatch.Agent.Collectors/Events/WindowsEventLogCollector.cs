using System.Diagnostics.Eventing.Reader;
using System.Runtime.Versioning;
using System.Text.RegularExpressions;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Agent.Core.Models;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;
using Microsoft.Extensions.Logging;

namespace InfraWatch.Agent.Collectors.Events;

[SupportedOSPlatform("windows")]
public sealed partial class WindowsEventLogCollector : IEventCollector
{
    private const int MaxEventsPerChannelPerCycle = 100;
    private const int MaxMessageLength = 1200;

    private static readonly string[] MonitoredChannels = ["System", "Application"];

    private static readonly HashSet<string> CriticalProviders = new(StringComparer.OrdinalIgnoreCase)
    {
        "Microsoft-Windows-WER-SystemErrorReporting",
        "BugCheck",
        "Microsoft-Windows-WHEA-Logger",
        "Microsoft-Windows-Kernel-Power",
        "Microsoft-Windows-Kernel-General",
        "Disk",
        "stornvme",
        "volsnap",
        "Ntfs",
        "Microsoft-Windows-Ntfs",
        "Service Control Manager",
        "Microsoft-Windows-WindowsUpdateClient",
        "Application Error",
        "Application Hang",
        "Windows Error Reporting",
        ".NET Runtime",
        "nvlddmkm",
        "Display",
        "Microsoft-Windows-Resource-Exhaustion-Detector",
        "Microsoft-Windows-DNS-Client",
        "Tcpip",
        "TPM",
        "VSS",
        "EventLog"
    };

    private readonly ILogger<WindowsEventLogCollector> _logger;

    public WindowsEventLogCollector(ILogger<WindowsEventLogCollector> logger)
    {
        _logger = logger;
    }

    public Task<EventCollectionResult> CollectAsync(
        IReadOnlyDictionary<string, long> bookmarks,
        CancellationToken cancellationToken = default)
    {
        var collectedAt = DateTimeOffset.UtcNow;
        var events = new List<DeviceEventDto>();
        var updatedBookmarks = new Dictionary<string, long>(bookmarks, StringComparer.OrdinalIgnoreCase);
        var warnings = new List<string>();
        var isPartial = false;

        foreach (var channel in MonitoredChannels)
        {
            cancellationToken.ThrowIfCancellationRequested();
            CollectChannel(channel, bookmarks, updatedBookmarks, events, warnings, ref isPartial, cancellationToken);
        }

        return Task.FromResult(new EventCollectionResult
        {
            CollectedAtUtc = collectedAt,
            Events = events,
            UpdatedBookmarks = updatedBookmarks,
            Warnings = warnings,
            IsPartial = isPartial
        });
    }

    private void CollectChannel(
        string channel,
        IReadOnlyDictionary<string, long> bookmarks,
        Dictionary<string, long> updatedBookmarks,
        List<DeviceEventDto> events,
        List<string> warnings,
        ref bool isPartial,
        CancellationToken cancellationToken)
    {
        try
        {
            var hasBookmark = bookmarks.TryGetValue(channel, out var lastRecordId) && lastRecordId > 0;
            // Level 1 = Critical, 2 = Error, 3 = Warning
            var xpath = hasBookmark
                ? $"*[System[(Level=1 or Level=2 or Level=3) and EventRecordID>{lastRecordId}]]"
                : "*[System[(Level=1 or Level=2 or Level=3) and TimeCreated[timediff(@SystemTime) <= 86400000]]]";

            var query = new EventLogQuery(channel, PathType.LogName, xpath)
            {
                ReverseDirection = false
            };

            using var reader = new EventLogReader(query);
            var highestRecordId = lastRecordId;
            var count = 0;

            for (var record = reader.ReadEvent(); record is not null && count < MaxEventsPerChannelPerCycle; record = reader.ReadEvent())
            {
                cancellationToken.ThrowIfCancellationRequested();
                using (record)
                {
                    if (record.RecordId.HasValue && record.RecordId.Value > highestRecordId)
                    {
                        highestRecordId = record.RecordId.Value;
                    }

                    var provider = record.ProviderName ?? "Unknown";
                    var eventId = record.Id;
                    var level = record.Level ?? 4;

                    if (!IsRelevantEvent(provider, eventId, level))
                    {
                        continue;
                    }

                    count++;
                    var severity = MapSeverity(provider, eventId, level);
                    var rawMessage = SafeFormatDescription(record);
                    var sanitized = SanitizeMessage(rawMessage);

                    events.Add(new DeviceEventDto
                    {
                        Source = provider,
                        Channel = channel,
                        EventCode = eventId,
                        Severity = severity,
                        Category = CategorizeEvent(provider, eventId),
                        Title = $"{provider} (EventID {eventId})",
                        Message = sanitized,
                        OccurredAtUtc = record.TimeCreated.HasValue
                            ? new DateTimeOffset(record.TimeCreated.Value.ToUniversalTime(), TimeSpan.Zero)
                            : DateTimeOffset.UtcNow,
                        Metadata = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
                        {
                            ["recordId"] = record.RecordId?.ToString() ?? string.Empty,
                            ["level"] = level.ToString(),
                            ["machineName"] = record.MachineName ?? Environment.MachineName
                        }
                    });
                }
            }

            if (highestRecordId > lastRecordId)
            {
                updatedBookmarks[channel] = highestRecordId;
            }
        }
        catch (UnauthorizedAccessException ex)
        {
            isPartial = true;
            warnings.Add($"Sem permissão para ler Windows Event Log '{channel}': {ex.Message}");
            _logger.LogWarning(ex, "Permissão insuficiente no canal EventLog {Channel}", channel);
        }
        catch (Exception ex)
        {
            isPartial = true;
            warnings.Add($"Falha ao ler Windows Event Log '{channel}': {ex.Message}");
            _logger.LogWarning(ex, "Erro ao ler canal EventLog {Channel}", channel);
        }
    }

    private static bool IsRelevantEvent(string provider, int eventId, byte level)
    {
        // Evita auto-eco de logs internos do próprio agente
        if (provider.StartsWith("InfraWatch", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        // Kernel-Power 41 (Unexpected shutdown / reboot)
        if (provider.Equals("Microsoft-Windows-Kernel-Power", StringComparison.OrdinalIgnoreCase) && eventId == 41)
        {
            return true;
        }

        // Captura TODOS os eventos Críticos (Level 1) e Erros (Level 2) de System e Application
        if (level is 1 or 2)
        {
            return true;
        }

        // Para Avisos (Level 3), filtra pelos provedores críticos de infraestrutura/estabilidade
        if (level == 3 && CriticalProviders.Contains(provider))
        {
            return true;
        }

        return false;
    }

    private static AlertSeverity MapSeverity(string provider, int eventId, byte level)
    {
        if (level == 1 ||
            provider.Equals("BugCheck", StringComparison.OrdinalIgnoreCase) ||
            (provider.Equals("Microsoft-Windows-Kernel-Power", StringComparison.OrdinalIgnoreCase) && eventId == 41) ||
            provider.Equals("Microsoft-Windows-WHEA-Logger", StringComparison.OrdinalIgnoreCase))
        {
            return AlertSeverity.Critical;
        }

        return level switch
        {
            2 => AlertSeverity.Warning,
            3 => AlertSeverity.Attention,
            _ => AlertSeverity.Info
        };
    }

    private static string CategorizeEvent(string provider, int eventId)
    {
        if (provider.Contains("BugCheck", StringComparison.OrdinalIgnoreCase) ||
            (provider.Contains("Kernel-Power", StringComparison.OrdinalIgnoreCase) && eventId == 41))
        {
            return "Crash";
        }

        if (provider.Contains("WHEA", StringComparison.OrdinalIgnoreCase))
        {
            return "HardwareError";
        }

        if (provider.Equals("Disk", StringComparison.OrdinalIgnoreCase) ||
            provider.Contains("Ntfs", StringComparison.OrdinalIgnoreCase))
        {
            return "Storage";
        }

        if (provider.Contains("WindowsUpdate", StringComparison.OrdinalIgnoreCase))
        {
            return "WindowsUpdate";
        }

        if (provider.Contains("Service Control Manager", StringComparison.OrdinalIgnoreCase))
        {
            return "Service";
        }

        return "System";
    }

    private static string? SafeFormatDescription(EventRecord record)
    {
        try
        {
            return record.FormatDescription();
        }
        catch
        {
            return null;
        }
    }

    public static string? SanitizeMessage(string? message)
    {
        if (string.IsNullOrWhiteSpace(message))
        {
            return null;
        }

        // Remove caracteres de controle e normaliza espaços
        var cleaned = ControlCharsRegex().Replace(message, " ").Trim();
        cleaned = MultiSpaceRegex().Replace(cleaned, " ");

        // Mascara possíveis credenciais/tokens acidentais em mensagens de log
        cleaned = SecretMaskRegex().Replace(cleaned, "$1=[REDACTED]");

        if (cleaned.Length > MaxMessageLength)
        {
            cleaned = cleaned[..MaxMessageLength] + "...";
        }

        return cleaned;
    }

    [GeneratedRegex(@"[\r\n\t\x00-\x1F]+")]
    private static partial Regex ControlCharsRegex();

    [GeneratedRegex(@"\s{2,}")]
    private static partial Regex MultiSpaceRegex();

    [GeneratedRegex(@"(?i)(password|pwd|secret|token|apikey|api_key)\s*[:=]\s*\S+")]
    private static partial Regex SecretMaskRegex();
}
