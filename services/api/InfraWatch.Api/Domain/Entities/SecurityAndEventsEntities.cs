using System.ComponentModel.DataAnnotations;
using InfraWatch.Contracts.Enums;

namespace InfraWatch.Api.Domain.Entities;

public sealed class DeviceEvent : TenantEntityBase
{
    public Guid DeviceId { get; set; }

    [MaxLength(160)]
    public string Source { get; set; } = string.Empty;

    [MaxLength(120)]
    public string? Channel { get; set; }

    public int? EventCode { get; set; }
    public AlertSeverity Severity { get; set; } = AlertSeverity.Info;

    [MaxLength(80)]
    public string Category { get; set; } = "System";

    [MaxLength(300)]
    public string Title { get; set; } = string.Empty;

    public string? Message { get; set; }
    public DateTimeOffset OccurredAtUtc { get; set; }
    public string? MetadataJson { get; set; }

    public Device? Device { get; set; }
}

public sealed class SecurityPostureRecord : TenantEntityBase
{
    public Guid DeviceId { get; set; }
    public DateTimeOffset CollectedAtUtc { get; set; } = DateTimeOffset.UtcNow;
    public bool? BitLockerEnabled { get; set; }

    [MaxLength(120)]
    public string? BitLockerProtectionStatus { get; set; }

    public bool? AntivirusEnabled { get; set; }

    [MaxLength(160)]
    public string? AntivirusProduct { get; set; }

    public bool? AntivirusUpToDate { get; set; }
    public bool? FirewallDomainEnabled { get; set; }
    public bool? FirewallPrivateEnabled { get; set; }
    public bool? FirewallPublicEnabled { get; set; }
    public bool? SecureBootEnabled { get; set; }
    public bool? TpmPresent { get; set; }

    [MaxLength(40)]
    public string? TpmVersion { get; set; }

    public bool? UacEnabled { get; set; }
    public bool? RdpEnabled { get; set; }
    public int? PendingWindowsUpdatesCount { get; set; }
    public DateTimeOffset? LastWindowsUpdateUtc { get; set; }
    public int? LocalAdministratorsCount { get; set; }
    public string? AdditionalChecksJson { get; set; }

    public Device? Device { get; set; }
}

public sealed class ServerRoleRecord : TenantEntityBase
{
    public Guid DeviceId { get; set; }

    [MaxLength(120)]
    public string RoleName { get; set; } = string.Empty;

    [MaxLength(200)]
    public string? DisplayName { get; set; }

    public bool IsInstalled { get; set; }

    [MaxLength(64)]
    public string Status { get; set; } = "Unknown";

    [MaxLength(400)]
    public string? HealthSummary { get; set; }

    public DateTimeOffset CheckedAtUtc { get; set; } = DateTimeOffset.UtcNow;
    public string? MetricsJson { get; set; }

    public Device? Device { get; set; }
}

public sealed class BackupJobRecord : TenantEntityBase
{
    public Guid DeviceId { get; set; }

    [MaxLength(120)]
    public string Provider { get; set; } = string.Empty;

    [MaxLength(200)]
    public string JobName { get; set; } = string.Empty;

    [MaxLength(64)]
    public string Status { get; set; } = "Unknown";

    public DateTimeOffset? LastRunUtc { get; set; }
    public DateTimeOffset? LastSuccessUtc { get; set; }
    public DateTimeOffset? NextRunUtc { get; set; }
    public long? BackupSizeBytes { get; set; }
    public int? DurationSeconds { get; set; }

    [MaxLength(500)]
    public string? Message { get; set; }

    public Device? Device { get; set; }
}
