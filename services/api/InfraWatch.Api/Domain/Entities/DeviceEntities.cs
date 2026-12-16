using System.ComponentModel.DataAnnotations;
using InfraWatch.Contracts.Enums;

namespace InfraWatch.Api.Domain.Entities;

public sealed class Device : TenantEntityBase
{
    public Guid CompanyId { get; set; }
    public Guid? SiteId { get; set; }
    public Guid? DepartmentId { get; set; }
    public Guid? DeviceGroupId { get; set; }

    [MaxLength(160)]
    public string Hostname { get; set; } = string.Empty;

    [MaxLength(160)]
    public string? DisplayName { get; set; }

    [MaxLength(256)]
    public string? Fqdn { get; set; }

    [MaxLength(120)]
    public string? DomainOrWorkgroup { get; set; }

    [MaxLength(256)]
    public string MachineFingerprint { get; set; } = string.Empty;

    [MaxLength(128)]
    public string? BiosUuid { get; set; }

    [MaxLength(128)]
    public string? SerialNumber { get; set; }

    [MaxLength(120)]
    public string? AssetTag { get; set; }

    [MaxLength(120)]
    public string? Manufacturer { get; set; }

    [MaxLength(160)]
    public string? Model { get; set; }

    [MaxLength(120)]
    public string? BiosVersion { get; set; }

    [MaxLength(180)]
    public string OperatingSystem { get; set; } = string.Empty;

    [MaxLength(80)]
    public string? OsVersion { get; set; }

    [MaxLength(80)]
    public string? OsBuild { get; set; }

    [MaxLength(32)]
    public string Architecture { get; set; } = "x64";

    public bool IsServer { get; set; }
    public DeviceStatus Status { get; set; } = DeviceStatus.PendingApproval;
    public MonitoringProfile MonitoringProfile { get; set; } = MonitoringProfile.Standard;

    [MaxLength(64)]
    public string? PrimaryIpAddress { get; set; }

    [MaxLength(64)]
    public string? PrimaryMacAddress { get; set; }

    [MaxLength(160)]
    public string? LoggedInUser { get; set; }

    [MaxLength(160)]
    public string? AssignedUser { get; set; }

    public long UptimeSeconds { get; set; }
    public bool PendingReboot { get; set; }
    public double? LastCpuUsagePercent { get; set; }
    public double? LastMemoryUsagePercent { get; set; }
    public double? LastHighestDiskUsagePercent { get; set; }
    public int? LastHealthScore { get; set; }
    public int? LastComplianceScore { get; set; }
    public bool RequestImmediateInventory { get; set; }
    public bool RequestDiagnostics { get; set; }
    public DateTimeOffset? LastSeenAtUtc { get; set; }
    public DateTimeOffset? EnrolledAtUtc { get; set; }

    [MaxLength(1000)]
    public string? TagsJson { get; set; }

    [MaxLength(2000)]
    public string? Notes { get; set; }

    public Company? Company { get; set; }
    public Site? Site { get; set; }
    public Department? Department { get; set; }
    public DeviceGroup? DeviceGroup { get; set; }
}

public sealed class AgentInstallation : TenantEntityBase
{
    public Guid DeviceId { get; set; }

    [MaxLength(40)]
    public string AgentVersion { get; set; } = "1.0.0";

    [MaxLength(40)]
    public string? ConfigVersion { get; set; }

    [MaxLength(40)]
    public string? TargetUpdateVersion { get; set; }

    [MaxLength(64)]
    public string? UpdateStatus { get; set; }

    [MaxLength(512)]
    public string? UpdateMessage { get; set; }

    public long AgentUptimeSeconds { get; set; }
    public double? ProcessCpuPercent { get; set; }
    public long? ProcessMemoryMb { get; set; }
    public int OfflineQueueDepth { get; set; }
    public long OfflineDatabaseSizeKb { get; set; }
    public int ConsecutiveSyncFailures { get; set; }
    public DateTimeOffset? LastSuccessfulSyncUtc { get; set; }
    public DateTimeOffset? LastDiagnosticsAtUtc { get; set; }
    public string? CollectorHealthJson { get; set; }
    public string? RecentErrorsJson { get; set; }

    public Device? Device { get; set; }
}

public sealed class AgentCredential : TenantEntityBase
{
    public Guid DeviceId { get; set; }
    public Guid CompanyId { get; set; }

    [MaxLength(128)]
    public string CredentialHash { get; set; } = string.Empty;

    [MaxLength(32)]
    public string KeyPrefix { get; set; } = string.Empty;

    public bool IsRevoked { get; set; }
    public DateTimeOffset? RevokedAtUtc { get; set; }

    [MaxLength(200)]
    public string? RevokedReason { get; set; }

    public DateTimeOffset? LastUsedAtUtc { get; set; }

    public Device? Device { get; set; }
}

public sealed class EnrollmentToken : TenantEntityBase
{
    public Guid CompanyId { get; set; }
    public Guid? SiteId { get; set; }
    public Guid? DepartmentId { get; set; }
    public Guid? CreatedByUserId { get; set; }

    [MaxLength(128)]
    public string TokenHash { get; set; } = string.Empty;

    [MaxLength(32)]
    public string TokenPrefix { get; set; } = string.Empty;

    [MaxLength(160)]
    public string? Description { get; set; }

    public MonitoringProfile DefaultProfile { get; set; } = MonitoringProfile.Standard;
    public int MaxUses { get; set; } = 1;
    public int UsedCount { get; set; }
    public DateTimeOffset ExpiresAtUtc { get; set; }
    public bool IsRevoked { get; set; }
    public DateTimeOffset? LastUsedAtUtc { get; set; }

    public Company? Company { get; set; }
}

public sealed class ProcessedBatch : TenantEntityBase
{
    public Guid DeviceId { get; set; }
    public Guid BatchId { get; set; }

    [MaxLength(40)]
    public string BatchType { get; set; } = string.Empty;

    public DateTimeOffset ProcessedAtUtc { get; set; } = DateTimeOffset.UtcNow;
}
