using System.ComponentModel.DataAnnotations;
using InfraWatch.Contracts.Enums;

namespace InfraWatch.Api.Domain.Entities;

public sealed class Sensor : TenantEntityBase
{
    public Guid DeviceId { get; set; }

    [MaxLength(260)]
    public string SensorKey { get; set; } = string.Empty;

    [MaxLength(200)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(320)]
    public string? HardwarePath { get; set; }

    public SensorCategory Category { get; set; }
    public SensorType SensorType { get; set; }

    [MaxLength(32)]
    public string? Unit { get; set; }

    [MaxLength(120)]
    public string? SourceProvider { get; set; }

    public double? MinExpectedValue { get; set; }
    public double? MaxExpectedValue { get; set; }
    public double? WarningThreshold { get; set; }
    public double? CriticalThreshold { get; set; }
    public bool IsFavorite { get; set; }
    public bool IsEnabled { get; set; } = true;

    public double? LastNumericValue { get; set; }

    [MaxLength(256)]
    public string? LastTextValue { get; set; }

    public SensorAvailabilityState LastAvailabilityState { get; set; } = SensorAvailabilityState.Available;
    public SensorQuality LastQuality { get; set; } = SensorQuality.Good;
    public DateTimeOffset? LastCollectedAtUtc { get; set; }
    public string? MetadataJson { get; set; }

    public Device? Device { get; set; }
}

public sealed class SensorReading : TenantEntityBase
{
    public Guid DeviceId { get; set; }
    public Guid SensorId { get; set; }
    public DateTimeOffset CollectedAtUtc { get; set; }
    public double? NumericValue { get; set; }

    [MaxLength(256)]
    public string? TextValue { get; set; }

    public SensorAvailabilityState AvailabilityState { get; set; } = SensorAvailabilityState.Available;
    public SensorQuality Quality { get; set; } = SensorQuality.Good;

    [MaxLength(300)]
    public string? StatusMessage { get; set; }

    public Sensor? Sensor { get; set; }
}

public sealed class SensorAggregate : TenantEntityBase
{
    public Guid DeviceId { get; set; }
    public Guid SensorId { get; set; }

    [MaxLength(16)]
    public string Granularity { get; set; } = "5m"; // 5m | 1h

    public DateTimeOffset BucketStartUtc { get; set; }
    public double MinValue { get; set; }
    public double MaxValue { get; set; }
    public double AvgValue { get; set; }
    public int SampleCount { get; set; }

    public Sensor? Sensor { get; set; }
}

public sealed class DeviceHeartbeat : TenantEntityBase
{
    public Guid DeviceId { get; set; }
    public DateTimeOffset ReceivedAtUtc { get; set; } = DateTimeOffset.UtcNow;

    [MaxLength(40)]
    public string AgentVersion { get; set; } = string.Empty;

    public long UptimeSeconds { get; set; }
    public bool PendingReboot { get; set; }
    public int OfflineQueueDepth { get; set; }
    public double? CpuUsagePercent { get; set; }
    public double? MemoryUsagePercent { get; set; }
    public double? HighestDiskUsagePercent { get; set; }

    public Device? Device { get; set; }
}
