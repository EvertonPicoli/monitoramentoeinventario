using System.Globalization;
using System.Management;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Text;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Agent.Core.Models;
using InfraWatch.Agent.Core.Normalization;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;
using Microsoft.Extensions.Logging;
using Microsoft.Win32;

namespace InfraWatch.Agent.Collectors.Inventory;

[SupportedOSPlatform("windows")]
public sealed class WmiInventoryCollector : IInventoryCollector
{
    private readonly ILogger<WmiInventoryCollector> _logger;

    public WmiInventoryCollector(ILogger<WmiInventoryCollector> logger)
    {
        _logger = logger;
    }

    public Task<HardwareInventoryResult> CollectAsync(CancellationToken cancellationToken = default)
    {
        var collectedAt = DateTimeOffset.UtcNow;
        var components = new List<HardwareComponentDto>();
        var warnings = new List<string>();
        var isPartial = false;

        string? hostname = Environment.MachineName;
        string? domainOrWorkgroup = null;
        string? manufacturer = null;
        string? model = null;
        string? serialNumber = null;
        string? biosUuid = null;
        string? biosVersion = null;
        string? osCaption = RuntimeInformation.OSDescription;
        string? osVersion = Environment.OSVersion.Version.ToString();
        string? osBuild = null;
        var isServer = false;

        // 1. ComputerSystem
        ExecuteWmiQuery(
            @"root\cimv2",
            "SELECT Name, Domain, Manufacturer, Model, TotalPhysicalMemory, PartOfDomain FROM Win32_ComputerSystem",
            obj =>
            {
                hostname = GetString(obj, "Name") ?? hostname;
                domainOrWorkgroup = GetString(obj, "Domain");
                manufacturer = SensorNormalization.NormalizeText(GetString(obj, "Manufacturer"));
                model = SensorNormalization.NormalizeText(GetString(obj, "Model"));
            },
            "Win32_ComputerSystem",
            warnings,
            ref isPartial);

        // 2. ComputerSystemProduct (BIOS UUID)
        ExecuteWmiQuery(
            @"root\cimv2",
            "SELECT UUID, IdentifyingNumber, Vendor, Name FROM Win32_ComputerSystemProduct",
            obj =>
            {
                biosUuid = SensorNormalization.NormalizeSerialNumber(GetString(obj, "UUID"));
                serialNumber ??= SensorNormalization.NormalizeSerialNumber(GetString(obj, "IdentifyingNumber"));
            },
            "Win32_ComputerSystemProduct",
            warnings,
            ref isPartial);

        // 3. OperatingSystem
        ExecuteWmiQuery(
            @"root\cimv2",
            "SELECT Caption, Version, BuildNumber, ProductType, OSArchitecture FROM Win32_OperatingSystem",
            obj =>
            {
                osCaption = GetString(obj, "Caption") ?? osCaption;
                osVersion = GetString(obj, "Version") ?? osVersion;
                osBuild = GetString(obj, "BuildNumber");
                var productType = GetInt(obj, "ProductType");
                // ProductType: 1 = Workstation, 2 = Domain Controller, 3 = Server
                isServer = productType is 2 or 3;
            },
            "Win32_OperatingSystem",
            warnings,
            ref isPartial);

        // 4. BaseBoard
        ExecuteWmiQuery(
            @"root\cimv2",
            "SELECT Manufacturer, Product, SerialNumber, Version FROM Win32_BaseBoard",
            obj =>
            {
                var boardManuf = SensorNormalization.NormalizeText(GetString(obj, "Manufacturer"));
                var boardModel = SensorNormalization.NormalizeText(GetString(obj, "Product"));
                var boardSerial = SensorNormalization.NormalizeSerialNumber(GetString(obj, "SerialNumber"));
                var boardVersion = SensorNormalization.NormalizeText(GetString(obj, "Version"));

                components.Add(new HardwareComponentDto
                {
                    Category = HardwareComponentCategory.Motherboard,
                    ComponentKey = SensorNormalization.BuildComponentKey(HardwareComponentCategory.Motherboard, "baseboard", boardSerial, boardModel),
                    Name = $"{boardManuf ?? "Unknown"} {boardModel ?? "Motherboard"}".Trim(),
                    Manufacturer = boardManuf,
                    Model = boardModel,
                    SerialNumber = boardSerial,
                    FirmwareVersion = boardVersion,
                    SlotOrLocation = "BaseBoard",
                    Status = "OK"
                });
            },
            "Win32_BaseBoard",
            warnings,
            ref isPartial);

        // 5. BIOS / UEFI
        ExecuteWmiQuery(
            @"root\cimv2",
            "SELECT Manufacturer, SMBIOSBIOSVersion, SerialNumber, ReleaseDate, Version FROM Win32_BIOS",
            obj =>
            {
                var biosManuf = SensorNormalization.NormalizeText(GetString(obj, "Manufacturer"));
                biosVersion = SensorNormalization.NormalizeText(GetString(obj, "SMBIOSBIOSVersion"))
                              ?? SensorNormalization.NormalizeText(GetString(obj, "Version"));
                var biosSerial = SensorNormalization.NormalizeSerialNumber(GetString(obj, "SerialNumber"));
                serialNumber ??= biosSerial;

                var attrs = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                var releaseDate = GetString(obj, "ReleaseDate");
                if (!string.IsNullOrWhiteSpace(releaseDate))
                {
                    attrs["releaseDate"] = releaseDate;
                }

                var secureBoot = ReadSecureBootState();
                if (secureBoot.HasValue)
                {
                    attrs["secureBootEnabled"] = secureBoot.Value ? "true" : "false";
                }

                components.Add(new HardwareComponentDto
                {
                    Category = HardwareComponentCategory.Bios,
                    ComponentKey = SensorNormalization.BuildComponentKey(HardwareComponentCategory.Bios, "bios", biosSerial, biosVersion),
                    Name = $"BIOS/UEFI {biosVersion ?? "Unknown"}",
                    Manufacturer = biosManuf,
                    Model = biosVersion,
                    SerialNumber = biosSerial,
                    FirmwareVersion = biosVersion,
                    SlotOrLocation = "BIOS",
                    Status = "OK",
                    Attributes = attrs
                });
            },
            "Win32_BIOS",
            warnings,
            ref isPartial);

        // 6. Processor (CPU)
        ExecuteWmiQuery(
            @"root\cimv2",
            "SELECT Name, Manufacturer, SocketDesignation, NumberOfCores, NumberOfLogicalProcessors, MaxClockSpeed, L2CacheSize, L3CacheSize, ProcessorId, DeviceID FROM Win32_Processor",
            obj =>
            {
                var cpuName = SensorNormalization.NormalizeText(GetString(obj, "Name")) ?? "Unknown CPU";
                var cpuManuf = SensorNormalization.NormalizeText(GetString(obj, "Manufacturer"));
                var socket = SensorNormalization.NormalizeText(GetString(obj, "SocketDesignation")) ?? GetString(obj, "DeviceID");
                var processorId = SensorNormalization.NormalizeSerialNumber(GetString(obj, "ProcessorId"));
                var maxClock = GetInt(obj, "MaxClockSpeed");

                var attrs = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                AddIfPresent(attrs, "cores", GetInt(obj, "NumberOfCores")?.ToString(CultureInfo.InvariantCulture));
                AddIfPresent(attrs, "logicalProcessors", GetInt(obj, "NumberOfLogicalProcessors")?.ToString(CultureInfo.InvariantCulture));
                AddIfPresent(attrs, "l2CacheKb", GetInt(obj, "L2CacheSize")?.ToString(CultureInfo.InvariantCulture));
                AddIfPresent(attrs, "l3CacheKb", GetInt(obj, "L3CacheSize")?.ToString(CultureInfo.InvariantCulture));
                AddIfPresent(attrs, "socket", socket);

                components.Add(new HardwareComponentDto
                {
                    Category = HardwareComponentCategory.Cpu,
                    ComponentKey = SensorNormalization.BuildComponentKey(HardwareComponentCategory.Cpu, socket, processorId, cpuName),
                    Name = cpuName,
                    Manufacturer = cpuManuf,
                    Model = cpuName,
                    SerialNumber = processorId,
                    SlotOrLocation = socket,
                    SpeedMhz = maxClock,
                    Status = "OK",
                    Attributes = attrs
                });
            },
            "Win32_Processor",
            warnings,
            ref isPartial);

        // 7. PhysicalMemory (módulo a módulo)
        ExecuteWmiQuery(
            @"root\cimv2",
            "SELECT DeviceLocator, BankLabel, Manufacturer, PartNumber, SerialNumber, Capacity, Speed, ConfiguredClockSpeed, SMBIOSMemoryType, MemoryType, FormFactor FROM Win32_PhysicalMemory",
            obj =>
            {
                var locator = SensorNormalization.NormalizeText(GetString(obj, "DeviceLocator"))
                              ?? SensorNormalization.NormalizeText(GetString(obj, "BankLabel"))
                              ?? "DIMM";
                var memManuf = SensorNormalization.NormalizeText(GetString(obj, "Manufacturer"));
                var partNumber = SensorNormalization.NormalizeText(GetString(obj, "PartNumber"));
                var memSerial = SensorNormalization.NormalizeSerialNumber(GetString(obj, "SerialNumber"));
                var capacity = GetLong(obj, "Capacity");
                var speed = GetInt(obj, "ConfiguredClockSpeed") ?? GetInt(obj, "Speed");
                var ddrType = ResolveMemoryType(GetInt(obj, "SMBIOSMemoryType") ?? GetInt(obj, "MemoryType"));

                var attrs = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                AddIfPresent(attrs, "ddrType", ddrType);
                AddIfPresent(attrs, "bankLabel", SensorNormalization.NormalizeText(GetString(obj, "BankLabel")));
                AddIfPresent(attrs, "formFactor", GetInt(obj, "FormFactor")?.ToString(CultureInfo.InvariantCulture));

                var sizeGb = capacity.HasValue ? $"{Math.Round(capacity.Value / (1024d * 1024d * 1024d), 1)} GB" : "RAM";
                components.Add(new HardwareComponentDto
                {
                    Category = HardwareComponentCategory.MemoryModule,
                    ComponentKey = SensorNormalization.BuildComponentKey(HardwareComponentCategory.MemoryModule, locator, memSerial, $"{partNumber}_{capacity}"),
                    Name = $"{sizeGb} {ddrType} ({locator})".Trim(),
                    Manufacturer = memManuf,
                    Model = partNumber ?? ddrType,
                    PartNumber = partNumber,
                    SerialNumber = memSerial,
                    SlotOrLocation = locator,
                    CapacityBytes = capacity,
                    SpeedMhz = speed,
                    InterfaceType = ddrType,
                    Status = "OK",
                    Attributes = attrs
                });
            },
            "Win32_PhysicalMemory",
            warnings,
            ref isPartial);

        // 8. VideoController (GPU)
        var gpuIdx = 0;
        ExecuteWmiQuery(
            @"root\cimv2",
            "SELECT Name, AdapterCompatibility, DriverVersion, DriverDate, AdapterRAM, PNPDeviceID, VideoProcessor, Status FROM Win32_VideoController",
            obj =>
            {
                gpuIdx++;
                var gpuName = SensorNormalization.NormalizeText(GetString(obj, "Name")) ?? $"GPU {gpuIdx}";
                var gpuManuf = SensorNormalization.NormalizeText(GetString(obj, "AdapterCompatibility"));
                var driverVersion = SensorNormalization.NormalizeText(GetString(obj, "DriverVersion"));
                var pnpId = SensorNormalization.NormalizeText(GetString(obj, "PNPDeviceID"));
                var vram = GetLong(obj, "AdapterRAM");

                var attrs = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                AddIfPresent(attrs, "driverVersion", driverVersion);
                AddIfPresent(attrs, "driverDate", GetString(obj, "DriverDate"));
                AddIfPresent(attrs, "videoProcessor", SensorNormalization.NormalizeText(GetString(obj, "VideoProcessor")));
                AddIfPresent(attrs, "pnpDeviceId", pnpId);

                components.Add(new HardwareComponentDto
                {
                    Category = HardwareComponentCategory.Gpu,
                    ComponentKey = SensorNormalization.BuildComponentKey(HardwareComponentCategory.Gpu, $"gpu_{gpuIdx}", pnpId, gpuName),
                    Name = gpuName,
                    Manufacturer = gpuManuf,
                    Model = gpuName,
                    FirmwareVersion = driverVersion,
                    CapacityBytes = vram,
                    SlotOrLocation = $"GPU-{gpuIdx}",
                    Status = GetString(obj, "Status") ?? "OK",
                    Attributes = attrs
                });
            },
            "Win32_VideoController",
            warnings,
            ref isPartial);

        // 9. DiskDrive + SMART WMI status + Volumes
        var smartByInstance = CollectSmartPredictStatus(warnings, ref isPartial);
        var volumesSummary = CollectLogicalVolumesSummary(warnings, ref isPartial);

        ExecuteWmiQuery(
            @"root\cimv2",
            "SELECT DeviceID, Model, Manufacturer, SerialNumber, FirmwareRevision, Size, InterfaceType, MediaType, Partitions, Status, PNPDeviceID FROM Win32_DiskDrive",
            obj =>
            {
                var deviceId = GetString(obj, "DeviceID") ?? "DISK";
                var diskModel = SensorNormalization.NormalizeText(GetString(obj, "Model")) ?? "Storage Drive";
                var diskManuf = SensorNormalization.NormalizeText(GetString(obj, "Manufacturer"));
                var diskSerial = SensorNormalization.NormalizeSerialNumber(GetString(obj, "SerialNumber"));
                var firmware = SensorNormalization.NormalizeText(GetString(obj, "FirmwareRevision"));
                var size = GetLong(obj, "Size");
                var iface = SensorNormalization.NormalizeText(GetString(obj, "InterfaceType"));
                var pnp = GetString(obj, "PNPDeviceID") ?? string.Empty;

                var attrs = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                AddIfPresent(attrs, "mediaType", SensorNormalization.NormalizeText(GetString(obj, "MediaType")));
                AddIfPresent(attrs, "partitions", GetInt(obj, "Partitions")?.ToString(CultureInfo.InvariantCulture));
                AddIfPresent(attrs, "pnpDeviceId", pnp);

                var smartMatch = smartByInstance.FirstOrDefault(kv =>
                    !string.IsNullOrEmpty(pnp) && kv.Key.Contains(pnp, StringComparison.OrdinalIgnoreCase));
                if (!string.IsNullOrEmpty(smartMatch.Key))
                {
                    attrs["smartPredictFailure"] = smartMatch.Value ? "true" : "false";
                }

                if (!string.IsNullOrWhiteSpace(volumesSummary))
                {
                    attrs["volumesSummary"] = volumesSummary;
                }

                components.Add(new HardwareComponentDto
                {
                    Category = HardwareComponentCategory.StorageDrive,
                    ComponentKey = SensorNormalization.BuildComponentKey(HardwareComponentCategory.StorageDrive, deviceId, diskSerial, diskModel),
                    Name = diskModel,
                    Manufacturer = diskManuf,
                    Model = diskModel,
                    SerialNumber = diskSerial,
                    FirmwareVersion = firmware,
                    SlotOrLocation = deviceId,
                    CapacityBytes = size,
                    InterfaceType = iface,
                    Status = GetString(obj, "Status") ?? "OK",
                    Attributes = attrs
                });
            },
            "Win32_DiskDrive",
            warnings,
            ref isPartial);

        // 10. Network Adapters (MAC, IPv4, IPv6, Gateway, DNS, Link Speed)
        string? primaryIp = null;
        string? primaryMac = null;
        CollectNetworkAdapters(components, ref primaryIp, ref primaryMac, warnings, ref isPartial);

        // 11. Monitors (root\wmi WmiMonitorID)
        var monIdx = 0;
        ExecuteWmiQuery(
            @"root\wmi",
            "SELECT ManufacturerName, UserFriendlyName, SerialNumberID, InstanceName FROM WmiMonitorID",
            obj =>
            {
                monIdx++;
                var monManuf = DecodeWmiCharArray(obj["ManufacturerName"]);
                var monName = DecodeWmiCharArray(obj["UserFriendlyName"]) ?? $"Monitor {monIdx}";
                var monSerial = SensorNormalization.NormalizeSerialNumber(DecodeWmiCharArray(obj["SerialNumberID"]));
                var instance = GetString(obj, "InstanceName") ?? $"MON-{monIdx}";

                components.Add(new HardwareComponentDto
                {
                    Category = HardwareComponentCategory.Monitor,
                    ComponentKey = SensorNormalization.BuildComponentKey(HardwareComponentCategory.Monitor, instance, monSerial, monName),
                    Name = monName,
                    Manufacturer = monManuf,
                    Model = monName,
                    SerialNumber = monSerial,
                    SlotOrLocation = $"DISPLAY-{monIdx}",
                    Status = "OK"
                });
            },
            "WmiMonitorID",
            warnings,
            ref isPartial);

        // 12. Printers
        ExecuteWmiQuery(
            @"root\cimv2",
            "SELECT Name, DriverName, PortName, Default, Local, Network, WorkOffline FROM Win32_Printer",
            obj =>
            {
                var printerName = SensorNormalization.NormalizeText(GetString(obj, "Name"));
                if (printerName is null) return;

                var port = SensorNormalization.NormalizeText(GetString(obj, "PortName"));
                var attrs = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                AddIfPresent(attrs, "driverName", SensorNormalization.NormalizeText(GetString(obj, "DriverName")));
                AddIfPresent(attrs, "portName", port);
                AddIfPresent(attrs, "isDefault", GetBool(obj, "Default")?.ToString());
                AddIfPresent(attrs, "isNetwork", GetBool(obj, "Network")?.ToString());

                components.Add(new HardwareComponentDto
                {
                    Category = HardwareComponentCategory.Printer,
                    ComponentKey = SensorNormalization.BuildComponentKey(HardwareComponentCategory.Printer, port, null, printerName),
                    Name = printerName,
                    Model = printerName,
                    SlotOrLocation = port,
                    Status = GetBool(obj, "WorkOffline") == true ? "Offline" : "OK",
                    Attributes = attrs
                });
            },
            "Win32_Printer",
            warnings,
            ref isPartial);

        // 13. Battery
        ExecuteWmiQuery(
            @"root\cimv2",
            "SELECT Name, DeviceID, EstimatedChargeRemaining, BatteryStatus, DesignVoltage, Status FROM Win32_Battery",
            obj =>
            {
                var batName = SensorNormalization.NormalizeText(GetString(obj, "Name")) ?? "Battery";
                var batId = GetString(obj, "DeviceID") ?? "BAT0";
                var attrs = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                AddIfPresent(attrs, "estimatedChargePercent", GetInt(obj, "EstimatedChargeRemaining")?.ToString(CultureInfo.InvariantCulture));
                AddIfPresent(attrs, "batteryStatusCode", GetInt(obj, "BatteryStatus")?.ToString(CultureInfo.InvariantCulture));
                AddIfPresent(attrs, "designVoltageMv", GetInt(obj, "DesignVoltage")?.ToString(CultureInfo.InvariantCulture));

                components.Add(new HardwareComponentDto
                {
                    Category = HardwareComponentCategory.Battery,
                    ComponentKey = SensorNormalization.BuildComponentKey(HardwareComponentCategory.Battery, batId, null, batName),
                    Name = batName,
                    Model = batName,
                    SlotOrLocation = batId,
                    Status = GetString(obj, "Status") ?? "OK",
                    Attributes = attrs
                });
            },
            "Win32_Battery",
            warnings,
            ref isPartial);

        // 14. TPM
        ExecuteWmiQuery(
            @"root\cimv2\Security\MicrosoftTpm",
            "SELECT SpecVersion, ManufacturerVersion, IsActivated_InitialValue, IsEnabled_InitialValue FROM Win32_Tpm",
            obj =>
            {
                var specVersion = SensorNormalization.NormalizeText(GetString(obj, "SpecVersion"));
                var manufVersion = SensorNormalization.NormalizeText(GetString(obj, "ManufacturerVersion"));
                var attrs = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                AddIfPresent(attrs, "specVersion", specVersion);
                AddIfPresent(attrs, "isActivated", GetBool(obj, "IsActivated_InitialValue")?.ToString());
                AddIfPresent(attrs, "isEnabled", GetBool(obj, "IsEnabled_InitialValue")?.ToString());

                components.Add(new HardwareComponentDto
                {
                    Category = HardwareComponentCategory.Tpm,
                    ComponentKey = SensorNormalization.BuildComponentKey(HardwareComponentCategory.Tpm, "tpm0", null, specVersion ?? "tpm"),
                    Name = $"TPM {specVersion ?? string.Empty}".Trim(),
                    FirmwareVersion = manufVersion,
                    SlotOrLocation = "TPM0",
                    Status = GetBool(obj, "IsEnabled_InitialValue") == true ? "Enabled" : "Disabled",
                    Attributes = attrs
                });
            },
            "Win32_Tpm",
            warnings,
            ref isPartial);

        var fqdn = BuildFqdn(hostname, domainOrWorkgroup);
        var fingerprint = SensorNormalization.ComputeMachineFingerprint(biosUuid, serialNumber, primaryMac, hostname);

        return Task.FromResult(new HardwareInventoryResult
        {
            CollectedAtUtc = collectedAt,
            Hostname = hostname,
            Fqdn = fqdn,
            DomainOrWorkgroup = domainOrWorkgroup,
            OperatingSystem = osCaption,
            OsVersion = osVersion,
            OsBuild = osBuild,
            Architecture = RuntimeInformation.OSArchitecture.ToString(),
            IsServer = isServer,
            Manufacturer = manufacturer,
            Model = model,
            SerialNumber = serialNumber,
            BiosUuid = biosUuid,
            BiosVersion = biosVersion,
            PrimaryIpAddress = primaryIp,
            PrimaryMacAddress = primaryMac,
            MachineFingerprint = fingerprint,
            Components = components,
            Warnings = warnings,
            IsPartial = isPartial
        });
    }

