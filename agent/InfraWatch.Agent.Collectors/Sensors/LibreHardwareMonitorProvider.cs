using System.Collections.Concurrent;
using System.Globalization;
using System.Runtime.Versioning;
using System.Security.Principal;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Agent.Core.Models;
using InfraWatch.Agent.Core.Normalization;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;
using LibreHardwareMonitor.Hardware;
using Microsoft.Extensions.Logging;
using ContractSensorType = InfraWatch.Contracts.Enums.SensorType;
using LhmSensorType = LibreHardwareMonitor.Hardware.SensorType;

namespace InfraWatch.Agent.Collectors.Sensors;

[SupportedOSPlatform("windows")]
public sealed class LibreHardwareMonitorProvider : ISensorProvider
{
    private readonly ILogger<LibreHardwareMonitorProvider> _logger;
    private readonly object _syncLock = new();
    private readonly ConcurrentDictionary<string, SensorRunningStats> _stats = new(StringComparer.OrdinalIgnoreCase);
    private Computer? _computer;
    private bool _initialized;
    private bool _disposed;
    private string? _initFailureReason;

    public string ProviderName => "LibreHardwareMonitor";

    public LibreHardwareMonitorProvider(ILogger<LibreHardwareMonitorProvider> logger)
    {
        _logger = logger;
    }

    public Task<SensorCollectionResult> CollectAsync(CancellationToken cancellationToken = default)
    {
        var collectedAt = DateTimeOffset.UtcNow;
        var descriptors = new List<SensorDescriptorDto>();
        var readings = new List<SensorReadingDto>();
        var warnings = new List<string>();
        var isPartial = false;

        var isElevated = IsProcessElevated();
        if (!isElevated)
        {
            warnings.Add("Agente executando sem privilégios elevados; sensores de baixo nível (SuperIO/MSR/SMART/GPU) podem ficar indisponíveis.");
        }

        lock (_syncLock)
        {
            if (_disposed)
            {
                return Task.FromResult(new SensorCollectionResult
                {
                    ProviderName = ProviderName,
                    CollectedAtUtc = collectedAt,
                    Warnings = new[] { "Provider já descartado." },
                    IsPartial = true
                });
            }

            EnsureInitialized(warnings, ref isPartial);

            if (_computer is null)
            {
                var fallbackKey = SensorNormalization.BuildSensorKey(ProviderName, "system", "status", "provider_availability");
                descriptors.Add(new SensorDescriptorDto
                {
                    SensorKey = fallbackKey,
                    Name = "LibreHardwareMonitor Availability",
                    HardwarePath = "/system",
                    Category = SensorCategory.OperatingSystem,
                    SensorType = ContractSensorType.Status,
                    SourceProvider = ProviderName
                });
                readings.Add(SensorNormalization.CreateUnavailableReading(
                    fallbackKey,
                    isElevated ? SensorAvailabilityState.ReadError : SensorAvailabilityState.InsufficientPermission,
                    _initFailureReason ?? "Falha ao inicializar LibreHardwareMonitor.",
                    collectedAt));

                return Task.FromResult(new SensorCollectionResult
                {
                    ProviderName = ProviderName,
                    CollectedAtUtc = collectedAt,
                    Descriptors = descriptors,
                    Readings = readings,
                    Warnings = warnings,
                    IsPartial = true
                });
            }

            foreach (var hardware in _computer.Hardware)
            {
                cancellationToken.ThrowIfCancellationRequested();
                CollectHardwareRecursive(hardware, null, collectedAt, isElevated, descriptors, readings, warnings, ref isPartial);
            }
        }

        return Task.FromResult(new SensorCollectionResult
        {
            ProviderName = ProviderName,
            CollectedAtUtc = collectedAt,
            Descriptors = descriptors,
            Readings = readings,
            Warnings = warnings,
            IsPartial = isPartial
        });
    }

