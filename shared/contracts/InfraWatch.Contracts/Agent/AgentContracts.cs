using InfraWatch.Contracts.Enums;

namespace InfraWatch.Contracts.Agent;

public sealed record AgentEnrollRequest
{
    public string EnrollmentToken { get; init; } = string.Empty;
    public string Hostname { get; init; } = string.Empty;
    public string? Fqdn { get; init; }
    public string? DomainOrWorkgroup { get; init; }
    public string MachineFingerprint { get; init; } = string.Empty;
    public string? BiosUuid { get; init; }
    public string? SerialNumber { get; init; }
    public string OperatingSystem { get; init; } = string.Empty;
    public string? OsVersion { get; init; }
    public string? OsBuild { get; init; }
    public string Architecture { get; init; } = "x64";
    public bool IsServer { get; init; }
    public string AgentVersion { get; init; } = "1.0.0";
    public string? PrimaryIpAddress { get; init; }
    public string? PrimaryMacAddress { get; init; }
    public MonitoringProfile? RequestedProfile { get; init; }
    public IReadOnlyList<string> Tags { get; init; } = Array.Empty<string>();
}

public sealed record AgentEnrollResponse
{
    public Guid TenantId { get; init; }
    public Guid DeviceId { get; init; }
    public string AgentToken { get; init; } = string.Empty;
    public DeviceStatus DeviceStatus { get; init; }
    public AgentConfigurationResponse Configuration { get; init; } = new();
    public DateTimeOffset EnrolledAtUtc { get; init; }
}

public sealed record AgentHeartbeatRequest
{
    public Guid DeviceId { get; init; }
    public string AgentVersion { get; init; } = string.Empty;
    public string? ConfigVersion { get; init; }
    public DateTimeOffset SentAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public long UptimeSeconds { get; init; }
    public string? PrimaryIpAddress { get; init; }
    public string? LoggedInUser { get; init; }
    public bool PendingReboot { get; init; }
    public int OfflineQueueDepth { get; init; }
    public double? CpuUsagePercent { get; init; }
    public double? MemoryUsagePercent { get; init; }
    public double? HighestDiskUsagePercent { get; init; }
}

public sealed record AgentHeartbeatResponse
{
    public DateTimeOffset ServerTimeUtc { get; init; } = DateTimeOffset.UtcNow;
    public bool ConfigurationChanged { get; init; }
    public string? LatestConfigVersion { get; init; }
    public bool RequestImmediateInventory { get; init; }
    public bool RequestDiagnostics { get; init; }
    public AgentUpdateManifestDto? PendingUpdate { get; init; }
}

public sealed record TelemetryBatchRequest
{
    public Guid DeviceId { get; init; }
    public Guid BatchId { get; init; } = Guid.NewGuid();
    public DateTimeOffset SentAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public IReadOnlyList<SensorDescriptorDto> Descriptors { get; init; } = Array.Empty<SensorDescriptorDto>();
    public IReadOnlyList<SensorReadingDto> Readings { get; init; } = Array.Empty<SensorReadingDto>();
}

