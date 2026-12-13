using System.ComponentModel.DataAnnotations;
using InfraWatch.Contracts.Enums;

namespace InfraWatch.Api.Domain.Entities;

public sealed class InventoryChange : TenantEntityBase
{
    public Guid DeviceId { get; set; }
    public Guid? HardwareSnapshotId { get; set; }
    public HardwareChangeStatus Status { get; set; } = HardwareChangeStatus.Detected;
    public HardwareChangeReason? Reason { get; set; }

    [MaxLength(300)]
    public string Summary { get; set; } = string.Empty;

    public double ConfidenceScore { get; set; } = 0.85;
    public int ConfirmationCount { get; set; } = 1;
    public int RequiredConfirmations { get; set; } = 1;
    public DateTimeOffset DetectedAtUtc { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset LastObservedAtUtc { get; set; } = DateTimeOffset.UtcNow;

    [MaxLength(128)]
    public string Fingerprint { get; set; } = string.Empty;

    [MaxLength(160)]
    public string? ResponsiblePerson { get; set; }

    [MaxLength(1000)]
    public string? Justification { get; set; }

    public Guid? ReviewedByUserId { get; set; }

    [MaxLength(160)]
    public string? ReviewedByName { get; set; }

    public DateTimeOffset? ReviewedAtUtc { get; set; }
    public int Version { get; set; } = 1;

    public Device? Device { get; set; }
    public ICollection<InventoryChangeItem> Items { get; set; } = new List<InventoryChangeItem>();
    public ICollection<InventoryApproval> Approvals { get; set; } = new List<InventoryApproval>();
}

public sealed class InventoryChangeItem : TenantEntityBase
{
    public Guid InventoryChangeId { get; set; }
    public HardwareComponentCategory Category { get; set; }
    public HardwareChangeType ChangeType { get; set; }

    [MaxLength(200)]
    public string ComponentKey { get; set; } = string.Empty;

    [MaxLength(240)]
    public string ComponentName { get; set; } = string.Empty;

    public string? PreviousValueJson { get; set; }
    public string? NewValueJson { get; set; }

    [MaxLength(500)]
    public string Description { get; set; } = string.Empty;

    public double ConfidenceScore { get; set; } = 0.85;

    public InventoryChange? InventoryChange { get; set; }
}

public sealed class InventoryApproval : TenantEntityBase
{
    public Guid InventoryChangeId { get; set; }
    public Guid DeviceId { get; set; }

    [MaxLength(40)]
    public string Decision { get; set; } = string.Empty; // Approved | Contested | Investigating

    public HardwareChangeReason Reason { get; set; }

    [MaxLength(1000)]
    public string Justification { get; set; } = string.Empty;

    [MaxLength(160)]
    public string ResponsiblePerson { get; set; } = string.Empty;

    public Guid ApprovedByUserId { get; set; }

    [MaxLength(160)]
    public string ApprovedByName { get; set; } = string.Empty;

    public DateTimeOffset DecidedAtUtc { get; set; } = DateTimeOffset.UtcNow;

    public InventoryChange? InventoryChange { get; set; }
}