    private void CollectNetworkAdapters(
        List<HardwareComponentDto> components,
        ref string? primaryIp,
        ref string? primaryMac,
        List<string> warnings,
        ref bool isPartial)
    {
        try
        {
            var interfaces = NetworkInterface.GetAllNetworkInterfaces()
                .Where(ni => ni.NetworkInterfaceType != NetworkInterfaceType.Loopback &&
                             ni.NetworkInterfaceType != NetworkInterfaceType.Tunnel)
                .ToList();

            foreach (var ni in interfaces)
            {
                var macBytes = ni.GetPhysicalAddress().GetAddressBytes();
                var mac = macBytes.Length > 0
                    ? string.Join(":", macBytes.Select(b => b.ToString("X2", CultureInfo.InvariantCulture)))
                    : null;

                var ipProps = ni.GetIPProperties();
                var ipv4List = ipProps.UnicastAddresses
                    .Where(a => a.Address.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(a.Address))
                    .Select(a => a.Address.ToString())
                    .ToList();
                var ipv6List = ipProps.UnicastAddresses
                    .Where(a => a.Address.AddressFamily == AddressFamily.InterNetworkV6 && !a.Address.IsIPv6LinkLocal)
                    .Select(a => a.Address.ToString())
                    .ToList();
                var gateways = ipProps.GatewayAddresses
                    .Select(g => g.Address.ToString())
                    .ToList();
                var dnsServers = ipProps.DnsAddresses
                    .Select(d => d.ToString())
                    .ToList();

                if (primaryIp is null && ni.OperationalStatus == OperationalStatus.Up && ipv4List.Count > 0)
                {
                    primaryIp = ipv4List[0];
                    primaryMac = mac;
                }

                var attrs = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
                {
                    ["operationalStatus"] = ni.OperationalStatus.ToString(),
                    ["interfaceType"] = ni.NetworkInterfaceType.ToString()
                };

                if (mac is not null) attrs["macAddress"] = mac;
                if (ipv4List.Count > 0) attrs["ipv4"] = string.Join(", ", ipv4List);
                if (ipv6List.Count > 0) attrs["ipv6"] = string.Join(", ", ipv6List);
                if (gateways.Count > 0) attrs["gateways"] = string.Join(", ", gateways);
                if (dnsServers.Count > 0) attrs["dnsServers"] = string.Join(", ", dnsServers);
                if (ni.Speed > 0) attrs["linkSpeedMbps"] = (ni.Speed / 1_000_000).ToString(CultureInfo.InvariantCulture);

                components.Add(new HardwareComponentDto
                {
                    Category = HardwareComponentCategory.NetworkAdapter,
                    ComponentKey = SensorNormalization.BuildComponentKey(HardwareComponentCategory.NetworkAdapter, ni.Name, mac, ni.Description),
                    Name = ni.Name,
                    Model = ni.Description,
                    SerialNumber = mac,
                    SlotOrLocation = ni.Name,
                    InterfaceType = ni.NetworkInterfaceType.ToString(),
                    SpeedMhz = ni.Speed > 0 ? (int)Math.Min(int.MaxValue, ni.Speed / 1_000_000) : null,
                    Status = ni.OperationalStatus.ToString(),
                    Attributes = attrs
                });
            }
        }
        catch (Exception ex)
        {
            isPartial = true;
            warnings.Add($"Falha ao coletar adaptadores de rede: {ex.Message}");
            _logger.LogWarning(ex, "Erro ao coletar adaptadores de rede.");
        }
    }

