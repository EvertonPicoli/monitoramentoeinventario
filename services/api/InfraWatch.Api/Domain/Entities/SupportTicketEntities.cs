using System.ComponentModel.DataAnnotations;
using InfraWatch.Contracts.Tickets;

namespace InfraWatch.Api.Domain.Entities;

public sealed class SupportTicket : TenantEntityBase
{
    [MaxLength(32)]
    public string TicketNumber { get; set; } = string.Empty;

    public Guid DeviceId { get; set; }
    public Guid CompanyId { get; set; }

    [MaxLength(160)]
    public string RequesterName { get; set; } = string.Empty;

    [MaxLength(240)]
    public string Subject { get; set; } = string.Empty;

    public SupportTicketStatus Status { get; set; } = SupportTicketStatus.Open;
    public SupportTicketPriority Priority { get; set; } = SupportTicketPriority.Normal;

    public Guid? AssignedToUserId { get; set; }

    [MaxLength(160)]
    public string? AssignedToUserName { get; set; }

    public int UnreadForTechCount { get; set; }
    public int UnreadForUserCount { get; set; }

    public DateTimeOffset OpenedAtUtc { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset LastMessageAtUtc { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? ClosedAtUtc { get; set; }

    [MaxLength(300)]
    public string? LastMessagePreview { get; set; }

    public Device? Device { get; set; }
    public Company? Company { get; set; }
    public ICollection<SupportTicketMessage> Messages { get; set; } = new List<SupportTicketMessage>();
}

public sealed class SupportTicketMessage : TenantEntityBase
{
    public Guid TicketId { get; set; }
    public TicketMessageSenderType SenderType { get; set; } = TicketMessageSenderType.EndUser;
    public Guid? SenderUserId { get; set; }

    [MaxLength(160)]
    public string SenderName { get; set; } = string.Empty;

    [MaxLength(4000)]
    public string Body { get; set; } = string.Empty;

    public DateTimeOffset SentAtUtc { get; set; } = DateTimeOffset.UtcNow;

    public SupportTicket? Ticket { get; set; }
}
