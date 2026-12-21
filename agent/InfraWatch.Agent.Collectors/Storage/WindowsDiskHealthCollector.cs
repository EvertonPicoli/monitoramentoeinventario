using System.Globalization;
using System.Management;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Agent.Core.Normalization;
using InfraWatch.Contracts.Storage;
using Microsoft.Extensions.Logging;
using Microsoft.Win32.SafeHandles;

namespace InfraWatch.Agent.Collectors.Storage;

/// <summary>
/// Coletor profundo de saúde de discos físicos (HDD / SSD SATA / NVMe) combinando 4 fontes nativas do Windows:
/// 1. ROOT\Microsoft\Windows\Storage (MSFT_PhysicalDisk + MSFT_StorageReliabilityCounter)
/// 2. ROOT\WMI (MSStorageDriver_FailurePredictStatus, FailurePredictData, FailurePredictThresholds)
/// 3. NVMe Native Health Info Log Page 0x02 via Win32 DeviceIoControl (IOCTL_STORAGE_QUERY_PROPERTY)
/// 4. BitLocker via ROOT\CIMV2\Security\MicrosoftVolumeEncryption (Win32_EncryptableVolume)
/// Todas as operações são estritamente somente leitura e resilientes a ausência de privilégios elevados.
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class WindowsDiskHealthCollector : IDiskHealthCollector
{
    private const uint IOCTL_STORAGE_QUERY_PROPERTY = 0x002D1400;
    private const uint FILE_READ_ATTRIBUTES = 0x00000080;
    private const uint GENERIC_READ = 0x80000000;
    private const uint FILE_SHARE_READ = 0x00000001;
    private const uint FILE_SHARE_WRITE = 0x00000002;
    private const uint OPEN_EXISTING = 3;

    private const uint StorageAdapterProtocolSpecificProperty = 49;
    private const uint StorageDeviceProtocolSpecificProperty = 50;
    private const uint PropertyStandardQuery = 0;
    private const uint ProtocolTypeNvme = 3;
    private const uint NvmeDataTypeLogPage = 2;
    private const uint NvmeLogPageHealthInfo = 2;
    private const int NvmeHealthLogSize = 512;

    private readonly ILogger<WindowsDiskHealthCollector> _logger;

    public WindowsDiskHealthCollector(ILogger<WindowsDiskHealthCollector> logger)
    {
        _logger = logger;
    }

    public Task<IReadOnlyList<DiskHealthSnapshotDto>> CollectDiskHealthAsync(CancellationToken cancellationToken = default)
    {
        return Task.Run<IReadOnlyList<DiskHealthSnapshotDto>>(() => CollectInternal(cancellationToken), cancellationToken);
    }

    private IReadOnlyList<DiskHealthSnapshotDto> CollectInternal(CancellationToken cancellationToken)
    {
        var collectedAt = DateTimeOffset.UtcNow;

        // Mapeamento auxiliar de Win32_DiskDrive (PNPDeviceID, Index, DeviceID, letras de volume)
        var win32Drives = QueryWin32DiskDrives(cancellationToken);

        // Fonte 1: ROOT\Microsoft\Windows\Storage (MSFT_PhysicalDisk + MSFT_StorageReliabilityCounter)
        var disksByIndex = QueryStorageNamespaceDisks(win32Drives, cancellationToken);

        // Se MSFT_PhysicalDisk não retornou nada, faz fallback para Win32_DiskDrive
        if (disksByIndex.Count == 0)
        {
            foreach (var d in win32Drives.Values)
            {
                disksByIndex[d.DiskIndex] = new MutableDiskState
                {
                    DiskIndex = d.DiskIndex,
                    DevicePath = d.DevicePath,
                    Model = d.Model,
                    SerialNumber = d.SerialNumber,
                    InterfaceType = d.InterfaceType,
                    MediaType = d.MediaType,
                    CapacityBytes = d.CapacityBytes,
                    PnpDeviceId = d.PnpDeviceId
                };
                disksByIndex[d.DiskIndex].Sources.Add("Win32_DiskDrive");
            }
        }

        if (disksByIndex.Count == 0)
        {
            return Array.Empty<DiskHealthSnapshotDto>();
        }

        // Fonte 2: ROOT\WMI (MSStorageDriver_FailurePredictStatus / Data / Thresholds)
        EnrichWithWmiSmart(disksByIndex, cancellationToken);

        // Fonte 3: NVMe Native Health Info Log Page 0x02 via DeviceIoControl
        foreach (var state in disksByIndex.Values)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (ShouldTryNvmeIoctl(state))
            {
                EnrichWithNvmeHealthLog(state);
            }
        }

        // Fonte 4: BitLocker (ROOT\CIMV2\Security\MicrosoftVolumeEncryption)
        EnrichWithBitLocker(disksByIndex, cancellationToken);

        var results = new List<DiskHealthSnapshotDto>(disksByIndex.Count);
        foreach (var state in disksByIndex.Values.OrderBy(d => d.DiskIndex))
        {
            var rawSnapshot = BuildSnapshot(state, collectedAt);
            var evaluated = DiskHealthEvaluator.Evaluate(rawSnapshot);
            results.Add(evaluated);
        }

        return results;
    }

    private Dictionary<int, Win32DriveInfo> QueryWin32DiskDrives(CancellationToken cancellationToken)
    {
        var map = new Dictionary<int, Win32DriveInfo>();
        try
        {
            using var searcher = new ManagementObjectSearcher(
                @"root\cimv2",
                "SELECT Index, DeviceID, Model, SerialNumber, FirmwareRevision, InterfaceType, MediaType, Size, PNPDeviceID FROM Win32_DiskDrive");
            using var collection = searcher.Get();

            foreach (ManagementBaseObject obj in collection)
            {
                cancellationToken.ThrowIfCancellationRequested();
                using (obj)
                {
                    var index = TryGetInt(obj, "Index");
                    if (!index.HasValue) continue;

                    var devicePath = TryGetString(obj, "DeviceID") ?? $@"\\.\PHYSICALDRIVE{index.Value}";
                    var model = TryGetString(obj, "Model") ?? $"Disk {index.Value}";
                    var serial = SensorNormalization.NormalizeSerialNumber(TryGetString(obj, "SerialNumber"));
                    var firmware = CleanString(TryGetString(obj, "FirmwareRevision"));
                    var iface = TryGetString(obj, "InterfaceType") ?? "Unknown";
                    var mediaRaw = TryGetString(obj, "MediaType") ?? string.Empty;
                    var size = TryGetLong(obj, "Size");
                    var pnp = TryGetString(obj, "PNPDeviceID");

                    var mediaType = mediaRaw.Contains("Fixed", StringComparison.OrdinalIgnoreCase) ? "Unknown" :
                                    mediaRaw.Contains("Removable", StringComparison.OrdinalIgnoreCase) ? "Removable" : "Unknown";

                    map[index.Value] = new Win32DriveInfo(
                        index.Value, devicePath, model.Trim(), serial, firmware, iface, mediaType, size, pnp);
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Falha parcial ao consultar Win32_DiskDrive.");
        }

        return map;
    }

    private Dictionary<int, MutableDiskState> QueryStorageNamespaceDisks(
        Dictionary<int, Win32DriveInfo> win32Drives,
        CancellationToken cancellationToken)
    {
        var result = new Dictionary<int, MutableDiskState>();

        try
        {
            var scope = new ManagementScope(@"\\.\root\Microsoft\Windows\Storage");
            scope.Connect();

            // 1a. MSFT_PhysicalDisk
            using (var diskSearcher = new ManagementObjectSearcher(
                scope,
                new ObjectQuery("SELECT DeviceId, FriendlyName, Model, SerialNumber, FirmwareVersion, MediaType, BusType, Size, HealthStatus FROM MSFT_PhysicalDisk")))
            using (var disks = diskSearcher.Get())
            {
                foreach (ManagementBaseObject obj in disks)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    using (obj)
                    {
                        var deviceIdStr = TryGetString(obj, "DeviceId");
                        if (!int.TryParse(deviceIdStr, NumberStyles.Integer, CultureInfo.InvariantCulture, out var diskIndex))
                        {
                            continue;
                        }

                        var busTypeCode = TryGetInt(obj, "BusType");
                        var mediaTypeCode = TryGetInt(obj, "MediaType");
                        var healthStatusCode = TryGetInt(obj, "HealthStatus");

                        var iface = MapBusType(busTypeCode);
                        var mediaType = MapMediaType(mediaTypeCode, busTypeCode);

                        win32Drives.TryGetValue(diskIndex, out var w32);

                        var model = CleanString(TryGetString(obj, "FriendlyName"))
                                    ?? CleanString(TryGetString(obj, "Model"))
                                    ?? w32?.Model
                                    ?? $"Disk {diskIndex}";

                        var serial = SensorNormalization.NormalizeSerialNumber(TryGetString(obj, "SerialNumber"))
                                     ?? w32?.SerialNumber;

                        var firmware = CleanString(TryGetString(obj, "FirmwareVersion"))
                                       ?? w32?.FirmwareVersion;

                        var size = TryGetLong(obj, "Size") ?? w32?.CapacityBytes;

                        var state = new MutableDiskState
                        {
                            DiskIndex = diskIndex,
                            DevicePath = w32?.DevicePath ?? $@"\\.\PHYSICALDRIVE{diskIndex}",
                            Model = model,
                            SerialNumber = serial,
                            FirmwareVersion = firmware,
                            InterfaceType = iface == "Unknown" && w32 is not null ? w32.InterfaceType : iface,
                            MediaType = mediaType,
                            CapacityBytes = size,
                            PnpDeviceId = w32?.PnpDeviceId,
                            MsftHealthStatus = healthStatusCode
                        };

                        // HealthStatus 2 = Unhealthy no Storage Management API
                        if (healthStatusCode == 2)
                        {
                            state.PredictFailure = true;
                        }

                        state.Sources.Add("MSFT_PhysicalDisk");
                        result[diskIndex] = state;
                    }
                }
            }

            // 1b. MSFT_StorageReliabilityCounter
            try
            {
                using var relSearcher = new ManagementObjectSearcher(
                    scope,
                    new ObjectQuery("SELECT DeviceId, Temperature, Wear, PowerOnHours, StartStopCycleCount, ReadErrorsTotal, ReadErrorsUncorrected, WriteErrorsTotal, WriteErrorsUncorrected, ReadLatencyMax, WriteLatencyMax FROM MSFT_StorageReliabilityCounter"));
                using var counters = relSearcher.Get();

                foreach (ManagementBaseObject obj in counters)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    using (obj)
                    {
                        var deviceIdStr = TryGetString(obj, "DeviceId");
                        if (!int.TryParse(deviceIdStr, NumberStyles.Integer, CultureInfo.InvariantCulture, out var diskIndex))
                        {
                            continue;
                        }

                        if (!result.TryGetValue(diskIndex, out var state))
                        {
                            continue;
                        }

                        var hasAnyMetric = false;

                        var temp = TryGetDouble(obj, "Temperature");
                        if (temp.HasValue && temp.Value > 0 && temp.Value <= 125)
                        {
                            state.TemperatureC = temp.Value;
                            hasAnyMetric = true;
                        }

                        var wear = TryGetDouble(obj, "Wear");
                        if (wear.HasValue && wear.Value >= 0 && wear.Value <= 100)
                        {
                            state.WearPercentage = wear.Value;
                            hasAnyMetric = true;
                        }

                        var poh = TryGetLong(obj, "PowerOnHours");
                        if (poh.HasValue && poh.Value > 0)
                        {
                            state.PowerOnHours = poh.Value;
                            hasAnyMetric = true;
                        }

                        var cycles = TryGetLong(obj, "StartStopCycleCount");
                        if (cycles.HasValue && cycles.Value > 0)
                        {
                            state.PowerCycleCount = cycles.Value;
                            hasAnyMetric = true;
                        }

                        var readTotal = TryGetLong(obj, "ReadErrorsTotal");
                        if (readTotal.HasValue)
                        {
                            state.ReadErrorsTotal = readTotal.Value;
                            hasAnyMetric = true;
                        }

                        var readUncorr = TryGetLong(obj, "ReadErrorsUncorrected");
                        if (readUncorr.HasValue)
                        {
                            state.ReadErrorsUncorrected = readUncorr.Value;
                            hasAnyMetric = true;
                        }

                        var writeTotal = TryGetLong(obj, "WriteErrorsTotal");
                        if (writeTotal.HasValue)
                        {
                            state.WriteErrorsTotal = writeTotal.Value;
                            hasAnyMetric = true;
                        }

                        var writeUncorr = TryGetLong(obj, "WriteErrorsUncorrected");
                        if (writeUncorr.HasValue)
                        {
                            state.WriteErrorsUncorrected = writeUncorr.Value;
                            hasAnyMetric = true;
                        }

                        var readLat = TryGetDouble(obj, "ReadLatencyMax");
                        if (readLat.HasValue && readLat.Value >= 0)
                        {
                            state.ReadLatencyMaxMs = readLat.Value;
                            hasAnyMetric = true;
                        }

                        var writeLat = TryGetDouble(obj, "WriteLatencyMax");
                        if (writeLat.HasValue && writeLat.Value >= 0)
                        {
                            state.WriteLatencyMaxMs = writeLat.Value;
                            hasAnyMetric = true;
                        }

                        if (hasAnyMetric)
                        {
                            state.SmartSupported = true;
                            state.Sources.Add("MSFT_StorageReliabilityCounter");
                        }
                    }
                }
            }
            catch (ManagementException ex)
            {
                var limitation = ex.ErrorCode == ManagementStatus.AccessDenied
                    ? "Contadores MSFT_StorageReliabilityCounter exigem privilégios elevados."
                    : $"MSFT_StorageReliabilityCounter indisponível ({ex.ErrorCode}).";
                foreach (var s in result.Values)
                {
                    s.AccessLimitations.Add(limitation);
                }
                _logger.LogDebug(ex, "MSFT_StorageReliabilityCounter indisponível.");
            }
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Namespace ROOT\\Microsoft\\Windows\\Storage indisponível.");
        }

        return result;
    }

    private void EnrichWithWmiSmart(
        Dictionary<int, MutableDiskState> disksByIndex,
        CancellationToken cancellationToken)
    {
        try
        {
            var scope = new ManagementScope(@"\\.\root\wmi");
            scope.Connect();

            var predictStatusByInstance = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
            var thresholdsByInstance = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
            var dataByInstance = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);

            // 2a. FailurePredictStatus
            try
            {
                using var searcher = new ManagementObjectSearcher(scope, new ObjectQuery("SELECT InstanceName, PredictFailure FROM MSStorageDriver_FailurePredictStatus"));
                using var items = searcher.Get();
                foreach (ManagementBaseObject obj in items)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    using (obj)
                    {
                        var name = TryGetString(obj, "InstanceName");
                        if (string.IsNullOrWhiteSpace(name)) continue;
                        var predict = obj["PredictFailure"] is bool b && b;
                        predictStatusByInstance[name] = predict;
                    }
                }
            }
            catch (ManagementException ex) when (ex.ErrorCode == ManagementStatus.AccessDenied)
            {
                foreach (var s in disksByIndex.Values)
                {
                    s.AccessLimitations.Add("Acesso WMI SMART (ROOT\\WMI) negado — execute como Administrador ou Serviço Windows.");
                }
                return;
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "MSStorageDriver_FailurePredictStatus indisponível.");
            }

            // 2b. FailurePredictThresholds
            try
            {
                using var searcher = new ManagementObjectSearcher(scope, new ObjectQuery("SELECT InstanceName, VendorSpecific FROM MSStorageDriver_FailurePredictThresholds"));
                using var items = searcher.Get();
                foreach (ManagementBaseObject obj in items)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    using (obj)
                    {
                        var name = TryGetString(obj, "InstanceName");
                        if (!string.IsNullOrWhiteSpace(name) && obj["VendorSpecific"] is byte[] bytes)
                        {
                            thresholdsByInstance[name] = bytes;
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "MSStorageDriver_FailurePredictThresholds indisponível.");
            }

            // 2c. FailurePredictData
            try
            {
                using var searcher = new ManagementObjectSearcher(scope, new ObjectQuery("SELECT InstanceName, VendorSpecific FROM MSStorageDriver_FailurePredictData"));
                using var items = searcher.Get();
                foreach (ManagementBaseObject obj in items)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    using (obj)
                    {
                        var name = TryGetString(obj, "InstanceName");
                        if (!string.IsNullOrWhiteSpace(name) && obj["VendorSpecific"] is byte[] bytes)
                        {
                            dataByInstance[name] = bytes;
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "MSStorageDriver_FailurePredictData indisponível.");
            }

            var allInstances = predictStatusByInstance.Keys
                .Union(dataByInstance.Keys, StringComparer.OrdinalIgnoreCase)
                .ToList();

            foreach (var instanceName in allInstances)
            {
                var target = MatchDiskByInstanceName(instanceName, disksByIndex, allInstances.Count);
                if (target is null) continue;

                target.SmartSupported = true;
                target.Sources.Add("WMI_SMART");

                if (predictStatusByInstance.TryGetValue(instanceName, out var predict) && predict)
                {
                    target.PredictFailure = true;
                }

                if (dataByInstance.TryGetValue(instanceName, out var vendorData))
                {
                    thresholdsByInstance.TryGetValue(instanceName, out var thresholdData);
                    var attrs = ParseSmartAttributes(vendorData, thresholdData);
                    if (attrs.Count > 0)
                    {
                        target.RawSmartAttributes = attrs;
                        ApplySmartAttributesToState(target, attrs);
                    }
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Falha ao consultar SMART via ROOT\\WMI.");
        }
    }

    private void EnrichWithNvmeHealthLog(MutableDiskState state)
    {
        var devicePath = $@"\\.\PhysicalDrive{state.DiskIndex}";

        using var handle = OpenPhysicalDriveReadOnly(devicePath, out var accessDenied);
        if (handle is null || handle.IsInvalid)
        {
            if (accessDenied)
            {
                state.AccessLimitations.Add("Acesso NVMe Health Log (DeviceIoControl) requer privilégios de Administrador ou Serviço Windows.");
            }
            return;
        }

        // Tenta StorageAdapterProtocolSpecificProperty (49) e fallback StorageDeviceProtocolSpecificProperty (50)
        byte[]? logPage = TryQueryNvmeHealthLogPage(handle, StorageAdapterProtocolSpecificProperty)
                          ?? TryQueryNvmeHealthLogPage(handle, StorageDeviceProtocolSpecificProperty);

        if (logPage is null)
        {
            return;
        }

        var nvme = ParseNvmeHealthLog(logPage);
        if (nvme is null)
        {
            return;
        }

        state.SmartSupported = true;
        state.Sources.Add("NVMe_IOCTL");

        if (nvme.CriticalWarning.HasValue)
        {
            state.NvmeCriticalWarning = nvme.CriticalWarning.Value;
            if ((nvme.CriticalWarning.Value & 0x1F) != 0)
            {
                state.PredictFailure = true;
            }
        }

        if (nvme.TemperatureC.HasValue)
        {
            state.TemperatureC = nvme.TemperatureC.Value;
        }

        if (nvme.AvailableSparePercent.HasValue)
        {
            state.AvailableSparePercent = nvme.AvailableSparePercent.Value;
        }

        if (nvme.AvailableSpareThresholdPercent.HasValue)
        {
            state.AvailableSpareThresholdPercent = nvme.AvailableSpareThresholdPercent.Value;
        }

        if (nvme.PercentageUsed.HasValue)
        {
            state.WearPercentage = nvme.PercentageUsed.Value;
        }

        if (nvme.TotalBytesRead.HasValue)
        {
            state.TotalBytesRead = nvme.TotalBytesRead.Value;
        }

        if (nvme.TotalBytesWritten.HasValue)
        {
            state.TotalBytesWritten = nvme.TotalBytesWritten.Value;
        }

        if (nvme.PowerCycles.HasValue)
        {
            state.PowerCycleCount = nvme.PowerCycles.Value;
        }

        if (nvme.PowerOnHours.HasValue)
        {
            state.PowerOnHours = nvme.PowerOnHours.Value;
        }

        if (nvme.UnsafeShutdowns.HasValue)
        {
            state.UnsafeShutdowns = nvme.UnsafeShutdowns.Value;
        }

        if (nvme.MediaAndDataIntegrityErrors.HasValue)
        {
            state.MediaAndDataIntegrityErrors = nvme.MediaAndDataIntegrityErrors.Value;
        }
    }

    private void EnrichWithBitLocker(
        Dictionary<int, MutableDiskState> disksByIndex,
        CancellationToken cancellationToken)
    {
        try
        {
            // 1. Mapeia DiskIndex -> lista de letras de volume (ex.: "C:", "D:")
            var lettersByDisk = MapDiskIndexToDriveLetters(cancellationToken);
            if (lettersByDisk.Count == 0)
            {
                return;
            }

            // 2. Consulta Win32_EncryptableVolume em ROOT\CIMV2\Security\MicrosoftVolumeEncryption
            var volumeStatus = new Dictionary<string, (string Status, string? Method)>(StringComparer.OrdinalIgnoreCase);

            var scope = new ManagementScope(@"\\.\root\CIMV2\Security\MicrosoftVolumeEncryption");
            scope.Connect();

            using var searcher = new ManagementObjectSearcher(
                scope,
                new ObjectQuery("SELECT DriveLetter, ProtectionStatus, ConversionStatus, EncryptionMethod FROM Win32_EncryptableVolume"));
            using var volumes = searcher.Get();

            foreach (ManagementBaseObject obj in volumes)
            {
                cancellationToken.ThrowIfCancellationRequested();
                using (obj)
                {
                    var letter = CleanString(TryGetString(obj, "DriveLetter"));
                    if (string.IsNullOrWhiteSpace(letter)) continue;

                    var protStatus = TryGetInt(obj, "ProtectionStatus");
                    var convStatus = TryGetInt(obj, "ConversionStatus");
                    var encMethodCode = TryGetInt(obj, "EncryptionMethod");

                    var status = MapBitLockerStatus(protStatus, convStatus);
                    var method = MapBitLockerEncryptionMethod(encMethodCode);
                    volumeStatus[letter] = (status, method);
                }
            }

            // 3. Consolida por disco físico
            foreach (var (diskIndex, state) in disksByIndex)
            {
                if (!lettersByDisk.TryGetValue(diskIndex, out var letters) || letters.Count == 0)
                {
                    continue;
                }

                var matched = letters
                    .Where(l => volumeStatus.ContainsKey(l))
                    .Select(l => volumeStatus[l])
                    .ToList();

                if (matched.Count == 0) continue;

                state.Sources.Add("BitLocker_WMI");

                if (matched.Any(m => m.Status == "Encrypting"))
                {
                    state.BitLockerStatus = "Encrypting";
                }
                else if (matched.Any(m => m.Status == "Suspended"))
                {
                    state.BitLockerStatus = "Suspended";
                }
                else if (matched.All(m => m.Status == "Protected"))
                {
                    state.BitLockerStatus = "Protected";
                }
                else if (matched.Any(m => m.Status == "Protected"))
                {
                    state.BitLockerStatus = "Protected";
                }
                else if (matched.All(m => m.Status == "Unprotected"))
                {
                    state.BitLockerStatus = "Unprotected";
                }
                else
                {
                    state.BitLockerStatus = "Unknown";
                }

                state.EncryptionMethod = matched
                    .Select(m => m.Method)
                    .FirstOrDefault(m => !string.IsNullOrWhiteSpace(m));
            }
        }
        catch (ManagementException ex) when (ex.ErrorCode == ManagementStatus.AccessDenied)
        {
            _logger.LogDebug("Consulta BitLocker WMI requer privilégios elevados (AccessDenied).");
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Consulta BitLocker indisponível neste sistema.");
        }
    }

    private Dictionary<int, List<string>> MapDiskIndexToDriveLetters(CancellationToken cancellationToken)
    {
        var result = new Dictionary<int, List<string>>();
        try
        {
            using var driveSearcher = new ManagementObjectSearcher(@"root\cimv2", "SELECT Index, DeviceID FROM Win32_DiskDrive");
            using var drives = driveSearcher.Get();

            foreach (ManagementObject drive in drives)
            {
                cancellationToken.ThrowIfCancellationRequested();
                using (drive)
                {
                    var index = TryGetInt(drive, "Index");
                    if (!index.HasValue) continue;

                    var letters = new List<string>();
                    using var partitions = drive.GetRelated("Win32_DiskPartition");
                    foreach (ManagementObject partition in partitions)
                    {
                        using (partition)
                        {
                            using var logicals = partition.GetRelated("Win32_LogicalDisk");
                            foreach (ManagementObject logical in logicals)
                            {
                                using (logical)
                                {
                                    var letter = CleanString(TryGetString(logical, "DeviceID"));
                                    if (!string.IsNullOrWhiteSpace(letter))
                                    {
                                        letters.Add(letter);
                                    }
                                }
                            }
                        }
                    }

                    if (letters.Count > 0)
                    {
                        result[index.Value] = letters.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
                    }
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Falha ao mapear partições para letras de volume.");
        }

        return result;
    }

    /// <summary>
    /// Faz o parse completo de blocos ATA SMART de 12 bytes (VendorSpecific a partir do offset 2, até 30 atributos).
    /// </summary>
    public static List<DiskSmartAttributeDto> ParseSmartAttributes(byte[] vendorSpecific, byte[]? thresholdVendorSpecific = null)
    {
        var attributes = new List<DiskSmartAttributeDto>();
        if (vendorSpecific is null || vendorSpecific.Length < 14)
        {
            return attributes;
        }

        var thresholds = new Dictionary<byte, int>();
        if (thresholdVendorSpecific is not null && thresholdVendorSpecific.Length >= 14)
        {
            for (var i = 0; i < 30; i++)
            {
                var offset = 2 + (i * 12);
                if (offset + 2 > thresholdVendorSpecific.Length) break;
                var id = thresholdVendorSpecific[offset];
                if (id == 0) continue;
                thresholds[id] = thresholdVendorSpecific[offset + 1];
            }
        }

        for (var i = 0; i < 30; i++)
        {
            var offset = 2 + (i * 12);
            if (offset + 12 > vendorSpecific.Length) break;

            var id = vendorSpecific[offset];
            if (id == 0) continue;

            var current = vendorSpecific[offset + 3];
            var worst = vendorSpecific[offset + 4];

            long raw = 0;
            for (var b = 0; b < 6; b++)
            {
                raw |= ((long)vendorSpecific[offset + 5 + b]) << (8 * b);
            }

            thresholds.TryGetValue(id, out var threshold);

            var isThresholdBreached = threshold > 0 && current > 0 && current <= threshold;
            var isBadSectorAttr = id is 0x05 or 0xC4 or 0xC5 or 0xC6 && raw > 0;

            attributes.Add(new DiskSmartAttributeDto
            {
                Id = id,
                Name = GetSmartAttributeName(id),
                CurrentValue = current,
                WorstValue = worst,
                Threshold = threshold,
                RawValue = raw,
                IsCritical = isThresholdBreached || isBadSectorAttr
            });
        }

        return attributes;
    }

    /// <summary>
    /// Faz o parse dos 512 bytes da página NVMe SMART / Health Information Log (Log Page 0x02).
    /// </summary>
    public static NvmeHealthLogData? ParseNvmeHealthLog(ReadOnlySpan<byte> logPage)
    {
        if (logPage.Length < 176)
        {
            return null;
        }

        var criticalWarning = (int)logPage[0];
        var tempKelvin = BitConverter.ToUInt16(logPage.Slice(1, 2));
        double? tempC = tempKelvin is > 200 and < 500
            ? Math.Round(tempKelvin - 273.15, 1)
            : null;

        double? availableSpare = logPage[3] <= 100 ? logPage[3] : null;
        double? availableSpareThreshold = logPage[4] <= 100 ? logPage[4] : null;
        double? percentageUsed = logPage[5] <= 255 ? Math.Min(100.0, logPage[5]) : null;

        var dataUnitsRead = ReadNvmeUInt128Low64(logPage.Slice(32, 16));
        var dataUnitsWritten = ReadNvmeUInt128Low64(logPage.Slice(48, 16));
        var powerCycles = ReadNvmeUInt128Low64(logPage.Slice(112, 16));
        var powerOnHours = ReadNvmeUInt128Low64(logPage.Slice(128, 16));
        var unsafeShutdowns = ReadNvmeUInt128Low64(logPage.Slice(144, 16));
        var mediaErrors = ReadNvmeUInt128Low64(logPage.Slice(160, 16));

        long? totalBytesRead = SafeMultiplyBytes(dataUnitsRead, 512_000L);
        long? totalBytesWritten = SafeMultiplyBytes(dataUnitsWritten, 512_000L);

        return new NvmeHealthLogData(
            CriticalWarning: criticalWarning,
            TemperatureC: tempC,
            AvailableSparePercent: availableSpare,
            AvailableSpareThresholdPercent: availableSpareThreshold,
            PercentageUsed: percentageUsed,
            TotalBytesRead: totalBytesRead,
            TotalBytesWritten: totalBytesWritten,
            PowerCycles: powerCycles,
            PowerOnHours: powerOnHours,
            UnsafeShutdowns: unsafeShutdowns,
            MediaAndDataIntegrityErrors: mediaErrors);
    }

    private static void ApplySmartAttributesToState(MutableDiskState state, List<DiskSmartAttributeDto> attributes)
    {
        foreach (var attr in attributes)
        {
            switch (attr.Id)
            {
                case 0x01: // Read Error Rate
                    state.ReadErrorRateRaw ??= attr.RawValue;
                    break;
                case 0x05: // Reallocated Sectors Count
                    state.ReallocatedSectorCount = attr.RawValue;
                    break;
                case 0x09: // Power-On Hours
                    var poh = attr.RawValue & 0xFFFFFFFFL;
                    if (poh > 0) state.PowerOnHours ??= poh;
                    break;
                case 0x0C: // Power Cycle Count
                    if (attr.RawValue > 0) state.PowerCycleCount ??= attr.RawValue;
                    break;
                case 0xC2: // Temperature Celsius
                case 0xBE: // Airflow Temperature Celsius
                    var tempByte = attr.RawValue & 0xFFL;
                    if (tempByte is > 0 and <= 120)
                    {
                        state.TemperatureC ??= tempByte;
                    }
                    break;
                case 0xC4: // Reallocated Event Count
                    state.ReallocatedEventCount = attr.RawValue;
                    break;
                case 0xC5: // Current Pending Sector Count
                    state.CurrentPendingSectorCount = attr.RawValue;
                    break;
                case 0xC6: // Offline Uncorrectable Sector Count
                    state.OfflineUncorrectableCount = attr.RawValue;
                    break;
                case 0xC7: // UltraDMA CRC Error Count
                    state.CrcErrorCount = attr.RawValue;
                    break;
                case 0xC8: // Write Error Rate
                    state.WriteErrorsTotal ??= attr.RawValue;
                    break;
                case 0xE7: // SSD Life Left
                case 0xE9: // Media Wearout Indicator
                    if (attr.CurrentValue is >= 0 and <= 100)
                    {
                        state.WearPercentage ??= Math.Clamp(100 - attr.CurrentValue, 0, 100);
                    }
                    break;
            }
        }
    }

    private static MutableDiskState? MatchDiskByInstanceName(
        string instanceName,
        Dictionary<int, MutableDiskState> disks,
        int totalInstances)
    {
        var normalizedInstance = NormalizePnp(instanceName);

        foreach (var disk in disks.Values)
        {
            if (string.IsNullOrWhiteSpace(disk.PnpDeviceId)) continue;
            var normalizedPnp = NormalizePnp(disk.PnpDeviceId);

            if (normalizedInstance.StartsWith(normalizedPnp, StringComparison.OrdinalIgnoreCase) ||
                normalizedPnp.StartsWith(normalizedInstance, StringComparison.OrdinalIgnoreCase))
            {
                return disk;
            }
        }

        // Fallback seguro quando há apenas 1 disco e 1 instância WMI SMART
        if (disks.Count == 1 && totalInstances == 1)
        {
            return disks.Values.First();
        }

        return null;
    }

    private static string NormalizePnp(string value)
    {
        var trimmed = value.Trim();
        if (trimmed.EndsWith("_0", StringComparison.Ordinal))
        {
            trimmed = trimmed[..^2];
        }
        return trimmed.Replace("\\\\", "\\", StringComparison.Ordinal);
    }

    private static bool ShouldTryNvmeIoctl(MutableDiskState state) =>
        state.InterfaceType.Equals("NVMe", StringComparison.OrdinalIgnoreCase) ||
        state.Model.Contains("NVMe", StringComparison.OrdinalIgnoreCase) ||
        (state.PnpDeviceId?.Contains("NVME", StringComparison.OrdinalIgnoreCase) == true);

    private static DiskHealthSnapshotDto BuildSnapshot(MutableDiskState s, DateTimeOffset collectedAt)
    {
        return new DiskHealthSnapshotDto
        {
            DiskIndex = s.DiskIndex,
            DevicePath = s.DevicePath,
            Model = s.Model,
            SerialNumber = s.SerialNumber,
            FirmwareVersion = s.FirmwareVersion,
            InterfaceType = s.InterfaceType,
            MediaType = s.MediaType,
            CapacityBytes = s.CapacityBytes,
            PredictFailure = s.PredictFailure,
            ReallocatedSectorCount = s.ReallocatedSectorCount,
            CurrentPendingSectorCount = s.CurrentPendingSectorCount,
            OfflineUncorrectableCount = s.OfflineUncorrectableCount,
            ReallocatedEventCount = s.ReallocatedEventCount,
            MediaAndDataIntegrityErrors = s.MediaAndDataIntegrityErrors,
            ReadErrorRateRaw = s.ReadErrorRateRaw,
            ReadErrorsTotal = s.ReadErrorsTotal,
            ReadErrorsUncorrected = s.ReadErrorsUncorrected,
            WriteErrorsTotal = s.WriteErrorsTotal,
            WriteErrorsUncorrected = s.WriteErrorsUncorrected,
            CrcErrorCount = s.CrcErrorCount,
            ReadLatencyMaxMs = s.ReadLatencyMaxMs,
            WriteLatencyMaxMs = s.WriteLatencyMaxMs,
            TemperatureC = s.TemperatureC,
            PowerOnHours = s.PowerOnHours,
            PowerCycleCount = s.PowerCycleCount,
            WearPercentage = s.WearPercentage,
            AvailableSparePercent = s.AvailableSparePercent,
            AvailableSpareThresholdPercent = s.AvailableSpareThresholdPercent,
            NvmeCriticalWarning = s.NvmeCriticalWarning,
            UnsafeShutdowns = s.UnsafeShutdowns,
            TotalBytesRead = s.TotalBytesRead,
            TotalBytesWritten = s.TotalBytesWritten,
            BitLockerStatus = s.BitLockerStatus,
            EncryptionMethod = s.EncryptionMethod,
            SmartSupported = s.SmartSupported,
            SmartAccessLimitation = s.AccessLimitations.Count > 0 ? string.Join(" | ", s.AccessLimitations.Distinct()) : null,
            DataSource = s.Sources.Count > 0 ? string.Join("+", s.Sources.Distinct()) : "Unknown",
            RawSmartAttributes = s.RawSmartAttributes,
            CollectedAtUtc = collectedAt
        };
    }

    private static SafeFileHandle? OpenPhysicalDriveReadOnly(string devicePath, out bool accessDenied)
    {
        accessDenied = false;

        // Tenta primeiro com GENERIC_READ (necessário em muitos drivers para IOCTL_STORAGE_QUERY_PROPERTY NVMe)
        var handle = CreateFileW(
            devicePath,
            GENERIC_READ,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            IntPtr.Zero,
            OPEN_EXISTING,
            0,
            IntPtr.Zero);

        if (!handle.IsInvalid)
        {
            return handle;
        }

        var err = Marshal.GetLastWin32Error();
        handle.Dispose();

        // Fallback com FILE_READ_ATTRIBUTES (funciona sem elevação em alguns drivers)
        var attrHandle = CreateFileW(
            devicePath,
            FILE_READ_ATTRIBUTES,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            IntPtr.Zero,
            OPEN_EXISTING,
            0,
            IntPtr.Zero);

        if (!attrHandle.IsInvalid)
        {
            return attrHandle;
        }

        var err2 = Marshal.GetLastWin32Error();
        attrHandle.Dispose();

        accessDenied = err == 5 || err2 == 5; // ERROR_ACCESS_DENIED
        return null;
    }

    private static byte[]? TryQueryNvmeHealthLogPage(SafeFileHandle handle, uint propertyId)
    {
        var protocolDataSize = Marshal.SizeOf<STORAGE_PROTOCOL_SPECIFIC_DATA>();
        const int queryHeaderSize = 8; // PropertyId (4) + QueryType (4)
        var totalBufferSize = queryHeaderSize + protocolDataSize + NvmeHealthLogSize;

        var buffer = Marshal.AllocHGlobal(totalBufferSize);
        try
        {
            // Zera o buffer inteiro
            for (var i = 0; i < totalBufferSize; i++)
            {
                Marshal.WriteByte(buffer, i, 0);
            }

            // Preenche STORAGE_PROPERTY_QUERY (PropertyId, QueryType)
            Marshal.WriteInt32(buffer, 0, unchecked((int)propertyId));
            Marshal.WriteInt32(buffer, 4, unchecked((int)PropertyStandardQuery));

            // Preenche STORAGE_PROTOCOL_SPECIFIC_DATA a partir do offset 8
            var protoData = new STORAGE_PROTOCOL_SPECIFIC_DATA
            {
                ProtocolType = ProtocolTypeNvme,
                DataType = NvmeDataTypeLogPage,
                ProtocolDataRequestValue = NvmeLogPageHealthInfo,
                ProtocolDataRequestSubValue = 0,
                ProtocolDataOffset = (uint)protocolDataSize,
                ProtocolDataLength = NvmeHealthLogSize,
                FixedProtocolReturnData = 0,
                ProtocolDataRequestSubValue2 = 0,
                ProtocolDataRequestSubValue3 = 0,
                ProtocolDataRequestSubValue4 = 0
            };

            Marshal.StructureToPtr(protoData, IntPtr.Add(buffer, queryHeaderSize), fDeleteOld: false);

            var ok = DeviceIoControl(
                handle,
                IOCTL_STORAGE_QUERY_PROPERTY,
                buffer,
                (uint)totalBufferSize,
                buffer,
                (uint)totalBufferSize,
                out var bytesReturned,
                IntPtr.Zero);

            if (!ok || bytesReturned < queryHeaderSize + protocolDataSize + 176)
            {
                return null;
            }

            // Na resposta, o header é STORAGE_PROTOCOL_DATA_DESCRIPTOR:
            // Version (4), Size (4), seguido de STORAGE_PROTOCOL_SPECIFIC_DATA (40 bytes)
            var returnedProto = Marshal.PtrToStructure<STORAGE_PROTOCOL_SPECIFIC_DATA>(IntPtr.Add(buffer, queryHeaderSize));
            if (returnedProto.ProtocolDataLength < 176)
            {
                return null;
            }

            var dataStartOffset = queryHeaderSize + (int)returnedProto.ProtocolDataOffset;
            var copyLen = Math.Min(NvmeHealthLogSize, (int)returnedProto.ProtocolDataLength);
            if (dataStartOffset < queryHeaderSize || dataStartOffset + copyLen > totalBufferSize)
            {
                return null;
            }

            var result = new byte[copyLen];
            Marshal.Copy(IntPtr.Add(buffer, dataStartOffset), result, 0, copyLen);
            return result;
        }
        catch
        {
            return null;
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
    }

    private static long? ReadNvmeUInt128Low64(ReadOnlySpan<byte> bytes16)
    {
        if (bytes16.Length < 16) return null;
        var low = BitConverter.ToUInt64(bytes16.Slice(0, 8));
        var high = BitConverter.ToUInt64(bytes16.Slice(8, 8));
        if (high > 0 || low > long.MaxValue) return long.MaxValue;
        return (long)low;
    }

    private static long? SafeMultiplyBytes(long? units, long multiplier)
    {
        if (!units.HasValue) return null;
        if (units.Value <= 0) return 0;
        if (units.Value > long.MaxValue / multiplier) return long.MaxValue;
        return units.Value * multiplier;
    }

    private static string MapBusType(int? busType) => busType switch
    {
        1 => "SCSI",
        2 => "ATAPI",
        3 => "ATA",
        7 => "USB",
        8 => "RAID",
        9 => "iSCSI",
        10 => "SAS",
        11 => "SATA",
        12 => "SD",
        13 => "MMC",
        14 => "Virtual",
        15 => "FileBackedVirtual",
        16 => "StorageSpaces",
        17 => "NVMe",
        _ => "Unknown"
    };

    private static string MapMediaType(int? mediaType, int? busType) => mediaType switch
    {
        3 => "HDD",
        4 => "SSD",
        5 => "SCM",
        _ when busType == 17 => "SSD",
        _ => "Unknown"
    };

    private static string MapBitLockerStatus(int? protectionStatus, int? conversionStatus)
    {
        if (protectionStatus == 1) return "Protected";
        if (conversionStatus == 2) return "Encrypting";
        if (protectionStatus == 0 && conversionStatus is 1 or 4) return "Suspended";
        if (protectionStatus == 0 && conversionStatus == 0) return "Unprotected";
        return "Unknown";
    }

    private static string? MapBitLockerEncryptionMethod(int? code) => code switch
    {
        1 => "Aes128WithDiffuser",
        2 => "Aes256WithDiffuser",
        3 => "Aes128",
        4 => "Aes256",
        5 => "HardwareEncryption",
        6 => "XtsAes128",
        7 => "XtsAes256",
        _ => null
    };

    private static string GetSmartAttributeName(byte id) => id switch
    {
        0x01 => "Read Error Rate",
        0x02 => "Throughput Performance",
        0x03 => "Spin-Up Time",
        0x04 => "Start/Stop Count",
        0x05 => "Reallocated Sectors Count",
        0x07 => "Seek Error Rate",
        0x09 => "Power-On Hours",
        0x0A => "Spin Retry Count",
        0x0C => "Power Cycle Count",
        0xAA => "Available Reserved Space",
        0xAB => "SSD Program Fail Count",
        0xAC => "SSD Erase Fail Count",
        0xAE => "Unexpected Power Loss Count",
        0xB7 => "SATA Downshift Error Count",
        0xB8 => "End-to-End Error",
        0xBB => "Reported Uncorrectable Errors",
        0xBC => "Command Timeout",
        0xBD => "High Fly Writes",
        0xBE => "Airflow Temperature",
        0xBF => "G-Sense Error Rate",
        0xC0 => "Power-Off Retract Count",
        0xC1 => "Load/Unload Cycle Count",
        0xC2 => "Temperature Celsius",
        0xC3 => "Hardware ECC Recovered",
        0xC4 => "Reallocated Event Count",
        0xC5 => "Current Pending Sector Count",
        0xC6 => "Offline Uncorrectable Sector Count",
        0xC7 => "UltraDMA CRC Error Count",
        0xC8 => "Write Error Rate",
        0xE7 => "SSD Life Left",
        0xE9 => "Media Wearout Indicator",
        0xF1 => "Total LBAs Written",
        0xF2 => "Total LBAs Read",
        _ => $"SMART Attribute 0x{id:X2}"
    };

    private static string? TryGetString(ManagementBaseObject obj, string prop)
    {
        try { return obj[prop]?.ToString(); }
        catch { return null; }
    }

    private static string? CleanString(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        return value.Trim();
    }

    private static int? TryGetInt(ManagementBaseObject obj, string prop)
    {
        try
        {
            var val = obj[prop];
            return val is null ? null : Convert.ToInt32(val, CultureInfo.InvariantCulture);
        }
        catch { return null; }
    }

    private static long? TryGetLong(ManagementBaseObject obj, string prop)
    {
        try
        {
            var val = obj[prop];
            return val is null ? null : Convert.ToInt64(val, CultureInfo.InvariantCulture);
        }
        catch { return null; }
    }

    private static double? TryGetDouble(ManagementBaseObject obj, string prop)
    {
        try
        {
            var val = obj[prop];
            return val is null ? null : Convert.ToDouble(val, CultureInfo.InvariantCulture);
        }
        catch { return null; }
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern SafeFileHandle CreateFileW(
        string lpFileName,
        uint dwDesiredAccess,
        uint dwShareMode,
        IntPtr lpSecurityAttributes,
        uint dwCreationDisposition,
        uint dwFlagsAndAttributes,
        IntPtr hTemplateFile);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool DeviceIoControl(
        SafeFileHandle hDevice,
        uint dwIoControlCode,
        IntPtr lpInBuffer,
        uint nInBufferSize,
        IntPtr lpOutBuffer,
        uint nOutBufferSize,
        out uint lpBytesReturned,
        IntPtr lpOverlapped);

    [StructLayout(LayoutKind.Sequential)]
    private struct STORAGE_PROTOCOL_SPECIFIC_DATA
    {
        public uint ProtocolType;
        public uint DataType;
        public uint ProtocolDataRequestValue;
        public uint ProtocolDataRequestSubValue;
        public uint ProtocolDataOffset;
        public uint ProtocolDataLength;
        public uint FixedProtocolReturnData;
        public uint ProtocolDataRequestSubValue2;
        public uint ProtocolDataRequestSubValue3;
        public uint ProtocolDataRequestSubValue4;
    }

    private sealed record Win32DriveInfo(
        int DiskIndex,
        string DevicePath,
        string Model,
        string? SerialNumber,
        string? FirmwareVersion,
        string InterfaceType,
        string MediaType,
        long? CapacityBytes,
        string? PnpDeviceId);

    private sealed class MutableDiskState
    {
        public int DiskIndex { get; init; }
        public string DevicePath { get; init; } = string.Empty;
        public string Model { get; init; } = string.Empty;
        public string? SerialNumber { get; init; }
        public string? FirmwareVersion { get; init; }
        public string InterfaceType { get; init; } = "Unknown";
        public string MediaType { get; init; } = "Unknown";
        public long? CapacityBytes { get; init; }
        public string? PnpDeviceId { get; init; }
        public int? MsftHealthStatus { get; init; }

        public bool PredictFailure { get; set; }
        public long? ReallocatedSectorCount { get; set; }
        public long? CurrentPendingSectorCount { get; set; }
        public long? OfflineUncorrectableCount { get; set; }
        public long? ReallocatedEventCount { get; set; }
        public long? MediaAndDataIntegrityErrors { get; set; }

        public long? ReadErrorRateRaw { get; set; }
        public long? ReadErrorsTotal { get; set; }
        public long? ReadErrorsUncorrected { get; set; }
        public long? WriteErrorsTotal { get; set; }
        public long? WriteErrorsUncorrected { get; set; }
        public long? CrcErrorCount { get; set; }
        public double? ReadLatencyMaxMs { get; set; }
        public double? WriteLatencyMaxMs { get; set; }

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

        public string BitLockerStatus { get; set; } = "Unknown";
        public string? EncryptionMethod { get; set; }
        public bool SmartSupported { get; set; }
        public List<string> AccessLimitations { get; } = [];
        public List<string> Sources { get; } = [];
        public List<DiskSmartAttributeDto> RawSmartAttributes { get; set; } = [];
    }
}

public sealed record NvmeHealthLogData(
    int? CriticalWarning,
    double? TemperatureC,
    double? AvailableSparePercent,
    double? AvailableSpareThresholdPercent,
    double? PercentageUsed,
    long? TotalBytesRead,
    long? TotalBytesWritten,
    long? PowerCycles,
    long? PowerOnHours,
    long? UnsafeShutdowns,
    long? MediaAndDataIntegrityErrors);

/// <summary>
/// Motor determinístico de avaliação de saúde e predição de falha de discos físicos.
/// </summary>
public static class DiskHealthEvaluator
{
    public static DiskHealthSnapshotDto Evaluate(DiskHealthSnapshotDto snapshot)
    {
        ArgumentNullException.ThrowIfNull(snapshot);

        double? remainingLife = snapshot.WearPercentage.HasValue
            ? Math.Clamp(100.0 - snapshot.WearPercentage.Value, 0.0, 100.0)
            : snapshot.EstimatedRemainingLifePercent;

        var hasAnyTelemetry =
            snapshot.SmartSupported ||
            snapshot.PredictFailure ||
            snapshot.TemperatureC.HasValue ||
            snapshot.WearPercentage.HasValue ||
            snapshot.PowerOnHours.HasValue ||
            snapshot.ReallocatedSectorCount.HasValue ||
            snapshot.CurrentPendingSectorCount.HasValue ||
            snapshot.OfflineUncorrectableCount.HasValue ||
            snapshot.MediaAndDataIntegrityErrors.HasValue ||
            snapshot.ReadErrorsTotal.HasValue ||
            snapshot.ReadErrorsUncorrected.HasValue ||
            snapshot.WriteErrorsTotal.HasValue ||
            snapshot.WriteErrorsUncorrected.HasValue ||
            snapshot.AvailableSparePercent.HasValue ||
            snapshot.NvmeCriticalWarning.HasValue ||
            snapshot.RawSmartAttributes.Count > 0;

        if (!hasAnyTelemetry)
        {
            return snapshot with
            {
                HealthScore = 100,
                RiskLevel = DiskHealthRiskLevel.Unknown,
                EstimatedRemainingLifePercent = remainingLife,
                EstimatedFailureSummary = "Telemetria SMART indisponível para este disco (pode exigir privilégios de Administrador/Serviço Windows ou controlador sem suporte SMART)."
            };
        }

        var score = 100;
        var risk = DiskHealthRiskLevel.Healthy;
        var issues = new List<string>();

        // 1. Falha iminente sinalizada pelo SMART ou NVMe CriticalWarning (bits 0..4)
        var nvmeWarningActive = snapshot.NvmeCriticalWarning.HasValue && (snapshot.NvmeCriticalWarning.Value & 0x1F) > 0;
        var imminentFailure = snapshot.PredictFailure || nvmeWarningActive;
        if (imminentFailure)
        {
            score = Math.Min(score, 15);
            risk = MaxRisk(risk, DiskHealthRiskLevel.Critical);
            issues.Add("CRÍTICO: Falha iminente sinalizada pelo SMART/NVMe — faça backup e substitua o disco imediatamente.");
        }

        // 2. Bad blocks pendentes, setores incorrigíveis ou erros de mídia NVMe
        var pending = snapshot.CurrentPendingSectorCount ?? 0;
        var uncorrectable = snapshot.OfflineUncorrectableCount ?? 0;
        var mediaErrors = snapshot.MediaAndDataIntegrityErrors ?? 0;
        var severeBadBlocks = pending + uncorrectable + mediaErrors;
        if (severeBadBlocks > 0)
        {
            if (severeBadBlocks >= 5)
            {
                score -= 60;
                risk = MaxRisk(risk, DiskHealthRiskLevel.Critical);
            }
            else
            {
                score -= 35;
                risk = MaxRisk(risk, DiskHealthRiskLevel.Warning);
            }

            var parts = new List<string>();
            if (pending > 0) parts.Add($"{pending} setor(es) pendente(s)");
            if (uncorrectable > 0) parts.Add($"{uncorrectable} setor(es) incorrigível(is)");
            if (mediaErrors > 0) parts.Add($"{mediaErrors} erro(s) de mídia/integridade NVMe");
            issues.Add($"Bad blocks/erros de integridade detectados: {string.Join(", ", parts)}.");
        }

        // 3. Setores realocados (bad blocks já remapeados)
        var reallocated = snapshot.ReallocatedSectorCount ?? 0;
        if (reallocated > 0)
        {
            if (reallocated > 50)
            {
                score -= 70;
                risk = MaxRisk(risk, DiskHealthRiskLevel.Critical);
                issues.Add($"CRÍTICO: {reallocated} setores realocados (bad blocks) — alto risco de falha.");
            }
            else if (reallocated >= 11)
            {
                score -= 40;
                risk = MaxRisk(risk, DiskHealthRiskLevel.Warning);
                issues.Add($"Risco elevado: {reallocated} setores realocados (bad blocks) detectados.");
            }
            else
            {
                score -= 15;
                risk = MaxRisk(risk, DiskHealthRiskLevel.Attention);
                issues.Add($"Atenção: {reallocated} setor(es) realocado(s) (bad blocks) — acompanhe a evolução.");
            }
        }

        // 4. Erros de leitura/gravação não corrigidos
        var readUncorr = snapshot.ReadErrorsUncorrected ?? 0;
        var writeUncorr = snapshot.WriteErrorsUncorrected ?? 0;
        var totalUncorrIo = readUncorr + writeUncorr;
        if (totalUncorrIo > 0)
        {
            if (totalUncorrIo >= 10)
            {
                score -= 50;
                risk = MaxRisk(risk, DiskHealthRiskLevel.Critical);
            }
            else if (totalUncorrIo >= 3)
            {
                score -= 35;
                risk = MaxRisk(risk, DiskHealthRiskLevel.Warning);
            }
            else
            {
                score -= 25;
                risk = MaxRisk(risk, DiskHealthRiskLevel.Warning);
            }

            issues.Add($"Erros de leitura/gravação não corrigidos detectados (Leitura: {readUncorr}, Gravação: {writeUncorr}).");
        }

        // 5. Erros de comunicação / cabo SATA (CRC)
        var crcErrors = snapshot.CrcErrorCount ?? 0;
        if (crcErrors > 10)
        {
            score -= 10;
            risk = MaxRisk(risk, DiskHealthRiskLevel.Attention);
            issues.Add($"Erros de comunicação/cabo SATA (UltraDMA CRC: {crcErrors}) — verifique o cabo ou a porta.");
        }

        // 6. Desgaste de SSD / NVMe — padrão de mercado (CrystalDiskInfo / HDSentinel / Kingston SSD Manager):
        // a saúde máxima do disco nunca ultrapassa a vida útil restante (100% - desgaste).
        if (snapshot.WearPercentage.HasValue)
        {
            var wear = snapshot.WearPercentage.Value;
            var lifeCap = (int)Math.Clamp(Math.Round(100.0 - wear), 0, 100);
            score = Math.Min(score, lifeCap);

            if (wear >= 90)
            {
                score -= 20;
                risk = MaxRisk(risk, DiskHealthRiskLevel.Critical);
                issues.Add($"CRÍTICO: Desgaste do SSD/NVMe em {wear:F0}% (vida útil restante estimada: {remainingLife:F0}%) — planeje substituição imediata.");
            }
            else if (wear >= 75)
            {
                score -= 10;
                risk = MaxRisk(risk, DiskHealthRiskLevel.Warning);
                issues.Add($"Risco elevado: Desgaste do SSD/NVMe em {wear:F0}% (vida útil restante estimada: {remainingLife:F0}%).");
            }
            else if (wear >= 50)
            {
                risk = MaxRisk(risk, DiskHealthRiskLevel.Attention);
                issues.Add($"Atenção: Desgaste moderado do SSD/NVMe em {wear:F0}% (vida útil restante: {remainingLife:F0}%).");
            }
        }

        // 7. Espaço reserva NVMe abaixo ou igual ao limiar
        if (snapshot.AvailableSparePercent.HasValue &&
            snapshot.AvailableSpareThresholdPercent.HasValue &&
            snapshot.AvailableSpareThresholdPercent.Value > 0 &&
            snapshot.AvailableSparePercent.Value <= snapshot.AvailableSpareThresholdPercent.Value)
        {
            score = Math.Min(score, 20);
            risk = MaxRisk(risk, DiskHealthRiskLevel.Critical);
            issues.Add($"CRÍTICO: Espaço reserva NVMe esgotado ({snapshot.AvailableSparePercent.Value:F0}% <= limiar {snapshot.AvailableSpareThresholdPercent.Value:F0}%).");
        }

        // 8. Temperatura operacional
        if (snapshot.TemperatureC.HasValue)
        {
            var temp = snapshot.TemperatureC.Value;
            var isHdd = snapshot.MediaType.Equals("HDD", StringComparison.OrdinalIgnoreCase);

            if ((isHdd && temp >= 60) || (!isHdd && temp >= 75))
            {
                score -= 20;
                risk = MaxRisk(risk, DiskHealthRiskLevel.Warning);
                issues.Add($"Alerta térmico: Temperatura elevada do disco ({temp:F0}°C).");
            }
            else if ((isHdd && temp >= 50) || (!isHdd && temp >= 65))
            {
                score -= 10;
                risk = MaxRisk(risk, DiskHealthRiskLevel.Attention);
                issues.Add($"Atenção térmica: Temperatura acima do ideal ({temp:F0}°C).");
            }
        }

        score = Math.Clamp(score, 0, 100);
        if (imminentFailure)
        {
            score = Math.Min(score, 15);
        }

        var summary = issues.Count == 0
            ? "Disco saudável — nenhum sinal de bad blocks, desgaste crítico ou falha iminente."
            : string.Join(" ", issues);

        return snapshot with
        {
            HealthScore = score,
            RiskLevel = risk,
            EstimatedRemainingLifePercent = remainingLife,
            EstimatedFailureSummary = summary
        };
    }

    private static DiskHealthRiskLevel MaxRisk(DiskHealthRiskLevel a, DiskHealthRiskLevel b) =>
        (int)a >= (int)b ? a : b;
}
