using System.Text.Json.Serialization;

namespace InfraWatch.Contracts.Storage;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum DiskHealthRiskLevel
{
    Unknown = 0,
    Healthy = 1,
    Attention = 2,
    Warning = 3,
    Critical = 4
}

public sealed record DiskSmartAttributeDto
{
    public byte Id { get; init; }
    public string HexId => $"0x{Id:X2}";
    public string Name { get; init; } = string.Empty;
    public int CurrentValue { get; init; }
    public int WorstValue { get; init; }
    public int Threshold { get; init; }
    public long RawValue { get; init; }
    public bool IsCritical { get; init; }
}

public sealed record DiskHealthSnapshotDto
{
    public int DiskIndex { get; init; }
    public string DevicePath { get; init; } = string.Empty;
    public string Model { get; init; } = string.Empty;
    public string? SerialNumber { get; init; }
    public string? FirmwareVersion { get; init; }
    public string InterfaceType { get; init; } = "Unknown";
    public string MediaType { get; init; } = "Unknown";
    public long? CapacityBytes { get; init; }

    // Saúde Geral e Predição de Falha
    public int HealthScore { get; init; } = 100;
    public DiskHealthRiskLevel RiskLevel { get; init; } = DiskHealthRiskLevel.Unknown;
    public bool PredictFailure { get; init; }
    public double? EstimatedRemainingLifePercent { get; init; }
    public string EstimatedFailureSummary { get; init; } = string.Empty;

    // Nível de Bad Blocks & Integridade de Setores
    public long? ReallocatedSectorCount { get; init; }
    public long? CurrentPendingSectorCount { get; init; }
    public long? OfflineUncorrectableCount { get; init; }
    public long? ReallocatedEventCount { get; init; }
    public long? MediaAndDataIntegrityErrors { get; init; }

    // Nível de Leitura, Gravação e Interface
    public long? ReadErrorRateRaw { get; init; }
    public long? ReadErrorsTotal { get; init; }
    public long? ReadErrorsUncorrected { get; init; }
    public long? WriteErrorsTotal { get; init; }
    public long? WriteErrorsUncorrected { get; init; }
    public long? CrcErrorCount { get; init; }
    public double? ReadLatencyMaxMs { get; init; }
    public double? WriteLatencyMaxMs { get; init; }

    // Desgaste, Temperatura e Uso
    public double? TemperatureC { get; init; }
    public long? PowerOnHours { get; init; }
    public long? PowerCycleCount { get; init; }
    public double? WearPercentage { get; init; }
    public double? AvailableSparePercent { get; init; }
    public double? AvailableSpareThresholdPercent { get; init; }
    public int? NvmeCriticalWarning { get; init; }
    public long? UnsafeShutdowns { get; init; }
    public long? TotalBytesRead { get; init; }
    public long? TotalBytesWritten { get; init; }

    // Nível de Segurança do Disco
    public string BitLockerStatus { get; init; } = "Unknown";
    public string? EncryptionMethod { get; init; }
    public bool SmartSupported { get; init; }
    public string? SmartAccessLimitation { get; init; }
    public string? DataSource { get; init; }

    public List<DiskSmartAttributeDto> RawSmartAttributes { get; init; } = [];
    public DateTimeOffset CollectedAtUtc { get; init; } = DateTimeOffset.UtcNow;
}

public sealed record DiskHealthBatchRequest
{
    public Guid BatchId { get; init; } = Guid.NewGuid();
    public DateTimeOffset CollectedAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public List<DiskHealthSnapshotDto> Disks { get; init; } = [];
}
