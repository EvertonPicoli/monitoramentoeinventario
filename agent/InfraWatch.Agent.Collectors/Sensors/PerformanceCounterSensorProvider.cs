using System.Diagnostics;
using System.Runtime.Versioning;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Agent.Core.Models;
using InfraWatch.Agent.Core.Normalization;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;
using Microsoft.Extensions.Logging;

namespace InfraWatch.Agent.Collectors.Sensors;

[SupportedOSPlatform("windows")]
public sealed class PerformanceCounterSensorProvider : ISensorProvider
{
    private readonly ILogger<PerformanceCounterSensorProvider> _logger;
    private readonly Dictionary<string, CounterSlot> _counters = new(StringComparer.OrdinalIgnoreCase);
    private readonly object _lock = new();
    private bool _initialized;
    private bool _disposed;

    public string ProviderName => "WindowsPerformanceCounters";

    public PerformanceCounterSensorProvider(ILogger<PerformanceCounterSensorProvider> logger)
    {
        _logger = logger;
    }

    public async Task<SensorCollectionResult> CollectAsync(CancellationToken cancellationToken = default)
    {
        var collectedAt = DateTimeOffset.UtcNow;
        var descriptors = new List<SensorDescriptorDto>();
        var readings = new List<SensorReadingDto>();
        var warnings = new List<string>();
        var isPartial = false;

        var needsWarmup = false;
        lock (_lock)
        {
            if (_disposed)
            {
                return new SensorCollectionResult
                {
                    ProviderName = ProviderName,
                    CollectedAtUtc = collectedAt,
                    Warnings = new[] { "Provider já descartado." },
                    IsPartial = true
                };
            }

            if (!_initialized)
            {
                InitializeCounters(warnings, ref isPartial);
                _initialized = true;
                needsWarmup = true;
            }
        }

        if (needsWarmup)
        {
            // Contadores de taxa/porcentagem exigem duas amostras separadas para leitura válida
            await Task.Delay(250, cancellationToken);
        }

        lock (_lock)
        {
            foreach (var slot in _counters.Values)
            {
                cancellationToken.ThrowIfCancellationRequested();
                descriptors.Add(slot.Descriptor);

                if (slot.Counter is null)
                {
                    readings.Add(SensorNormalization.CreateUnavailableReading(
                        slot.Descriptor.SensorKey,
                        slot.UnavailableReason,
                        slot.ErrorMessage,
                        collectedAt));
                    continue;
                }

                try
                {
                    var raw = slot.Counter.NextValue();
                    double? value = float.IsNaN(raw) || float.IsInfinity(raw) ? null : raw;
                    if (value.HasValue && slot.Transform is not null)
                    {
                        value = slot.Transform(value.Value);
                    }

                    readings.Add(SensorNormalization.CreateReading(slot.Descriptor.SensorKey, value, collectedAt));
                }
                catch (UnauthorizedAccessException ex)
                {
                    isPartial = true;
                    warnings.Add($"Sem permissão ao ler contador '{slot.Descriptor.Name}': {ex.Message}");
                    readings.Add(SensorNormalization.CreateUnavailableReading(
                        slot.Descriptor.SensorKey,
                        SensorAvailabilityState.InsufficientPermission,
                        ex.Message,
                        collectedAt));
                }
                catch (Exception ex)
                {
                    isPartial = true;
                    warnings.Add($"Erro ao ler contador '{slot.Descriptor.Name}': {ex.Message}");
                    readings.Add(SensorNormalization.CreateUnavailableReading(
                        slot.Descriptor.SensorKey,
                        SensorAvailabilityState.ReadError,
                        ex.Message,
                        collectedAt));
                }
            }
        }

        return new SensorCollectionResult
        {
            ProviderName = ProviderName,
            CollectedAtUtc = collectedAt,
            Descriptors = descriptors,
            Readings = readings,
            Warnings = warnings,
            IsPartial = isPartial
        };
    }

