using System.Text.Json;
using System.Text.Json.Serialization;
using InfraWatch.Contracts.Tickets;

namespace InfraWatch.Agent.Core.Models;

public static class SupportTicketPipeProtocol
{
    public const string PipeName = "InfraWatch_Agent_TicketPipe";

    public const string ActionOpen = "open";
    public const string ActionGetActive = "get-active";
    public const string ActionGetDetail = "get-detail";
    public const string ActionSendMessage = "send-message";

    public static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Converters = { new JsonStringEnumConverter() }
    };
}

public sealed record SupportTicketPipeRequest
{
    public string Action { get; init; } = string.Empty;
    public Guid? TicketId { get; init; }
    public OpenSupportTicketRequest? OpenRequest { get; init; }
    public SendTicketMessageRequest? MessageRequest { get; init; }
}

public sealed record SupportTicketPipeResponse
{
    public bool Success { get; init; }
    public string? Error { get; init; }
    public SupportTicketDetailDto? Detail { get; init; }
    public SupportTicketMessageDto? Message { get; init; }
}
