using System.ComponentModel.DataAnnotations;
using InfraWatch.Contracts.Rmm;

namespace InfraWatch.Api.Domain.Entities;

public sealed class RemoteCommandRecord : TenantEntityBase
{
    public Guid DeviceId { get; set; }

    public RemoteCommandType CommandType { get; set; }

    public string Payload { get; set; } = string.Empty;

    public int TimeoutSeconds { get; set; } = 120;

    public RemoteCommandStatus Status { get; set; } = RemoteCommandStatus.Pending;

    public int? ExitCode { get; set; }

    public string? StdOut { get; set; }

    public string? StdErr { get; set; }

    public Guid? RequestedByUserId { get; set; }

    [MaxLength(160)]
    public string? RequestedByName { get; set; }

    public DateTimeOffset? DispatchedAtUtc { get; set; }

    public DateTimeOffset? CompletedAtUtc { get; set; }

    public Device? Device { get; set; }
}

public sealed class ScriptTemplate : TenantEntityBase
{
    [MaxLength(160)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(500)]
    public string Description { get; set; } = string.Empty;

    [MaxLength(80)]
    public string Category { get; set; } = "Manutenção";

    [MaxLength(32)]
    public string ScriptType { get; set; } = "PowerShell";

    public string Content { get; set; } = string.Empty;

    public bool IsBuiltIn { get; set; }
}

public sealed class SoftwareCatalogItem : TenantEntityBase
{
    [MaxLength(160)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(200)]
    public string PackageId { get; set; } = string.Empty;

    [MaxLength(40)]
    public string Source { get; set; } = "winget";

    [MaxLength(80)]
    public string Category { get; set; } = "Utilitários";

    [MaxLength(500)]
    public string? Description { get; set; }

    public bool IsBuiltIn { get; set; }
}

public sealed class DiscoveredNetworkAsset : TenantEntityBase
{
    public Guid DeviceId { get; set; }

    public Guid CompanyId { get; set; }

    [MaxLength(64)]
    public string IpAddress { get; set; } = string.Empty;

    [MaxLength(200)]
    public string? Hostname { get; set; }

    [MaxLength(64)]
    public string? MacAddress { get; set; }

    [MaxLength(80)]
    public string AssetType { get; set; } = "Estação";

    [MaxLength(500)]
    public string OpenPorts { get; set; } = string.Empty;

    public bool IsOnline { get; set; }

    public int? LatencyMs { get; set; }

    public DateTimeOffset DiscoveredAtUtc { get; set; } = DateTimeOffset.UtcNow;

    public Device? Device { get; set; }
    public Company? Company { get; set; }
}

public sealed class DeviceLocalUser : TenantEntityBase
{
    public Guid DeviceId { get; set; }

    [MaxLength(128)]
    public string Username { get; set; } = string.Empty;

    [MaxLength(256)]
    public string? FullName { get; set; }

    [MaxLength(128)]
    public string? Sid { get; set; }

    public bool IsEnabled { get; set; }

    public bool IsAdmin { get; set; }

    public bool PasswordRequired { get; set; }

    [MaxLength(512)]
    public string? Description { get; set; }

    public DateTimeOffset LastSeenAtUtc { get; set; } = DateTimeOffset.UtcNow;

    public bool IsRemoved { get; set; }

    public DateTimeOffset? RemovedAtUtc { get; set; }

    public Device? Device { get; set; }
}