    private Dictionary<string, bool> CollectSmartPredictStatus(List<string> warnings, ref bool isPartial)
    {
        var result = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
        try
        {
            var scope = new ManagementScope(@"root\wmi");
            scope.Connect();
            using var searcher = new ManagementObjectSearcher(
                scope,
                new ObjectQuery("SELECT InstanceName, PredictFailure FROM MSStorageDriver_FailurePredictStatus"));
            using var collection = searcher.Get();
            foreach (var obj in collection)
            {
                using (obj)
                {
                    var instance = GetString(obj, "InstanceName");
                    var predict = GetBool(obj, "PredictFailure");
                    if (!string.IsNullOrWhiteSpace(instance) && predict.HasValue)
                    {
                        result[instance] = predict.Value;
                    }
                }
            }
        }
        catch (ManagementException ex) when (ex.ErrorCode is ManagementStatus.NotSupported or ManagementStatus.InvalidClass or ManagementStatus.InvalidNamespace)
        {
            // Normal em sistemas com discos NVMe (que usam NVMe IOCTL / MSFT_StorageReliabilityCounter em vez da classe ATA legada)
        }
        catch (Exception ex)
        {
            isPartial = true;
            warnings.Add($"WMI 'MSStorageDriver_FailurePredictStatus' (root\\wmi) indisponível: {ex.Message}");
            _logger.LogDebug(ex, "Falha ao consultar MSStorageDriver_FailurePredictStatus");
        }

        return result;
    }

