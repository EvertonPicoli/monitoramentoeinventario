using System.ComponentModel.DataAnnotations;
using InfraWatch.Contracts.Enums;

namespace InfraWatch.Api.Domain.Entities;

public sealed class MaintenanceRecord : TenantEntityBase
{
    public Guid DeviceId { get; set; }

    [MaxLength(80)]
    public string MaintenanceType { get; set; } = "Preventiva"; // Preventiva | Corretiva | Upgrade | Limpeza | Garantia

    [MaxLength(200)]
    public string Title { get; set; } = string.Empty;

    [MaxLength(2000)]
    public string? Description { get; set; }

    [MaxLength(160)]
    public string? PerformedBy { get; set; }

    public DateTimeOffset PerformedAtUtc { get; set; } = DateTimeOffset.UtcNow;
    public decimal? Cost { get; set; }

    [MaxLength(80)]
    public string? TicketReference { get; set; }

    public Guid? CreatedByUserId { get; set; }

    public Device? Device { get; set; }
}

public sealed class MaintenanceSchedule : TenantEntityBase
{
    public Guid DeviceId { get; set; }

    [MaxLength(200)]
    public string Title { get; set; } = string.Empty;

    [MaxLength(1000)]
    public string? Description { get; set; }

    public int IntervalDays { get; set; } = 90;
    public DateTimeOffset NextDueAtUtc { get; set; }
    public DateTimeOffset? LastCompletedAtUtc { get; set; }
    public bool IsActive { get; set; } = true;

    public Device? Device { get; set; }
}

public sealed class WarrantyRecord : TenantEntityBase
{
    public Guid DeviceId { get; set; }

    [MaxLength(160)]
    public string Provider { get; set; } = string.Empty;

    [MaxLength(120)]
    public string? ContractNumber { get; set; }

    [MaxLength(80)]
    public string? InvoiceNumber { get; set; }

    public DateTimeOffset StartDateUtc { get; set; }
    public DateTimeOffset EndDateUtc { get; set; }

    [MaxLength(400)]
    public string? CoverageDetails { get; set; }

    public Device? Device { get; set; }
}

public sealed class AttachmentRecord : TenantEntityBase
{
    public Guid DeviceId { get; set; }

    [MaxLength(240)]
    public string FileName { get; set; } = string.Empty;

    [MaxLength(120)]
    public string ContentType { get; set; } = "application/octet-stream";

    public long FileSizeBytes { get; set; }

    [MaxLength(128)]
    public string Sha256Checksum { get; set; } = string.Empty;

    [MaxLength(500)]
    public string StoragePath { get; set; } = string.Empty;

    [MaxLength(80)]
    public string Category { get; set; } = "Document";

    public Guid? UploadedByUserId { get; set; }

    public Device? Device { get; set; }
}

public sealed class DiagnosticFinding : TenantEntityBase
{
    public Guid DeviceId { get; set; }

    [MaxLength(80)]
    public string Category { get; set; } = "Thermal";

    [MaxLength(120)]
    public string RuleCode { get; set; } = string.Empty;

    public AlertSeverity Severity { get; set; } = AlertSeverity.Warning;

    [MaxLength(240)]
    public string Title { get; set; } = string.Empty;

    [MaxLength(1500)]
    public string Hypothesis { get; set; } = string.Empty;

    public string EvidencesJson { get; set; } = "[]";
    public double ConfidenceScore { get; set; } = 0.7;
    public string RecommendationsJson { get; set; } = "[]";

    [MaxLength(600)]
    public string Limitations { get; set; } = "Diagnóstico automatizado baseado em telemetria e regras heurísticas; não substitui inspeção física ou testes bancada.";

    [MaxLength(40)]
    public string Source { get; set; } = "RulesEngine"; // RulesEngine | AiAssisted

    public bool IsActive { get; set; } = true;
    public DateTimeOffset DetectedAtUtc { get; set; } = DateTimeOffset.UtcNow;

    public Device? Device { get; set; }
}

