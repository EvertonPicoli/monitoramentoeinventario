using System.Text.Json.Serialization;

namespace InfraWatch.Contracts.Rmm;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum RemoteCommandType
{
    PowerShell = 1,
    Cmd = 2,
    PowerRestart = 3,
    PowerShutdown = 4,
    PowerLogoff = 5,
    WingetListUpgrades = 6,
    WingetUpgrade = 7,
    WingetInstall = 8,
    WingetUninstall = 9,
    NetworkDiscovery = 10,
    WakeOnLan = 11,
    WindowsUpdateScan = 12,
    WindowsUpdateInstall = 13,
    ApplySiteBlockPolicy = 14,
    SelfUpdateAgent = 15
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum RemoteCommandStatus
{
    Pending = 1,
    Running = 2,
    Succeeded = 3,
    Failed = 4,
    TimedOut = 5
}

public sealed record RemoteCommandDispatchDto(
    Guid CommandId,
    Guid DeviceId,
    RemoteCommandType CommandType,
    string Payload,
    int TimeoutSeconds = 120,
    DateTimeOffset CreatedAtUtc = default
);

public sealed record RemoteCommandResultDto(
    Guid CommandId,
    Guid DeviceId,
    RemoteCommandStatus Status,
    int ExitCode,
    string StdOut,
    string StdErr,
    DateTimeOffset CompletedAtUtc
);

public sealed record PendingPatchDto(
    string Id,
    string Name,
    string Source,
    string? CurrentVersion,
    string? AvailableVersion,
    string? Severity,
    bool IsOsUpdate
);

public sealed record DiscoveredNetworkAssetDto(
    string IpAddress,
    string? Hostname,
    string? MacAddress,
    string AssetType,
    string OpenPorts,
    bool IsOnline,
    int? LatencyMs
);

public sealed record SiteBlockPolicyDto(
    Guid CompanyId,
    bool Enabled,
    List<string> BlockedDomains,
    DateTimeOffset? UpdatedAtUtc
);

public sealed record ScriptTemplateDto(
    Guid Id,
    string Name,
    string Description,
    string Category,
    string ScriptType,
    string Content,
    bool IsBuiltIn
);

public sealed record SoftwareCatalogItemDto(
    Guid Id,
    string Name,
    string PackageId,
    string Source,
    string Category,
    string? Description,
    bool IsBuiltIn
);