    private string? CollectLogicalVolumesSummary(List<string> warnings, ref bool isPartial)
    {
        var entries = new List<string>();
        ExecuteWmiQuery(
            @"root\cimv2",
            "SELECT DeviceID, FileSystem, Size, FreeSpace FROM Win32_LogicalDisk WHERE DriveType = 3",
            obj =>
            {
                var drive = GetString(obj, "DeviceID");
                var fs = GetString(obj, "FileSystem") ?? "Unknown";
                var size = GetLong(obj, "Size");
                var free = GetLong(obj, "FreeSpace");
                if (!string.IsNullOrWhiteSpace(drive) && size.HasValue && size.Value > 0)
                {
                    var totalGb = Math.Round(size.Value / (1024d * 1024d * 1024d), 1);
                    var freeGb = free.HasValue ? Math.Round(free.Value / (1024d * 1024d * 1024d), 1) : 0;
                    entries.Add($"{drive} ({fs} {freeGb}/{totalGb}GB free)");
                }
            },
            "Win32_LogicalDisk",
            warnings,
            ref isPartial);

        return entries.Count > 0 ? string.Join("; ", entries) : null;
    }

    private void ExecuteWmiQuery(
        string scopePath,
        string query,
        Action<ManagementBaseObject> onObject,
        string className,
        List<string> warnings,
        ref bool isPartial)
    {
        try
        {
            var scope = new ManagementScope(scopePath);
            scope.Connect();
            using var searcher = new ManagementObjectSearcher(scope, new ObjectQuery(query));
            searcher.Options.Timeout = TimeSpan.FromSeconds(10);
            using var collection = searcher.Get();

            foreach (var obj in collection)
            {
                using (obj)
                {
                    onObject(obj);
                }
            }
        }
        catch (Exception ex)
        {
            isPartial = true;
            warnings.Add($"WMI '{className}' ({scopePath}) indisponível: {ex.Message}");
            _logger.LogDebug(ex, "Falha controlada na consulta WMI {ClassName}", className);
        }
    }