public sealed class HealthScoreRecord : TenantEntityBase
{
    public Guid DeviceId { get; set; }
    public DateTimeOffset CalculatedAtUtc { get; set; } = DateTimeOffset.UtcNow;
    public int OperationalScore { get; set; } = 100;
    public int ComplianceScore { get; set; } = 100;
    public int? ThermalScore { get; set; }
    public int? StorageScore { get; set; }
    public int? MemoryScore { get; set; }
    public int? SecurityScore { get; set; }
    public int? StabilityScore { get; set; }
    public int? BackupScore { get; set; }
    public string BreakdownJson { get; set; } = "{}";

    public Device? Device { get; set; }
}

public sealed class AgentConfiguration : TenantEntityBase
{
    public Guid? CompanyId { get; set; }
    public Guid? DeviceId { get; set; }

    [MaxLength(40)]
    public string ConfigVersion { get; set; } = "1";

    public MonitoringProfile Profile { get; set; } = MonitoringProfile.Standard;
    public int HeartbeatSeconds { get; set; } = 30;
    public int TelemetryCollectSeconds { get; set; } = 30;
    public int TelemetryFlushSeconds { get; set; } = 60;
    public int InventoryMinutes { get; set; } = 360;
    public int EventsFlushSeconds { get; set; } = 60;
    public int ConfigSyncMinutes { get; set; } = 15;
    public int DiagnosticsMinutes { get; set; } = 30;
    public bool CollectHardwareInventory { get; set; } = true;
    public bool CollectSoftwareInventory { get; set; } = true;
    public bool CollectWindowsEvents { get; set; } = true;
    public bool CollectSecurityPosture { get; set; } = true;
    public bool CollectServerRoles { get; set; } = true;
    public bool CollectBackupStatus { get; set; } = true;
    public int MaxOfflineQueueSize { get; set; } = 10_000;
    public int MaxBatchSize { get; set; } = 250;
    public string? IntervalsJson { get; set; }
}

public sealed class AgentVersion : EntityBase
{
    [MaxLength(40)]
    public string Version { get; set; } = string.Empty;

    [MaxLength(500)]
    public string DownloadUrl { get; set; } = string.Empty;

    [MaxLength(128)]
    public string Sha256Checksum { get; set; } = string.Empty;

    public long FileSizeBytes { get; set; }
    public bool IsMandatory { get; set; }
    public bool IsActive { get; set; } = true;

    [MaxLength(2000)]
    public string? ReleaseNotes { get; set; }

    public DateTimeOffset PublishedAtUtc { get; set; } = DateTimeOffset.UtcNow;
}

public sealed class AgentUpdateRelease : TenantEntityBase
{
    [MaxLength(64)]
    public string Version { get; set; } = string.Empty;

    [MaxLength(260)]
    public string FileName { get; set; } = string.Empty;

    [MaxLength(500)]
    public string StorageFileName { get; set; } = string.Empty;

    public long FileSizeBytes { get; set; }

    [MaxLength(128)]
    public string Sha256 { get; set; } = string.Empty;

    [MaxLength(2000)]
    public string? Notes { get; set; }

    public DateTimeOffset UploadedAtUtc { get; set; } = DateTimeOffset.UtcNow;

    public Guid? UploadedByUserId { get; set; }

    [MaxLength(160)]
    public string? UploadedByName { get; set; }
}

public sealed class AuditLog : TenantEntityBase
{
    public Guid? UserId { get; set; }

    [MaxLength(160)]
    public string? ActorName { get; set; }

    [MaxLength(100)]
    public string Action { get; set; } = string.Empty;

    [MaxLength(100)]
    public string EntityType { get; set; } = string.Empty;

    [MaxLength(128)]
    public string? EntityId { get; set; }

    [MaxLength(64)]
    public string? IpAddress { get; set; }

    [MaxLength(128)]
    public string? CorrelationId { get; set; }

    public string? DetailsJson { get; set; }
    public DateTimeOffset OccurredAtUtc { get; set; } = DateTimeOffset.UtcNow;
}

public sealed class SystemSetting : TenantEntityBase
{
    [MaxLength(120)]
    public string Key { get; set; } = string.Empty;

    [MaxLength(2000)]
    public string Value { get; set; } = string.Empty;

    [MaxLength(80)]
    public string Category { get; set; } = "General";

    [MaxLength(400)]
    public string? Description { get; set; }

    public bool IsSecret { get; set; }
}