    private void EnsureInitialized(List<string> warnings, ref bool isPartial)
    {
        if (_initialized)
        {
            return;
        }

        _initialized = true;
        try
        {
            var computer = new Computer
            {
                IsCpuEnabled = true,
                IsGpuEnabled = true,
                IsMemoryEnabled = true,
                IsMotherboardEnabled = true,
                IsControllerEnabled = true,
                IsNetworkEnabled = true,
                IsStorageEnabled = true,
                IsBatteryEnabled = true,
                IsPsuEnabled = true
            };

            computer.Open();
            _computer = computer;
        }
        catch (UnauthorizedAccessException ex)
        {
            _initFailureReason = $"Permissão insuficiente ao abrir drivers de hardware: {ex.Message}";
            warnings.Add(_initFailureReason);
            isPartial = true;
            _logger.LogWarning(ex, "Permissão insuficiente ao inicializar LibreHardwareMonitor.");
        }
        catch (Exception ex)
        {
            _initFailureReason = $"Erro ao inicializar LibreHardwareMonitor: {ex.Message}";
            warnings.Add(_initFailureReason);
            isPartial = true;
            _logger.LogWarning(ex, "Erro ao inicializar LibreHardwareMonitor.");
        }
    }

    private void CollectHardwareRecursive(
        IHardware hardware,
        string? parentPath,
        DateTimeOffset collectedAt,
        bool isElevated,
        List<SensorDescriptorDto> descriptors,
        List<SensorReadingDto> readings,
        List<string> warnings,
        ref bool isPartial)
    {
        var hardwarePath = string.IsNullOrWhiteSpace(parentPath)
            ? hardware.Identifier.ToString()
            : $"{parentPath}/{hardware.Name}";

        try
        {
            hardware.Update();
        }
        catch (UnauthorizedAccessException ex)
        {
            isPartial = true;
            warnings.Add($"Sem permissão para atualizar hardware '{hardware.Name}': {ex.Message}");
            return;
        }
        catch (Exception ex)
        {
            isPartial = true;
            warnings.Add($"Falha ao atualizar hardware '{hardware.Name}': {ex.Message}");
            return;
        }

        foreach (var sensor in hardware.Sensors)
        {
            var category = MapCategory(hardware.HardwareType, sensor.SensorType);
            var contractType = MapSensorType(sensor.SensorType);
            var unit = MapUnit(sensor.SensorType);
            var sensorKey = SensorNormalization.BuildSensorKey(
                ProviderName,
                hardware.Identifier.ToString(),
                sensor.SensorType.ToString(),
                $"{sensor.Name}_{sensor.Index}");

            double? numericValue = sensor.Value.HasValue && !float.IsNaN(sensor.Value.Value) && !float.IsInfinity(sensor.Value.Value)
                ? sensor.Value.Value
                : null;

            var stats = _stats.GetOrAdd(sensorKey, _ => new SensorRunningStats());
            if (numericValue.HasValue)
            {
                stats.Record(numericValue.Value);
            }

            var metadata = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                ["hardwareName"] = hardware.Name,
                ["hardwareType"] = hardware.HardwareType.ToString(),
                ["lhmSensorType"] = sensor.SensorType.ToString(),
                ["lhmIdentifier"] = sensor.Identifier.ToString()
            };

            if (stats.SampleCount > 0)
            {
                metadata["sessionMin"] = stats.Min.ToString("F2", CultureInfo.InvariantCulture);
                metadata["sessionMax"] = stats.Max.ToString("F2", CultureInfo.InvariantCulture);
                metadata["sessionAvg"] = stats.Average.ToString("F2", CultureInfo.InvariantCulture);
                metadata["sampleCount"] = stats.SampleCount.ToString(CultureInfo.InvariantCulture);
            }

            if (sensor.Min.HasValue && !float.IsNaN(sensor.Min.Value))
            {
                metadata["driverMin"] = sensor.Min.Value.ToString("F2", CultureInfo.InvariantCulture);
            }

            if (sensor.Max.HasValue && !float.IsNaN(sensor.Max.Value))
            {
                metadata["driverMax"] = sensor.Max.Value.ToString("F2", CultureInfo.InvariantCulture);
            }

            descriptors.Add(new SensorDescriptorDto
            {
                SensorKey = sensorKey,
                Name = $"{hardware.Name} - {sensor.Name}",
                HardwarePath = hardwarePath,
                Category = category,
                SensorType = contractType,
                Unit = unit,
                SourceProvider = ProviderName,
                Metadata = metadata
            });

            if (numericValue.HasValue)
            {
                readings.Add(SensorNormalization.CreateReading(sensorKey, numericValue.Value, collectedAt));
            }
            else
            {
                var missingState = isElevated
                    ? SensorAvailabilityState.Unavailable
                    : SensorAvailabilityState.InsufficientPermission;

                readings.Add(SensorNormalization.CreateUnavailableReading(
                    sensorKey,
                    missingState,
                    isElevated
                        ? "Sensor exposto pelo hardware sem leitura válida no momento."
                        : "Sensor indisponível sem privilégios de administrador.",
                    collectedAt));
            }
        }

