using System.Text.Json.Serialization;

namespace InfraWatch.Contracts.Enums;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum SensorCategory
{
    Cpu = 1,
    Memory = 2,
    Storage = 3,
    Gpu = 4,
    Network = 5,
    Motherboard = 6,
    Power = 7,
    Thermal = 8,
    Cooling = 9,
    Battery = 10,
    Ups = 11,
    OperatingSystem = 12,
    Security = 13,
    Virtualization = 14,
    Process = 15,
    Service = 16,
    Custom = 99
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum SensorType
{
    Temperature = 1,
    Load = 2,
    Voltage = 3,
    Current = 4,
    Power = 5,
    Frequency = 6,
    FanSpeed = 7,
    DataSize = 8,
    Throughput = 9,
    Latency = 10,
    Percentage = 11,
    Count = 12,
    Status = 13,
    Boolean = 14,
    Duration = 15,
    Health = 16,
    WearLevel = 17,
    ErrorCount = 18,
    Other = 99
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum SensorAvailabilityState
{
    Available = 1,
    Unavailable = 2,
    Unsupported = 3,
    InsufficientPermission = 4,
    ReadError = 5,
    InvalidReading = 6,
    StaleReading = 7
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum SensorQuality
{
    Good = 1,
    Uncertain = 2,
    Degraded = 3,
    Bad = 4,
    Simulated = 5,
    Unknown = 99
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum HardwareComponentCategory
{
    Cpu = 1,
    Motherboard = 2,
    MemoryModule = 3,
    StorageDrive = 4,
    Gpu = 5,
    NetworkAdapter = 6,
    Monitor = 7,
    Printer = 8,
    PciDevice = 9,
    UsbPeripheral = 10,
    Controller = 11,
    Battery = 12,
    Ups = 13,
    Bios = 14,
    Tpm = 15,
    Psu = 16,
    Chassis = 17,
    Cooler = 18,
    Fan = 19,
    Other = 99
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum HardwareChangeType
{
    Added = 1,
    Removed = 2,
    Replaced = 3,
    CapacityChanged = 4,
    ModelChanged = 5,
    SerialChanged = 6,
    SlotChanged = 7,
    FirmwareChanged = 8,
    BiosUpdated = 9,
    ConfigChanged = 10
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum HardwareChangeStatus
{
    Detected = 1,
    AwaitingConfirmation = 2,
    AwaitingAnalysis = 3,
    Investigating = 4,
    Approved = 5,
    Contested = 6,
    Resolved = 7,
    Cancelled = 8
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum HardwareChangeReason
{
    Upgrade = 1,
    DefectReplacement = 2,
    PreventiveMaintenance = 3,
    CorrectiveMaintenance = 4,
    Transfer = 5,
    Warranty = 6,
    AuthorizedRemoval = 7,
    UnauthorizedChange = 8,
    InventoryError = 9,
    Other = 99
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum AlertSeverity
{
    Info = 1,
    Attention = 2,
    Warning = 3,
    Critical = 4
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum AlertStatus
{
    Open = 1,
    Acknowledged = 2,
    Resolved = 3,
    Silenced = 4
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum MonitoringProfile
{
    Eco = 1,
    Standard = 2,
    Intensive = 3,
    Server = 4,
    Custom = 5
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum DeviceStatus
{
    Online = 1,
    Offline = 2,
    Warning = 3,
    Critical = 4,
    PendingApproval = 5
}
