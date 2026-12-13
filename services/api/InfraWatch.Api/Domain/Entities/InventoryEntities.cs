using System.ComponentModel.DataAnnotations;
using InfraWatch.Contracts.Enums;

namespace InfraWatch.Api.Domain.Entities;

public sealed class HardwareSnapshot : TenantEntityBase
{
    public Guid DeviceId { get; set; }
    public Guid SnapshotId { get; set; }
    public DateTimeOffset CollectedAtUtc { get; set; }

    [MaxLength(120)]
    public string? CollectionReason { get; set; }

    public bool IsPartial { get; set; }
    public int ComponentCount { get; set; }

    [MaxLength(128)]
    public string ContentHash { get; set; } = string.Empty;

    public Device? Device { get; set; }
    public ICollection<HardwareSnapshotItem> Items { get; set; } = new List<HardwareSnapshotItem>();
}

public sealed class HardwareSnapshotItem : TenantEntityBase
{
    public Guid HardwareSnapshotId { get; set; }
    public Guid DeviceId { get; set; }
    public HardwareComponentCategory Category { get; set; }

    [MaxLength(200)]
    public string ComponentKey { get; set; } = string.Empty;

    [MaxLength(240)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(160)]
    public string? Manufacturer { get; set; }

    [MaxLength(200)]
    public string? Model { get; set; }

    [MaxLength(160)]
    public string? SerialNumber { get; set; }

    [MaxLength(160)]
    public string? NormalizedSerial { get; set; }

    [MaxLength(120)]
    public string? PartNumber { get; set; }

    [MaxLength(120)]
    public string? SlotOrLocation { get; set; }

    [MaxLength(120)]
    public string? FirmwareVersion { get; set; }

    public long? CapacityBytes { get; set; }
    public int? SpeedMhz { get; set; }

    [MaxLength(80)]
    public string? InterfaceType { get; set; }

    [MaxLength(80)]
    public string? Status { get; set; }

    public string? AttributesJson { get; set; }

    public HardwareSnapshot? HardwareSnapshot { get; set; }
}

public sealed class SoftwareSnapshot : TenantEntityBase
{
    public Guid DeviceId { get; set; }
    public Guid SnapshotId { get; set; }
    public DateTimeOffset CollectedAtUtc { get; set; }
    public int SoftwareCount { get; set; }

    public Device? Device { get; set; }
    public ICollection<SoftwareInventoryItem> Items { get; set; } = new List<SoftwareInventoryItem>();
}

public sealed class SoftwareInventoryItem : TenantEntityBase
{
    public Guid SoftwareSnapshotId { get; set; }
    public Guid DeviceId { get; set; }

    [MaxLength(260)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(100)]
    public string? Version { get; set; }

    [MaxLength(200)]
    public string? Publisher { get; set; }

    public DateTimeOffset? InstalledAtUtc { get; set; }

    [MaxLength(500)]
    public string? InstallLocation { get; set; }

    [MaxLength(32)]
    public string? Architecture { get; set; }

    public long? EstimatedSizeKb { get; set; }
    public bool IsSystemComponent { get; set; }

    public SoftwareSnapshot? SoftwareSnapshot { get; set; }
}

public sealed class OfficialInventory : TenantEntityBase
{
    public Guid DeviceId { get; set; }
    public int CurrentVersion { get; set; } = 1;
    public Guid? ApprovedByUserId { get; set; }

    [MaxLength(160)]
    public string? ApprovedByName { get; set; }

    public DateTimeOffset ApprovedAtUtc { get; set; } = DateTimeOffset.UtcNow;

    [MaxLength(500)]
    public string? ApprovalNotes { get; set; }

    public string ComponentsJson { get; set; } = "[]";

    public Device? Device { get; set; }
    public ICollection<OfficialInventoryVersion> Versions { get; set; } = new List<OfficialInventoryVersion>();
}

public sealed class OfficialInventoryVersion : TenantEntityBase
{
    public Guid OfficialInventoryId { get; set; }
    public Guid DeviceId { get; set; }
    public int VersionNumber { get; set; }
    public Guid? ApprovedByUserId { get; set; }

    [MaxLength(160)]
    public string? ApprovedByName { get; set; }

    public DateTimeOffset ApprovedAtUtc { get; set; } = DateTimeOffset.UtcNow;
    public Guid? RelatedChangeId { get; set; }

    [MaxLength(120)]
    public string ChangeReason { get; set; } = "Inventário inicial aprovado";

    [MaxLength(1000)]
    public string? Justification { get; set; }

    public string ComponentsJson { get; set; } = "[]";

    public OfficialInventory? OfficialInventory { get; set; }
}

public sealed class ManualComponent : TenantEntityBase
{
    public Guid DeviceId { get; set; }
    public HardwareComponentCategory Category { get; set; }

    [MaxLength(200)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(160)]
    public string? Manufacturer { get; set; }

    [MaxLength(200)]
    public string? Model { get; set; }

    [MaxLength(160)]
    public string? SerialNumber { get; set; }

    [MaxLength(120)]
    public string? AssetTag { get; set; }

    [MaxLength(200)]
    public string? Specifications { get; set; }

    public DateTimeOffset? InstalledAtUtc { get; set; }
    public decimal? PurchaseCost { get; set; }

    [MaxLength(500)]
    public string? Notes { get; set; }

    public Guid? CreatedByUserId { get; set; }

    public Device? Device { get; set; }
}