        foreach (var subHardware in hardware.SubHardware)
        {
            CollectHardwareRecursive(subHardware, hardwarePath, collectedAt, isElevated, descriptors, readings, warnings, ref isPartial);
        }
    }

    private static SensorCategory MapCategory(HardwareType hardwareType, LhmSensorType sensorType)
    {
        if (sensorType == LhmSensorType.Fan)
        {
            return SensorCategory.Cooling;
        }

        return hardwareType switch
        {
            HardwareType.Cpu => SensorCategory.Cpu,
            HardwareType.Memory => SensorCategory.Memory,
            HardwareType.Storage => SensorCategory.Storage,
            HardwareType.GpuNvidia or HardwareType.GpuAmd or HardwareType.GpuIntel => SensorCategory.Gpu,
            HardwareType.Network => SensorCategory.Network,
            HardwareType.Motherboard or HardwareType.SuperIO => SensorCategory.Motherboard,
            HardwareType.Psu => SensorCategory.Power,
            HardwareType.Battery => SensorCategory.Battery,
            HardwareType.Cooler or HardwareType.EmbeddedController => SensorCategory.Cooling,
            _ => SensorCategory.Custom
        };
    }

    private static ContractSensorType MapSensorType(LhmSensorType sensorType) => sensorType switch
    {
        LhmSensorType.Temperature => ContractSensorType.Temperature,
        LhmSensorType.Load => ContractSensorType.Load,
        LhmSensorType.Voltage => ContractSensorType.Voltage,
        LhmSensorType.Current => ContractSensorType.Current,
        LhmSensorType.Power => ContractSensorType.Power,
        LhmSensorType.Clock or LhmSensorType.Frequency => ContractSensorType.Frequency,
        LhmSensorType.Fan => ContractSensorType.FanSpeed,
        LhmSensorType.Data or LhmSensorType.SmallData => ContractSensorType.DataSize,
        LhmSensorType.Throughput => ContractSensorType.Throughput,
        LhmSensorType.Level or LhmSensorType.Control => ContractSensorType.Percentage,
        LhmSensorType.TimeSpan => ContractSensorType.Duration,
        LhmSensorType.Energy => ContractSensorType.Power,
        _ => ContractSensorType.Other
    };

    private static string? MapUnit(LhmSensorType sensorType) => sensorType switch
    {
        LhmSensorType.Temperature => "°C",
        LhmSensorType.Load or LhmSensorType.Level or LhmSensorType.Control => "%",
        LhmSensorType.Voltage => "V",
        LhmSensorType.Current => "A",
        LhmSensorType.Power => "W",
        LhmSensorType.Clock => "MHz",
        LhmSensorType.Frequency => "Hz",
        LhmSensorType.Fan => "RPM",
        LhmSensorType.Data => "GB",
        LhmSensorType.SmallData => "MB",
        LhmSensorType.Throughput => "B/s",
        LhmSensorType.TimeSpan => "s",
        LhmSensorType.Energy => "mWh",
        _ => null
    };

    private static bool IsProcessElevated()
    {
        try
        {
            using var identity = WindowsIdentity.GetCurrent();
            var principal = new WindowsPrincipal(identity);
            return principal.IsInRole(WindowsBuiltInRole.Administrator);
        }
        catch
        {
            return false;
        }
    }

    public void Dispose()
    {
        lock (_syncLock)
        {
            if (_disposed)
            {
                return;
            }

            _disposed = true;
            try
            {
                _computer?.Close();
            }
            catch
            {
                // Ignora erros de fechamento no dispose
            }
            _computer = null;
        }
    }

    private sealed class SensorRunningStats
    {
        private readonly object _lock = new();
        public double Min { get; private set; } = double.MaxValue;
        public double Max { get; private set; } = double.MinValue;
        private double _sum;
        public long SampleCount { get; private set; }
        public double Average => SampleCount == 0 ? 0 : _sum / SampleCount;

        public void Record(double value)
        {
            lock (_lock)
            {
                if (value < Min) Min = value;
                if (value > Max) Max = value;
                _sum += value;
                SampleCount++;
            }
        }
    }
}