    private static bool? ReadSecureBootState()
    {
        try
        {
            using var key = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Control\SecureBoot\State", writable: false);
            var value = key?.GetValue("UEFISecureBootEnabled");
            if (value is int intVal)
            {
                return intVal == 1;
            }
        }
        catch
        {
            // Ignora ausência ou permissão
        }
        return null;
    }

    private static string ResolveMemoryType(int? code) => code switch
    {
        20 => "DDR",
        21 => "DDR2",
        24 => "DDR3",
        26 => "DDR4",
        30 => "LPDDR4",
        34 => "DDR5",
        35 => "LPDDR5",
        _ => "RAM"
    };

    private static string? DecodeWmiCharArray(object? raw)
    {
        if (raw is ushort[] codes)
        {
            var sb = new StringBuilder();
            foreach (var c in codes)
            {
                if (c == 0) break;
                sb.Append((char)c);
            }
            return SensorNormalization.NormalizeText(sb.ToString());
        }
        return null;
    }

    private static string? BuildFqdn(string? hostname, string? domain)
    {
        if (string.IsNullOrWhiteSpace(hostname)) return null;
        if (string.IsNullOrWhiteSpace(domain) || domain.Equals("WORKGROUP", StringComparison.OrdinalIgnoreCase))
        {
            return hostname;
        }
        return hostname.Contains('.') ? hostname : $"{hostname}.{domain}";
    }

    private static string? GetString(ManagementBaseObject obj, string property)
    {
        try { return obj[property]?.ToString(); }
        catch { return null; }
    }

    private static int? GetInt(ManagementBaseObject obj, string property)
    {
        try
        {
            var val = obj[property];
            return val is null ? null : Convert.ToInt32(val, CultureInfo.InvariantCulture);
        }
        catch { return null; }
    }

    private static long? GetLong(ManagementBaseObject obj, string property)
    {
        try
        {
            var val = obj[property];
            return val is null ? null : Convert.ToInt64(val, CultureInfo.InvariantCulture);
        }
        catch { return null; }
    }

    private static bool? GetBool(ManagementBaseObject obj, string property)
    {
        try
        {
            var val = obj[property];
            return val is null ? null : Convert.ToBoolean(val, CultureInfo.InvariantCulture);
        }
        catch { return null; }
    }

    private static void AddIfPresent(Dictionary<string, string> dict, string key, string? value)
    {
        if (!string.IsNullOrWhiteSpace(value))
        {
            dict[key] = value;
        }
    }
}
