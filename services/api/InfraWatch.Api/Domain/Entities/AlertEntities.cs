using System.ComponentModel.DataAnnotations;
using InfraWatch.Contracts.Enums;

namespace InfraWatch.Api.Domain.Entities;

public sealed class AlertRule : TenantEntityBase
{
    public Guid? CompanyId { get; set; }
    public Guid? DeviceId { get; set; }

    [MaxLength(180)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(500)]
    public string? Description { get; set; }

    [MaxLength(64)]
    public string RuleType { get; set; } = "ThresholdUpper"; // ThresholdUpper | ThresholdLower | DeviceOffline | HardwareChange | SmartCritical | AntivirusDisabled | BackupFailed

    public SensorCategory? SensorCategory { get; set; }
    public SensorType? SensorType { get; set; }

    [MaxLength(200)]
    public string? SensorKeyPattern { get; set; }

    public double? ThresholdValue { get; set; }
    public double? HysteresisValue { get; set; }
    public int CooldownMinutes { get; set; } = 15;
    public AlertSeverity Severity { get; set; } = AlertSeverity.Warning;
    public bool IsEnabled { get; set; } = true;
}

public sealed class AlertInstance : TenantEntityBase
{
    public Guid? AlertRuleId { get; set; }
    public Guid DeviceId { get; set; }
    public Guid? SensorId { get; set; }

    [MaxLength(200)]
    public string DeduplicationKey { get; set; } = string.Empty;

    [MaxLength(240)]
    public string Title { get; set; } = string.Empty;

    [MaxLength(1000)]
    public string Message { get; set; } = string.Empty;

    [MaxLength(64)]
    public string Category { get; set; } = "System";

    public AlertSeverity Severity { get; set; } = AlertSeverity.Warning;
    public AlertStatus Status { get; set; } = AlertStatus.Open;
    public double? CurrentValue { get; set; }
    public double? ThresholdValue { get; set; }
    public DateTimeOffset OpenedAtUtc { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset LastTriggeredAtUtc { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? AcknowledgedAtUtc { get; set; }
    public Guid? AcknowledgedByUserId { get; set; }
    public DateTimeOffset? ResolvedAtUtc { get; set; }
    public Guid? ResolvedByUserId { get; set; }
    public DateTimeOffset? SilencedUntilUtc { get; set; }

    [MaxLength(400)]
    public string? ResolutionNotes { get; set; }

    public int TriggerCount { get; set; } = 1;

    public Device? Device { get; set; }
    public AlertRule? AlertRule { get; set; }
    public ICollection<AlertTransition> Transitions { get; set; } = new List<AlertTransition>();
}

public sealed class AlertTransition : TenantEntityBase
{
    public Guid AlertInstanceId { get; set; }
    public AlertStatus FromStatus { get; set; }
    public AlertStatus ToStatus { get; set; }
    public Guid? ActorUserId { get; set; }

    [MaxLength(160)]
    public string? ActorName { get; set; }

    [MaxLength(500)]
    public string? Note { get; set; }

    public DateTimeOffset TransitionedAtUtc { get; set; } = DateTimeOffset.UtcNow;

    public AlertInstance? AlertInstance { get; set; }
}

public sealed class NotificationChannel : TenantEntityBase
{
    [MaxLength(140)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(40)]
    public string ChannelType { get; set; } = "Internal"; // Internal | Smtp | Webhook

    [MaxLength(500)]
    public string? Target { get; set; }

    public string? ConfigurationJson { get; set; }
    public AlertSeverity MinimumSeverity { get; set; } = AlertSeverity.Warning;
    public bool IsEnabled { get; set; } = true;
}

public sealed class NotificationDelivery : TenantEntityBase
{
    public Guid? NotificationChannelId { get; set; }
    public Guid? AlertInstanceId { get; set; }

    [MaxLength(40)]
    public string ChannelType { get; set; } = "Internal";

    [MaxLength(500)]
    public string Target { get; set; } = string.Empty;

    [MaxLength(240)]
    public string Subject { get; set; } = string.Empty;

    public string Payload { get; set; } = string.Empty;

    [MaxLength(32)]
    public string Status { get; set; } = "Pending"; // Pending | Sent | Failed | Blocked

    public int Attempts { get; set; }
    public DateTimeOffset? SentAtUtc { get; set; }

    [MaxLength(500)]
    public string? ErrorMessage { get; set; }

    public NotificationChannel? NotificationChannel { get; set; }
}
