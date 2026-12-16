using System.Text.Json.Serialization;

namespace InfraWatch.Contracts.Tickets;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum SupportTicketStatus
{
    Open = 1,
    InProgress = 2,
    WaitingUser = 3,
    Resolved = 4,
    Closed = 5
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum SupportTicketPriority
{
    Low = 1,
    Normal = 2,
    High = 3,
    Urgent = 4
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum TicketMessageSenderType
{
    EndUser = 1,
    Technician = 2,
    System = 3
}

public sealed record OpenSupportTicketRequest
{
    public string RequesterName { get; init; } = string.Empty;
    public string Subject { get; init; } = "Solicitação de Suporte";
    public string? InitialMessage { get; init; }
    public SupportTicketPriority Priority { get; init; } = SupportTicketPriority.Normal;
    public bool ForceNew { get; init; }
}

public sealed record SendTicketMessageRequest
{
    public string Body { get; init; } = string.Empty;
    public string? SenderName { get; init; }
}

public sealed record UpdateSupportTicketRequest
{
    public SupportTicketStatus? Status { get; init; }
    public SupportTicketPriority? Priority { get; init; }
}

public sealed record SupportTicketMessageDto
{
    public Guid Id { get; init; }
    public Guid TicketId { get; init; }
    public TicketMessageSenderType SenderType { get; init; }
    public string SenderName { get; init; } = string.Empty;
    public string Body { get; init; } = string.Empty;
    public DateTimeOffset SentAtUtc { get; init; }
}

public sealed record SupportTicketSummaryDto
{
    public Guid Id { get; init; }
    public string TicketNumber { get; init; } = string.Empty;
    public Guid DeviceId { get; init; }
    public string DeviceHostname { get; init; } = string.Empty;
    public Guid CompanyId { get; init; }
    public string? CompanyName { get; init; }
    public string RequesterName { get; init; } = string.Empty;
    public string Subject { get; init; } = string.Empty;
    public SupportTicketStatus Status { get; init; }
    public SupportTicketPriority Priority { get; init; }
    public string? AssignedToUserName { get; init; }
    public int UnreadForTechCount { get; init; }
    public int UnreadForUserCount { get; init; }
    public DateTimeOffset OpenedAtUtc { get; init; }
    public DateTimeOffset LastMessageAtUtc { get; init; }
    public DateTimeOffset? ClosedAtUtc { get; init; }
    public string? LastMessagePreview { get; init; }
}

public sealed record SupportTicketDetailDto
{
    public SupportTicketSummaryDto Ticket { get; init; } = new();
    public List<SupportTicketMessageDto> Messages { get; init; } = [];
}
