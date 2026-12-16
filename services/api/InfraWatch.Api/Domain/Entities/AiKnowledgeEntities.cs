using System.ComponentModel.DataAnnotations;

namespace InfraWatch.Api.Domain.Entities;

public sealed class KnowledgeCase : TenantEntityBase
{
    [MaxLength(200)]
    public string PatternKey { get; set; } = string.Empty;

    [MaxLength(40)]
    public string SourceType { get; set; } = "Manual"; // Event | Diagnostic | Alert | Ticket | HardwareChange | DiskHealth | Manual

    [MaxLength(240)]
    public string Title { get; set; } = string.Empty;

    [MaxLength(2000)]
    public string SymptomsSummary { get; set; } = string.Empty;

    [MaxLength(2000)]
    public string? RootCause { get; set; }

    [MaxLength(4000)]
    public string? ResolutionSteps { get; set; }

    [MaxLength(600)]
    public string? Keywords { get; set; }

    public bool IsFalsePositive { get; set; }
    public int ConfirmedCount { get; set; }
    public int RejectedCount { get; set; }
    public double ConfidenceScore { get; set; } = 50.0;
    public int TimesSuggested { get; set; }

    [MaxLength(160)]
    public string? CreatedByUserName { get; set; }

    public DateTimeOffset? LastAppliedAtUtc { get; set; }
}

public sealed class DecisionFeedbackRecord : TenantEntityBase
{
    public Guid? KnowledgeCaseId { get; set; }

    [MaxLength(64)]
    public string EntityType { get; set; } = "Manual";

    [MaxLength(128)]
    public string? EntityId { get; set; }

    public Guid? DeviceId { get; set; }

    [MaxLength(40)]
    public string FeedbackType { get; set; } = "ConfirmedSolution"; // ConfirmedSolution | FalsePositive | Helpful | NotHelpful

    [MaxLength(2000)]
    public string? Notes { get; set; }

    public Guid UserId { get; set; }

    [MaxLength(160)]
    public string UserName { get; set; } = string.Empty;

    public DateTimeOffset RecordedAtUtc { get; set; } = DateTimeOffset.UtcNow;

    public KnowledgeCase? KnowledgeCase { get; set; }
}

public sealed class DeviceTelemetryBaseline : TenantEntityBase
{
    public Guid DeviceId { get; set; }

    [MaxLength(120)]
    public string MetricKey { get; set; } = string.Empty;

    public double MeanValue { get; set; }
    public double StdDevValue { get; set; }
    public double MinObserved { get; set; }
    public double MaxObserved { get; set; }
    public int SampleCount { get; set; }

    public Device? Device { get; set; }
}
