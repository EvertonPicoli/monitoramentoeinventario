using InfraWatch.Contracts.Agent;

namespace InfraWatch.Agent.Core.Models;

public sealed record SensorCollectionResult
{
    public string ProviderName { get; init; } = string.Empty;
    public DateTimeOffset CollectedAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public IReadOnlyList<SensorDescriptorDto> Descriptors { get; init; } = Array.Empty<SensorDescriptorDto>();
    public IReadOnlyList<SensorReadingDto> Readings { get; init; } = Array.Empty<SensorReadingDto>();
    public IReadOnlyList<string> Warnings { get; init; } = Array.Empty<string>();
    public bool IsPartial { get; init; }
}

public sealed record HardwareInventoryResult
{
    public DateTimeOffset CollectedAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public string? Hostname { get; init; }
    public string? Fqdn { get; init; }
    public string? DomainOrWorkgroup { get; init; }
    public string? OperatingSystem { get; init; }
    public string? OsVersion { get; init; }
    public string? OsBuild { get; init; }
    public string? Architecture { get; init; }
    public bool IsServer { get; init; }
    public string? Manufacturer { get; init; }
    public string? Model { get; init; }
    public string? SerialNumber { get; init; }
    public string? BiosUuid { get; init; }
    public string? BiosVersion { get; init; }
    public string? PrimaryIpAddress { get; init; }
    public string? PrimaryMacAddress { get; init; }
    public string MachineFingerprint { get; init; } = string.Empty;
    public IReadOnlyList<HardwareComponentDto> Components { get; init; } = Array.Empty<HardwareComponentDto>();
    public IReadOnlyList<string> Warnings { get; init; } = Array.Empty<string>();
    public bool IsPartial { get; init; }
}

public sealed record SoftwareInventoryResult
{
    public DateTimeOffset CollectedAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public IReadOnlyList<SoftwareItemDto> Items { get; init; } = Array.Empty<SoftwareItemDto>();
    public IReadOnlyList<string> Warnings { get; init; } = Array.Empty<string>();
    public bool IsPartial { get; init; }
}

public sealed record EventCollectionResult
{
    public DateTimeOffset CollectedAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public IReadOnlyList<DeviceEventDto> Events { get; init; } = Array.Empty<DeviceEventDto>();
    public Dictionary<string, long> UpdatedBookmarks { get; init; } = new(StringComparer.OrdinalIgnoreCase);
    public IReadOnlyList<string> Warnings { get; init; } = Array.Empty<string>();
    public bool IsPartial { get; init; }
}

public enum QueueItemKind
{
    Events = 1,
    Inventory = 2,
    Telemetry = 3,
    Diagnostics = 4,
    DiskHealth = 5,
    Processes = 6
}

public sealed record QueuedItem
{
    public long Id { get; init; }
    public Guid BatchId { get; init; }
    public QueueItemKind Kind { get; init; }
    public int Priority { get; init; }
    public string PayloadJson { get; init; } = string.Empty;
    public DateTimeOffset CreatedAtUtc { get; init; }
    public int Attempts { get; init; }
    public DateTimeOffset NextRetryUtc { get; init; }
}

public sealed record QueueStats
{
    public int PendingEvents { get; init; }
    public int PendingInventory { get; init; }
    public int PendingTelemetry { get; init; }
    public int PendingDiagnostics { get; init; }
    public int PendingDiskHealth { get; init; }
    public int PendingProcesses { get; init; }
    public int TotalPending => PendingEvents + PendingInventory + PendingTelemetry + PendingDiagnostics + PendingDiskHealth + PendingProcesses;
    public long DatabaseSizeBytes { get; init; }
    public long DroppedItemsCount { get; init; }
}

public sealed record UpdateVerificationResult
{
    public bool IsValid { get; init; }
    public string? DownloadedFilePath { get; init; }
    public string? ComputedSha256 { get; init; }
    public string? FailureReason { get; init; }
}