public sealed record SensorDescriptorDto
{
    public string SensorKey { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;
    public string? HardwarePath { get; init; }
    public SensorCategory Category { get; init; }
    public SensorType SensorType { get; init; }
    public string? Unit { get; init; }
    public string? SourceProvider { get; init; }
    public double? MinExpectedValue { get; init; }
    public double? MaxExpectedValue { get; init; }
    public Dictionary<string, string>? Metadata { get; init; }
}

public sealed record SensorReadingDto
{
    public string SensorKey { get; init; } = string.Empty;
    public DateTimeOffset CollectedAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public double? NumericValue { get; init; }
    public string? TextValue { get; init; }
    public SensorAvailabilityState AvailabilityState { get; init; } = SensorAvailabilityState.Available;
    public SensorQuality Quality { get; init; } = SensorQuality.Good;
    public string? StatusMessage { get; init; }
}

public sealed record InventorySnapshotRequest
{
    public Guid DeviceId { get; init; }
    public Guid SnapshotId { get; init; } = Guid.NewGuid();
    public DateTimeOffset CollectedAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public string? CollectionReason { get; init; }
    public string? Hostname { get; init; }
    public string? DomainOrWorkgroup { get; init; }
    public string? OperatingSystem { get; init; }
    public string? OsVersion { get; init; }
    public string? OsBuild { get; init; }
    public string? Manufacturer { get; init; }
    public string? Model { get; init; }
    public string? SerialNumber { get; init; }
    public string? BiosVersion { get; init; }
    public string? PrimaryIpAddress { get; init; }
    public string? PrimaryMacAddress { get; init; }
    public IReadOnlyList<HardwareComponentDto> HardwareComponents { get; init; } = Array.Empty<HardwareComponentDto>();
    public IReadOnlyList<SoftwareItemDto> SoftwareItems { get; init; } = Array.Empty<SoftwareItemDto>();
    public SecurityPostureDto? SecurityPosture { get; init; }
    public IReadOnlyList<ServerRoleStatusDto> ServerRoles { get; init; } = Array.Empty<ServerRoleStatusDto>();
    public IReadOnlyList<BackupJobStatusDto> BackupJobs { get; init; } = Array.Empty<BackupJobStatusDto>();
}

public sealed record HardwareComponentDto
{
    public HardwareComponentCategory Category { get; init; }
    public string ComponentKey { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;
    public string? Manufacturer { get; init; }
    public string? Model { get; init; }
    public string? SerialNumber { get; init; }
    public string? PartNumber { get; init; }
    public string? SlotOrLocation { get; init; }
    public string? FirmwareVersion { get; init; }
    public long? CapacityBytes { get; init; }
    public int? SpeedMhz { get; init; }
    public string? InterfaceType { get; init; }
    public string? Status { get; init; }
    public Dictionary<string, string>? Attributes { get; init; }
}

public sealed record SoftwareItemDto
{
    public string Name { get; init; } = string.Empty;
    public string? Version { get; init; }
    public string? Publisher { get; init; }
    public DateTimeOffset? InstalledAtUtc { get; init; }
    public string? InstallLocation { get; init; }
    public string? Architecture { get; init; }
    public long? EstimatedSizeKb { get; init; }
    public bool IsSystemComponent { get; init; }
}

public sealed record EventsBatchRequest
{
    public Guid DeviceId { get; init; }
    public Guid BatchId { get; init; } = Guid.NewGuid();
    public DateTimeOffset SentAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public IReadOnlyList<DeviceEventDto> Events { get; init; } = Array.Empty<DeviceEventDto>();
}

public sealed record DeviceEventDto
{
    public string Source { get; init; } = string.Empty;
    public string? Channel { get; init; }
    public int? EventCode { get; init; }
    public AlertSeverity Severity { get; init; } = AlertSeverity.Info;
    public string Category { get; init; } = "System";
    public string Title { get; init; } = string.Empty;
    public string? Message { get; init; }
    public DateTimeOffset OccurredAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public Dictionary<string, string>? Metadata { get; init; }
}

public sealed record AgentConfigurationResponse
{
    public string ConfigVersion { get; init; } = "1";
    public MonitoringProfile Profile { get; init; } = MonitoringProfile.Standard;
    public MonitoringIntervalsDto Intervals { get; init; } = new();
    public bool CollectHardwareInventory { get; init; } = true;
    public bool CollectSoftwareInventory { get; init; } = true;
    public bool CollectWindowsEvents { get; init; } = true;
    public bool CollectSecurityPosture { get; init; } = true;
    public bool CollectServerRoles { get; init; } = true;
    public bool CollectBackupStatus { get; init; } = true;
    public int MaxOfflineQueueSize { get; init; } = 10_000;
    public int MaxBatchSize { get; init; } = 250;
    public bool UsbStorageBlocked { get; init; }
    public int UsbUnlockDurationMinutes { get; init; } = 30;
    public bool HasUsbPassword { get; init; }
    public AgentUpdateManifestDto? UpdateManifest { get; init; }
}

public sealed record MonitoringIntervalsDto
{
    public int HeartbeatSeconds { get; init; } = 30;
    public int TelemetryCollectSeconds { get; init; } = 30;
    public int TelemetryFlushSeconds { get; init; } = 60;
    public int InventoryMinutes { get; init; } = 360;
    public int EventsFlushSeconds { get; init; } = 60;
    public int ConfigSyncMinutes { get; init; } = 15;
    public int DiagnosticsMinutes { get; init; } = 30;
}

public sealed record AgentDiagnosticsRequest
{
    public Guid DeviceId { get; init; }
    public DateTimeOffset CollectedAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public string AgentVersion { get; init; } = string.Empty;
    public long AgentUptimeSeconds { get; init; }
    public double ProcessCpuPercent { get; init; }
    public long ProcessMemoryMb { get; init; }
    public int PendingTelemetryItems { get; init; }
    public int PendingEventItems { get; init; }
    public int PendingInventorySnapshots { get; init; }
    public long OfflineDatabaseSizeKb { get; init; }
    public DateTimeOffset? LastSuccessfulSyncUtc { get; init; }
    public int ConsecutiveSyncFailures { get; init; }
    public IReadOnlyList<string> RecentErrors { get; init; } = Array.Empty<string>();
    public Dictionary<string, string>? CollectorHealth { get; init; }
}

public sealed record AgentUpdateStatusRequest
{
    public Guid DeviceId { get; init; }
    public string TargetVersion { get; init; } = string.Empty;
    public string CurrentVersion { get; init; } = string.Empty;
    public string Status { get; init; } = string.Empty;
    public string? Message { get; init; }
    public DateTimeOffset ReportedAtUtc { get; init; } = DateTimeOffset.UtcNow;
}

public sealed record AgentUpdateManifestDto
{
    public string Version { get; init; } = string.Empty;
    public string DownloadUrl { get; init; } = string.Empty;
    public string Sha256Checksum { get; init; } = string.Empty;
    public long FileSizeBytes { get; init; }
    public bool IsMandatory { get; init; }
    public string? ReleaseNotes { get; init; }
    public DateTimeOffset PublishedAtUtc { get; init; }
}

public sealed record SecurityPostureDto
{
    public DateTimeOffset CollectedAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public bool? BitLockerEnabled { get; init; }
    public string? BitLockerProtectionStatus { get; init; }
    public bool? AntivirusEnabled { get; init; }
    public string? AntivirusProduct { get; init; }
    public bool? AntivirusUpToDate { get; init; }
    public bool? FirewallDomainEnabled { get; init; }
    public bool? FirewallPrivateEnabled { get; init; }
    public bool? FirewallPublicEnabled { get; init; }
    public bool? SecureBootEnabled { get; init; }
    public bool? TpmPresent { get; init; }
    public string? TpmVersion { get; init; }
    public bool? UacEnabled { get; init; }
    public bool? RdpEnabled { get; init; }
    public int? PendingWindowsUpdatesCount { get; init; }
    public DateTimeOffset? LastWindowsUpdateUtc { get; init; }
    public int? LocalAdministratorsCount { get; init; }
    public Dictionary<string, string>? AdditionalChecks { get; init; }
}

public sealed record ServerRoleStatusDto
{
    public string RoleName { get; init; } = string.Empty;
    public string? DisplayName { get; init; }
    public bool IsInstalled { get; init; }
    public string Status { get; init; } = "Unknown";
    public string? HealthSummary { get; init; }
    public DateTimeOffset CheckedAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public Dictionary<string, string>? Metrics { get; init; }
}

public sealed record BackupJobStatusDto
{
    public string Provider { get; init; } = string.Empty;
    public string JobName { get; init; } = string.Empty;
    public string Status { get; init; } = "Unknown";
    public DateTimeOffset? LastRunUtc { get; init; }
    public DateTimeOffset? LastSuccessUtc { get; init; }
    public DateTimeOffset? NextRunUtc { get; init; }
    public long? BackupSizeBytes { get; init; }
    public int? DurationSeconds { get; init; }
    public string? Message { get; init; }
}
