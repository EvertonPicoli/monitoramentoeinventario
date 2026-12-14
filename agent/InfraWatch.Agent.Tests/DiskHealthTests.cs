using InfraWatch.Agent.Collectors.Storage;
using InfraWatch.Contracts.Storage;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;
using Xunit.Abstractions;

namespace InfraWatch.Agent.Tests;

public sealed class DiskHealthTests
{
    private readonly ITestOutputHelper _output;

    public DiskHealthTests(ITestOutputHelper output)
    {
        _output = output;
    }

    [Fact]
    public void DiskHealthEvaluator_HealthyDisk_ShouldReturn100AndHealthy()
    {
        var input = new DiskHealthSnapshotDto
        {
            DiskIndex = 0,
            Model = "Samsung SSD 980 PRO 1TB",
            InterfaceType = "NVMe",
            MediaType = "SSD",
            SmartSupported = true,
            TemperatureC = 38,
            WearPercentage = 5,
            AvailableSparePercent = 100,
            AvailableSpareThresholdPercent = 10,
            ReallocatedSectorCount = 0,
            CurrentPendingSectorCount = 0,
            OfflineUncorrectableCount = 0,
            ReadErrorsUncorrected = 0,
            WriteErrorsUncorrected = 0,
            MediaAndDataIntegrityErrors = 0
        };

        var result = DiskHealthEvaluator.Evaluate(input);

        Assert.Equal(100, result.HealthScore);
        Assert.Equal(DiskHealthRiskLevel.Healthy, result.RiskLevel);
        Assert.Equal(95.0, result.EstimatedRemainingLifePercent);
        Assert.Contains("saudável", result.EstimatedFailureSummary, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void DiskHealthEvaluator_PendingAndReallocatedBadBlocks_ShouldPenalizeToWarningOrCritical()
    {
        // 1..4 bad blocks pendentes + 15 realocados -> Warning
        var warningDisk = new DiskHealthSnapshotDto
        {
            DiskIndex = 1,
            Model = "Seagate BarraCuda 2TB",
            InterfaceType = "SATA",
            MediaType = "HDD",
            SmartSupported = true,
            CurrentPendingSectorCount = 2,
            ReallocatedSectorCount = 15
        };

        var warningResult = DiskHealthEvaluator.Evaluate(warningDisk);
        Assert.Equal(DiskHealthRiskLevel.Warning, warningResult.RiskLevel);
        Assert.True(warningResult.HealthScore < 50);
        Assert.Contains("2 setor(es) pendente(s)", warningResult.EstimatedFailureSummary);
        Assert.Contains("15 setores realocados", warningResult.EstimatedFailureSummary);

        // >= 5 bad blocks pendentes/incorrigíveis -> Critical
        var criticalDisk = new DiskHealthSnapshotDto
        {
            DiskIndex = 2,
            Model = "WD Blue 1TB",
            InterfaceType = "SATA",
            MediaType = "HDD",
            SmartSupported = true,
            CurrentPendingSectorCount = 4,
            OfflineUncorrectableCount = 3,
            ReallocatedSectorCount = 60
        };

        var criticalResult = DiskHealthEvaluator.Evaluate(criticalDisk);
        Assert.Equal(DiskHealthRiskLevel.Critical, criticalResult.RiskLevel);
        Assert.True(criticalResult.HealthScore <= 10);
        Assert.Contains("CRÍTICO", criticalResult.EstimatedFailureSummary);
    }

    [Fact]
    public void DiskHealthEvaluator_UncorrectedReadWriteErrors_ShouldPenalizeAndAlert()
    {
        var disk = new DiskHealthSnapshotDto
        {
            DiskIndex = 0,
            Model = "Crucial MX500",
            InterfaceType = "SATA",
            MediaType = "SSD",
            SmartSupported = true,
            ReadErrorsUncorrected = 3,
            WriteErrorsUncorrected = 2,
            CrcErrorCount = 18
        };

        var result = DiskHealthEvaluator.Evaluate(disk);

        Assert.Equal(DiskHealthRiskLevel.Warning, result.RiskLevel);
        Assert.True(result.HealthScore <= 65);
        Assert.Contains("Erros de leitura/gravação não corrigidos", result.EstimatedFailureSummary);
        Assert.Contains("Leitura: 3, Gravação: 2", result.EstimatedFailureSummary);
        Assert.Contains("cabo SATA", result.EstimatedFailureSummary, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void DiskHealthEvaluator_NvmeWear92AndCriticalWarning_ShouldBeCriticalWithScoreAtMost15()
    {
        var nvme = new DiskHealthSnapshotDto
        {
            DiskIndex = 0,
            Model = "Kingston NV2 500GB",
            InterfaceType = "NVMe",
            MediaType = "SSD",
            SmartSupported = true,
            WearPercentage = 92,
            NvmeCriticalWarning = 0x04, // Reliability degraded bit
            AvailableSparePercent = 8,
            AvailableSpareThresholdPercent = 10,
            TemperatureC = 78
        };

        var result = DiskHealthEvaluator.Evaluate(nvme);

        Assert.Equal(DiskHealthRiskLevel.Critical, result.RiskLevel);
        Assert.True(result.HealthScore <= 15);
        Assert.Equal(8.0, result.EstimatedRemainingLifePercent);
        Assert.Contains("CRÍTICO: Falha iminente sinalizada pelo SMART/NVMe", result.EstimatedFailureSummary);
        Assert.Contains("92%", result.EstimatedFailureSummary);
        Assert.Contains("Espaço reserva NVMe esgotado", result.EstimatedFailureSummary);
    }

    [Fact]
    public void ParseSmartAttributes_12ByteBlocks_ShouldExtractBadBlocksAndThresholds()
    {
        var vendorData = new byte[362];
        var thresholdData = new byte[362];

        // Slot 0 (offset 2): 0x05 Reallocated Sectors Count, current=95, worst=95, raw=12
        WriteSmartAttr(vendorData, slot: 0, id: 0x05, current: 95, worst: 95, rawValue: 12);
        WriteThreshold(thresholdData, slot: 0, id: 0x05, threshold: 10);

        // Slot 1 (offset 14): 0xC5 Current Pending Sector Count, current=100, worst=100, raw=3
        WriteSmartAttr(vendorData, slot: 1, id: 0xC5, current: 100, worst: 100, rawValue: 3);
        WriteThreshold(thresholdData, slot: 1, id: 0xC5, threshold: 0);

        // Slot 2 (offset 26): 0xC6 Offline Uncorrectable, current=100, worst=100, raw=1
        WriteSmartAttr(vendorData, slot: 2, id: 0xC6, current: 100, worst: 100, rawValue: 1);

        // Slot 3 (offset 38): 0xC2 Temperature Celsius, current=60, worst=50, raw=0x002E001A0028 (low byte = 40°C)
        WriteSmartAttr(vendorData, slot: 3, id: 0xC2, current: 60, worst: 50, rawValue: 0x002E001A0028L);

        // Slot 4 (offset 50): 0xE7 SSD Life Left, current=82, worst=82, raw=0
        WriteSmartAttr(vendorData, slot: 4, id: 0xE7, current: 82, worst: 82, rawValue: 0);
        WriteThreshold(thresholdData, slot: 4, id: 0xE7, threshold: 10);

        var attrs = WindowsDiskHealthCollector.ParseSmartAttributes(vendorData, thresholdData);

        Assert.Equal(5, attrs.Count);

        var reallocated = attrs.Single(a => a.Id == 0x05);
        Assert.Equal("0x05", reallocated.HexId);
        Assert.Equal(12, reallocated.RawValue);
        Assert.Equal(10, reallocated.Threshold);
        Assert.True(reallocated.IsCritical);

        var pending = attrs.Single(a => a.Id == 0xC5);
        Assert.Equal(3, pending.RawValue);
        Assert.True(pending.IsCritical);

        var uncorr = attrs.Single(a => a.Id == 0xC6);
        Assert.Equal(1, uncorr.RawValue);
        Assert.True(uncorr.IsCritical);

        var temp = attrs.Single(a => a.Id == 0xC2);
        Assert.Equal(40, temp.RawValue & 0xFF);
        Assert.False(temp.IsCritical);

        var wear = attrs.Single(a => a.Id == 0xE7);
        Assert.Equal(82, wear.CurrentValue);
        Assert.Equal(10, wear.Threshold);
        Assert.False(wear.IsCritical);
    }

    [Fact]
    public void ParseNvmeHealthLog_512Bytes_ShouldDecodeMetricsAccurately()
    {
        var log = new byte[512];
        log[0] = 0x01; // CriticalWarning: spare below threshold
        BitConverter.TryWriteBytes(log.AsSpan(1, 2), (ushort)318); // 318 K = 44.85 °C -> 44.9 °C
        log[3] = 95; // AvailableSpare = 95%
        log[4] = 10; // AvailableSpareThreshold = 10%
        log[5] = 14; // PercentageUsed = 14%
        BitConverter.TryWriteBytes(log.AsSpan(32, 8), 1000UL); // DataUnitsRead = 1000 * 512000
        BitConverter.TryWriteBytes(log.AsSpan(48, 8), 2000UL); // DataUnitsWritten = 2000 * 512000
        BitConverter.TryWriteBytes(log.AsSpan(112, 8), 150UL); // PowerCycles
        BitConverter.TryWriteBytes(log.AsSpan(128, 8), 4321UL); // PowerOnHours
        BitConverter.TryWriteBytes(log.AsSpan(144, 8), 12UL); // UnsafeShutdowns
        BitConverter.TryWriteBytes(log.AsSpan(160, 8), 2UL); // MediaAndDataIntegrityErrors

        var parsed = WindowsDiskHealthCollector.ParseNvmeHealthLog(log);

        Assert.NotNull(parsed);
        Assert.Equal(0x01, parsed!.CriticalWarning);
        Assert.Equal(44.9, parsed.TemperatureC);
        Assert.Equal(95.0, parsed.AvailableSparePercent);
        Assert.Equal(10.0, parsed.AvailableSpareThresholdPercent);
        Assert.Equal(14.0, parsed.PercentageUsed);
        Assert.Equal(512_000_000L, parsed.TotalBytesRead);
        Assert.Equal(1_024_000_000L, parsed.TotalBytesWritten);
        Assert.Equal(150L, parsed.PowerCycles);
        Assert.Equal(4321L, parsed.PowerOnHours);
        Assert.Equal(12L, parsed.UnsafeShutdowns);
        Assert.Equal(2L, parsed.MediaAndDataIntegrityErrors);
    }

    [Fact]
    public async Task WindowsDiskHealthCollector_RealMachine_ShouldCollectAtLeastOnePhysicalDisk()
    {
        var collector = new WindowsDiskHealthCollector(NullLogger<WindowsDiskHealthCollector>.Instance);

        var disks = await collector.CollectDiskHealthAsync();

        Assert.NotNull(disks);
        Assert.NotEmpty(disks);

        foreach (var d in disks)
        {
            Assert.False(string.IsNullOrWhiteSpace(d.Model));
            Assert.InRange(d.HealthScore, 0, 100);
            Assert.False(string.IsNullOrWhiteSpace(d.EstimatedFailureSummary));
            _output.WriteLine(
                $"Disk {d.DiskIndex}: {d.Model} | {d.InterfaceType}/{d.MediaType} | " +
                $"Size={(d.CapacityBytes.HasValue ? $"{d.CapacityBytes.Value / (1024.0 * 1024 * 1024):F1} GB" : "N/A")} | " +
                $"Score={d.HealthScore} ({d.RiskLevel}) | Temp={(d.TemperatureC.HasValue ? $"{d.TemperatureC:F1}C" : "N/A")} | " +
                $"Wear={(d.WearPercentage.HasValue ? $"{d.WearPercentage:F0}%" : "N/A")} | " +
                $"POH={d.PowerOnHours?.ToString() ?? "N/A"} | " +
                $"BitLocker={d.BitLockerStatus} ({d.EncryptionMethod ?? "None"}) | " +
                $"Source={d.DataSource} | Limit={d.SmartAccessLimitation ?? "None"}");
        }
    }

    private static void WriteSmartAttr(byte[] buffer, int slot, byte id, byte current, byte worst, long rawValue)
    {
        var offset = 2 + (slot * 12);
        buffer[offset] = id;
        buffer[offset + 3] = current;
        buffer[offset + 4] = worst;
        for (var b = 0; b < 6; b++)
        {
            buffer[offset + 5 + b] = (byte)((rawValue >> (8 * b)) & 0xFF);
        }
    }

    private static void WriteThreshold(byte[] buffer, int slot, byte id, byte threshold)
    {
        var offset = 2 + (slot * 12);
        buffer[offset] = id;
        buffer[offset + 1] = threshold;
    }
}
