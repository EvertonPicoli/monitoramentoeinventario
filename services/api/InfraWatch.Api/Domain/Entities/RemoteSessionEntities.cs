using System.ComponentModel.DataAnnotations;
using InfraWatch.Contracts.Remote;

namespace InfraWatch.Api.Domain.Entities;

public sealed class RemoteSession : TenantEntityBase
{
    public Guid DeviceId { get; set; }
    public Guid CompanyId { get; set; }
    public Guid InitiatedByUserId { get; set; }

    [MaxLength(160)]
    public string InitiatedByUserName { get; set; } = string.Empty;

    public RemoteSessionStatus Status { get; set; } = RemoteSessionStatus.Pending;
    public DateTimeOffset StartedAtUtc { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? EndedAtUtc { get; set; }

    [MaxLength(64)]
    public string? ClientIpAddress { get; set; }

    [MaxLength(512)]
    public string? EndReason { get; set; }

    public long FramesRelayed { get; set; }
    public long InputEventsRelayed { get; set; }

    public Device? Device { get; set; }
}
