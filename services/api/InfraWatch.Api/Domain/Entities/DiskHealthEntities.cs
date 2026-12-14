using System.ComponentModel.DataAnnotations;
using InfraWatch.Contracts.Storage;

namespace InfraWatch.Api.Domain.Entities;

public sealed class DiskHealthRecord : TenantEntityBase
{
    public Guid DeviceId { get; set; }
    public Guid CompanyId { get; set; }
    public int DiskIndex { get; set; }

    [MaxLength(200)]
    public string DevicePath { get; set; } = string.Empty;

    [MaxLength(240)]
    public string Model { get; set; } = string.Empty;

    [MaxLength(160)]
    public string? SerialNumber { get; set; }

    [MaxLength(100)]
    public string? FirmwareVersion { get; set; }

    [MaxLength(64)]
    public string InterfaceType { get; set; } = "Unknown";

    [MaxLength(64)]
    public string MediaType { get; set; } = "Unknown";

    public long? CapacityBytes { get; set; }

    // Saúde Geral e Predição de Falha
    public int HealthScore { get; set; } = 100;
    public DiskHealthRiskLevel RiskLevel { get; set; } = DiskHealthRiskLevel.Unknown;
    public bool PredictFailure { get; set; }
    public double? EstimatedRemainingLifePercent { get; set; }

    [MaxLength(500)]
    public string EstimatedFailureSummary { get; set; } = string.Empty;

    // Nível de Bad Blocks & Integridade de Setores
    public long? ReallocatedSectorCount { get; set; }
    public long? CurrentPendingSectorCount { get; set; }
    public long? OfflineUncorrectableCount { get; set; }
    public long? ReallocatedEventCount { get; set; }
    public long? MediaAndDataIntegrityErrors { get; set; }

    // Nível de Leitura, Gravação e Interface
    public long? ReadErrorRateRaw { get; set; }
    public long? ReadErrorsTotal { get; set; }
    public long? ReadErrorsUncorrected { get; set; }
    public long? WriteErrorsTotal { get; set; }
    public long? WriteErrorsUncorrected { get; set; }
    public long? CrcErrorCount { get; set; }
    public double? ReadLatencyMaxMs { get; set; }
    public double? WriteLatencyMaxMs { get; set; }

    // Desgaste, Temperatura e Uso
    public double? TemperatureC { get; set; }
    public long? PowerOnHours { get; set; }
    public long? PowerCycleCount { get; set; }
    public double? WearPercentage { get; set; }
    public double? AvailableSparePercent { get; set; }
    public double? AvailableSpareThresholdPercent { get; set; }
    public int? NvmeCriticalWarning { get; set; }
    public long? UnsafeShutdowns { get; set; }
    public long? TotalBytesRead { get; set; }
    public long? TotalBytesWritten { get; set; }

    // Nível de Segurança do Disco
    [MaxLength(64)]
    public string BitLockerStatus { get; set; } = "Unknown";

    [MaxLength(120)]
    public string? EncryptionMethod { get; set; }

    public bool SmartSupported { get; set; }

    [MaxLength(500)]
    public string? SmartAccessLimitation { get; set; }

    [MaxLength(120)]
    public string? DataSource { get; set; }

    public string? RawSmartAttributesJson { get; set; }
    public DateTimeOffset CollectedAtUtc { get; set; } = DateTimeOffset.UtcNow;

    public Device? Device { get; set; }

    public long TotalBadBlocks() =>
        Math.Max(0, ReallocatedSectorCount ?? 0) +
        Math.Max(0, CurrentPendingSectorCount ?? 0) +
        Math.Max(0, OfflineUncorrectableCount ?? 0);

    public long TotalReadWriteErrors() =>
        Math.Max(0, ReadErrorsUncorrected ?? 0) +
        Math.Max(0, WriteErrorsUncorrected ?? 0) +
        Math.Max(0, MediaAndDataIntegrityErrors ?? 0) +
        Math.Max(0, CrcErrorCount ?? 0);

    public static bool IsBitLockerProtected(string? status)
    {
        if (string.IsNullOrWhiteSpace(status)) return false;
        var s = status.Trim();
        if (s.Contains("Unprotected", StringComparison.OrdinalIgnoreCase) ||
            s.Contains("Decrypted", StringComparison.OrdinalIgnoreCase) ||
            s.Equals("Off", StringComparison.OrdinalIgnoreCase) ||
            s.Equals("Unknown", StringComparison.OrdinalIgnoreCase) ||
            s.Equals("Suspended", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        return s.Equals("On", StringComparison.OrdinalIgnoreCase) ||
               s.Equals("Protected", StringComparison.OrdinalIgnoreCase) ||
               s.Equals("Encrypted", StringComparison.OrdinalIgnoreCase) ||
               s.Equals("FullyEncrypted", StringComparison.OrdinalIgnoreCase) ||
               s.Contains("Protected", StringComparison.OrdinalIgnoreCase) ||
               s.Contains("Encrypted", StringComparison.OrdinalIgnoreCase);
    }
}
