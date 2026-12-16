using System.ComponentModel.DataAnnotations;

namespace InfraWatch.Api.Dtos;

public sealed class RecordAiFeedbackRequest
{
    public Guid? KnowledgeCaseId { get; set; }

    [MaxLength(200)]
    public string? PatternKey { get; set; }

    [MaxLength(40)]
    public string SourceType { get; set; } = "Manual";

    [MaxLength(64)]
    public string? EntityType { get; set; }

    [MaxLength(128)]
    public string? EntityId { get; set; }

    public Guid? DeviceId { get; set; }

    [Required]
    [MaxLength(40)]
    public string FeedbackType { get; set; } = "ConfirmedSolution"; // ConfirmedSolution | FalsePositive | Helpful | NotHelpful

    [MaxLength(240)]
    public string? Title { get; set; }

    [MaxLength(2000)]
    public string? SymptomsSummary { get; set; }

    [MaxLength(2000)]
    public string? RootCause { get; set; }

    [MaxLength(4000)]
    public string? ResolutionSteps { get; set; }

    [MaxLength(600)]
    public string? Keywords { get; set; }

    [MaxLength(2000)]
    public string? Notes { get; set; }
}

public sealed class AiAnalyzeRequest
{
    [Required]
    public Guid DeviceId { get; set; }

    [MaxLength(200)]
    public string? PatternKey { get; set; }

    [MaxLength(1000)]
    public string? Question { get; set; }
}

public sealed class UpdateAiProviderRequest
{
    [Required]
    [MaxLength(40)]
    public string Provider { get; set; } = "None"; // None | Ollama | Gemini | OpenAI | Grok

    [MaxLength(500)]
    public string? Endpoint { get; set; }

    [MaxLength(120)]
    public string? Model { get; set; }

    [MaxLength(500)]
    public string? ApiKey { get; set; }
}

public sealed class AiOverviewDto
{
    public int TotalCases { get; set; }
    public int ConfirmedSolutions { get; set; }
    public int FalsePositivesLearned { get; set; }
    public int TotalFeedbacks { get; set; }
    public double AverageConfidence { get; set; }
    public int BaselinesTracked { get; set; }
    public string Provider { get; set; } = "None";
    public string? Endpoint { get; set; }
    public string? Model { get; set; }
    public bool HasApiKey { get; set; }
}

public sealed class AiKnowledgeCaseDto
{
    public Guid Id { get; set; }
    public string PatternKey { get; set; } = string.Empty;
    public string SourceType { get; set; } = string.Empty;
    public string Title { get; set; } = string.Empty;
    public string SymptomsSummary { get; set; } = string.Empty;
    public string? RootCause { get; set; }
    public string? ResolutionSteps { get; set; }
    public string? Keywords { get; set; }
    public bool IsFalsePositive { get; set; }
    public int ConfirmedCount { get; set; }
    public int RejectedCount { get; set; }
    public double ConfidenceScore { get; set; }
    public int TimesSuggested { get; set; }
    public string? CreatedByUserName { get; set; }
    public DateTimeOffset? LastAppliedAtUtc { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }
    public DateTimeOffset UpdatedAtUtc { get; set; }
}

public sealed class AiSimilarCaseDto
{
    public Guid Id { get; set; }
    public string PatternKey { get; set; } = string.Empty;
    public string SourceType { get; set; } = string.Empty;
    public string Title { get; set; } = string.Empty;
    public string SymptomsSummary { get; set; } = string.Empty;
    public string? RootCause { get; set; }
    public string? ResolutionSteps { get; set; }
    public bool IsFalsePositive { get; set; }
    public int ConfirmedCount { get; set; }
    public int RejectedCount { get; set; }
    public double ConfidenceScore { get; set; }
    public double MatchScore { get; set; }
}

public sealed class AiBaselineAnomalyDto
{
    public string MetricKey { get; set; } = string.Empty;
    public string SensorName { get; set; } = string.Empty;
    public string? Unit { get; set; }
    public double CurrentValue { get; set; }
    public double MeanValue { get; set; }
    public double StdDevValue { get; set; }
    public double UpperThreshold { get; set; }
    public double DeviationUnits { get; set; }
    public int SampleCount { get; set; }
    public string Severity { get; set; } = "Warning";
    public string Summary { get; set; } = string.Empty;
}

public sealed class AiDeviceContextSnapshotDto
{
    public Guid DeviceId { get; set; }
    public string Hostname { get; set; } = string.Empty;
    public string OperatingSystem { get; set; } = string.Empty;
    public string Status { get; set; } = string.Empty;
    public int? HealthScore { get; set; }
    public double? CpuUsagePercent { get; set; }
    public double? MemoryUsagePercent { get; set; }
    public double? HighestDiskUsagePercent { get; set; }
    public bool PendingReboot { get; set; }
    public int ValidSensorsCount { get; set; }
    public int DisksMonitoredCount { get; set; }
    public int RecentEventsCount { get; set; }
    public int OpenAlertsCount { get; set; }
}

public sealed class AiAnalyzeResultDto
{
    public Guid DeviceId { get; set; }
    public string Hostname { get; set; } = string.Empty;
    public string Summary { get; set; } = string.Empty;
    public bool UsedLlm { get; set; }
    public string Provider { get; set; } = "None";
    public string? Model { get; set; }
    public string? LlmNote { get; set; }
    public AiDeviceContextSnapshotDto Context { get; set; } = new();
    public List<AiBaselineAnomalyDto> Anomalies { get; set; } = new();
    public List<AiSimilarCaseDto> SimilarCases { get; set; } = new();
    public DateTimeOffset GeneratedAtUtc { get; set; } = DateTimeOffset.UtcNow;
}