    private void InitializeCounters(List<string> warnings, ref bool isPartial)
    {
        // CPU
        RegisterCounter("Processor", "% Processor Time", "_Total", "CPU Total Usage", "/os/cpu", SensorCategory.Cpu, SensorType.Load, "%", warnings, ref isPartial);
        RegisterCounter("System", "Processor Queue Length", null, "CPU Processor Queue Length", "/os/cpu", SensorCategory.Cpu, SensorType.Count, "threads", warnings, ref isPartial);

        // Memória
        RegisterCounter("Memory", "Available MBytes", null, "Memory Available", "/os/memory", SensorCategory.Memory, SensorType.DataSize, "MB", warnings, ref isPartial);
        RegisterCounter("Memory", "% Committed Bytes In Use", null, "Memory Committed Percent", "/os/memory", SensorCategory.Memory, SensorType.Percentage, "%", warnings, ref isPartial);
        RegisterCounter("Memory", "Pages/sec", null, "Memory Paging Rate", "/os/memory", SensorCategory.Memory, SensorType.Throughput, "pages/s", warnings, ref isPartial);

        // Disco físico (_Total)
        RegisterCounter("PhysicalDisk", "Disk Read Bytes/sec", "_Total", "Disk Read Throughput", "/os/disk/_total", SensorCategory.Storage, SensorType.Throughput, "B/s", warnings, ref isPartial);
        RegisterCounter("PhysicalDisk", "Disk Write Bytes/sec", "_Total", "Disk Write Throughput", "/os/disk/_total", SensorCategory.Storage, SensorType.Throughput, "B/s", warnings, ref isPartial);
        RegisterCounter("PhysicalDisk", "Disk Transfers/sec", "_Total", "Disk Total IOPS", "/os/disk/_total", SensorCategory.Storage, SensorType.Count, "IOPS", warnings, ref isPartial);
        RegisterCounter("PhysicalDisk", "Avg. Disk sec/Transfer", "_Total", "Disk Average Latency", "/os/disk/_total", SensorCategory.Storage, SensorType.Latency, "ms", warnings, ref isPartial, v => v * 1000.0);
        RegisterCounter("PhysicalDisk", "Current Disk Queue Length", "_Total", "Disk Queue Length", "/os/disk/_total", SensorCategory.Storage, SensorType.Count, "ops", warnings, ref isPartial);

        // Rede (por interface ativa)
        try
        {
            if (PerformanceCounterCategory.Exists("Network Interface"))
            {
                var category = new PerformanceCounterCategory("Network Interface");
                foreach (var instance in category.GetInstanceNames().Take(8))
                {
                    var path = $"/os/network/{instance}";
                    RegisterCounter("Network Interface", "Bytes Received/sec", instance, $"Network Rx ({instance})", path, SensorCategory.Network, SensorType.Throughput, "B/s", warnings, ref isPartial);
                    RegisterCounter("Network Interface", "Bytes Sent/sec", instance, $"Network Tx ({instance})", path, SensorCategory.Network, SensorType.Throughput, "B/s", warnings, ref isPartial);
                    RegisterCounter("Network Interface", "Packets Received Discarded", instance, $"Network Rx Discarded ({instance})", path, SensorCategory.Network, SensorType.ErrorCount, "packets", warnings, ref isPartial);
                    RegisterCounter("Network Interface", "Packets Received Errors", instance, $"Network Rx Errors ({instance})", path, SensorCategory.Network, SensorType.ErrorCount, "packets", warnings, ref isPartial);
                    RegisterCounter("Network Interface", "Packets Outbound Errors", instance, $"Network Tx Errors ({instance})", path, SensorCategory.Network, SensorType.ErrorCount, "packets", warnings, ref isPartial);
                }
            }
        }
        catch (Exception ex)
        {
            isPartial = true;
            warnings.Add($"Não foi possível enumerar interfaces de rede via Performance Counters: {ex.Message}");
            _logger.LogWarning(ex, "Erro ao enumerar Performance Counters de rede.");
        }
    }

    private void RegisterCounter(
        string categoryName,
        string counterName,
        string? instanceName,
        string displayName,
        string hardwarePath,
        SensorCategory category,
        SensorType sensorType,
        string unit,
        List<string> warnings,
        ref bool isPartial,
        Func<double, double>? transform = null)
    {
        var key = SensorNormalization.BuildSensorKey(
            ProviderName,
            hardwarePath,
            sensorType.ToString(),
            $"{categoryName}_{counterName}_{instanceName ?? "single"}");

        var descriptor = new SensorDescriptorDto
        {
            SensorKey = key,
            Name = displayName,
            HardwarePath = hardwarePath,
            Category = category,
            SensorType = sensorType,
            Unit = unit,
            SourceProvider = ProviderName,
            Metadata = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                ["perfCategory"] = categoryName,
                ["perfCounter"] = counterName,
                ["perfInstance"] = instanceName ?? string.Empty
            }
        };

        try
        {
            var counter = string.IsNullOrEmpty(instanceName)
                ? new PerformanceCounter(categoryName, counterName, readOnly: true)
                : new PerformanceCounter(categoryName, counterName, instanceName, readOnly: true);

            // Primeira leitura para inicializar a base do contador
            _ = counter.NextValue();

            _counters[key] = new CounterSlot(descriptor, counter, transform, SensorAvailabilityState.Available, null);
        }
        catch (UnauthorizedAccessException ex)
        {
            isPartial = true;
            warnings.Add($"Sem permissão para contador '{categoryName}\\{counterName}': {ex.Message}");
            _counters[key] = new CounterSlot(descriptor, null, transform, SensorAvailabilityState.InsufficientPermission, ex.Message);
        }
        catch (Exception ex)
        {
            isPartial = true;
            warnings.Add($"Contador '{categoryName}\\{counterName}' indisponível: {ex.Message}");
            _counters[key] = new CounterSlot(descriptor, null, transform, SensorAvailabilityState.Unavailable, ex.Message);
        }
    }

    public void Dispose()
    {
        lock (_lock)
        {
            if (_disposed)
            {
                return;
            }

            _disposed = true;
            foreach (var slot in _counters.Values)
            {
                slot.Counter?.Dispose();
            }
            _counters.Clear();
        }
    }

    private sealed record CounterSlot(
        SensorDescriptorDto Descriptor,
        PerformanceCounter? Counter,
        Func<double, double>? Transform,
        SensorAvailabilityState UnavailableReason,
        string? ErrorMessage);
}
