using System.Text.Json.Serialization;

namespace InfraWatch.Contracts.Processes;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum VirusTotalVerdict
{
    Clean = 1,
    Suspicious = 2,
    Malicious = 3,
    NotFound = 4,
    NoHash = 5,
    Error = 6
}

public sealed record RunningProcessDto
{
    public int Pid { get; init; }
    public string Name { get; init; } = string.Empty;
    public string? WindowTitle { get; init; }
    public string? ExecutablePath { get; init; }
    public string? ExecutableSha256 { get; init; }
    public double CpuPercent { get; init; }
    public long WorkingSetBytes { get; init; }
    public long PrivateMemoryBytes { get; init; }
    public int ThreadCount { get; init; }
    public int HandleCount { get; init; }
    public string? PriorityClass { get; init; }
    public DateTimeOffset? StartedAtUtc { get; init; }
    public bool Responding { get; init; } = true;
    // Detalhes avançados (estilo Process Explorer)
    public int? ParentPid { get; init; }
    public string? CommandLine { get; init; }
    public string? UserName { get; init; }
    public string? CompanyName { get; init; }
    public string? FileDescription { get; init; }
    public string? FileVersion { get; init; }
    public bool? IsSigned { get; init; }
    public string? SignerName { get; init; }
    public long? IoReadBytes { get; init; }
    public long? IoWriteBytes { get; init; }
}

public sealed record NetworkConnectionDto
{
    public string Protocol { get; init; } = "TCP";
    public string LocalAddress { get; init; } = string.Empty;
    public int LocalPort { get; init; }
    public string? RemoteAddress { get; init; }
    public int? RemotePort { get; init; }
    public string State { get; init; } = string.Empty;
    public int Pid { get; init; }
    public string ProcessName { get; init; } = string.Empty;
    public string? ExecutablePath { get; init; }
}

public sealed record ProcessSnapshotBatchRequest
{
    public Guid BatchId { get; init; } = Guid.NewGuid();
    public DateTimeOffset CollectedAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public int TotalProcessCount { get; init; }
    public double TotalCpuPercent { get; init; }
    public long TotalMemoryBytes { get; init; }
    public List<RunningProcessDto> Processes { get; init; } = [];
    public List<NetworkConnectionDto> Connections { get; init; } = [];
}

public sealed record DeviceProcessSnapshotDto
{
    public Guid DeviceId { get; init; }
    public string DeviceHostname { get; init; } = string.Empty;
    public string? DeviceDisplayName { get; init; }
    public DateTimeOffset CollectedAtUtc { get; init; }
    public int TotalProcessCount { get; init; }
    public double TotalCpuPercent { get; init; }
    public long TotalMemoryBytes { get; init; }
    public List<RunningProcessDto> Processes { get; init; } = [];
    public List<NetworkConnectionDto> Connections { get; init; } = [];
}

public sealed record ProcessVirusScanItemDto
{
    public int Pid { get; init; }
    public string Name { get; init; } = string.Empty;
    public string? ExecutablePath { get; init; }
    public string? Sha256 { get; init; }
    public VirusTotalVerdict Verdict { get; init; }
    public int MaliciousCount { get; init; }
    public int SuspiciousCount { get; init; }
    public int HarmlessCount { get; init; }
    public int UndetectedCount { get; init; }
    public int TotalEngines { get; init; }
    public string? ThreatLabel { get; init; }
    public string? VirusTotalUrl { get; init; }
    public bool FromCache { get; init; }
    public DateTimeOffset ScannedAtUtc { get; init; }
    public string? Message { get; init; }
}

public sealed record DeviceVirusScanResultDto
{
    public Guid DeviceId { get; init; }
    public string DeviceHostname { get; init; } = string.Empty;
    public DateTimeOffset ScannedAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public bool ApiConfigured { get; init; }
    public int TotalProcessesAnalyzed { get; init; }
    public int TotalUniqueHashes { get; init; }
    public int MaliciousCount { get; init; }
    public int SuspiciousCount { get; init; }
    public int CleanCount { get; init; }
    public int UnknownCount { get; init; }
    public int SkippedNoHashCount { get; init; }
    public bool RateLimited { get; init; }
    public string? Notice { get; init; }
    public List<ProcessVirusScanItemDto> Items { get; init; } = [];
}
