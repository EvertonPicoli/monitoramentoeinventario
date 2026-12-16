using System.Net;
using System.Text;
using System.Text.Json;
using InfraWatch.Agent.Core.Configuration;
using InfraWatch.Agent.Core.Models;
using InfraWatch.Agent.Transport.Http;
using InfraWatch.Contracts.Tickets;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit;

namespace InfraWatch.Agent.Tests;

public sealed class SupportTicketTransportTests
{
    private static AgentIdentity CreateIdentity(string serverUrl = "https://infrawatch.local") => new()
    {
        AgentId = Guid.NewGuid(),
        InstallationId = Guid.NewGuid(),
        DeviceId = Guid.NewGuid(),
        TenantId = Guid.NewGuid(),
        Credential = "agent-secret-token",
        ServerUrl = serverUrl
    };

    [Fact]
    public async Task OpenAndSendSupportTicket_ShouldUseIdentityServerUrlAndHeaders()
    {
        var ticketId = Guid.NewGuid();
        var identity = CreateIdentity("https://custom-tenant.infrawatch.local:8443");
        var capturedRequests = new List<HttpRequestMessage>();

        var handler = new RecordingHandler(req =>
        {
            capturedRequests.Add(req);

            if (req.Method == HttpMethod.Post && req.RequestUri!.AbsolutePath == "/api/v1/agents/tickets/open")
            {
                var dto = new SupportTicketDetailDto
                {
                    Ticket = new SupportTicketSummaryDto
                    {
                        Id = ticketId,
                        TicketNumber = "CH-0001",
                        DeviceId = identity.DeviceId,
                        RequesterName = "maria.silva",
                        Subject = "Atendimento via Área de Trabalho",
                        Status = SupportTicketStatus.Open
                    },
                    Messages = []
                };
                return JsonOk(dto);
            }

            if (req.Method == HttpMethod.Get && req.RequestUri!.AbsolutePath == $"/api/v1/agents/tickets/{ticketId:D}/messages")
            {
                var dto = new SupportTicketDetailDto
                {
                    Ticket = new SupportTicketSummaryDto
                    {
                        Id = ticketId,
                        TicketNumber = "CH-0001",
                        Status = SupportTicketStatus.InProgress,
                        AssignedToUserName = "Carlos Suporte"
                    },
                    Messages =
                    [
                        new SupportTicketMessageDto
                        {
                            Id = Guid.NewGuid(),
                            TicketId = ticketId,
                            SenderType = TicketMessageSenderType.Technician,
                            SenderName = "Carlos Suporte",
                            Body = "Olá! Como posso ajudar?",
                            SentAtUtc = DateTimeOffset.UtcNow
                        }
                    ]
                };
                return JsonOk(dto);
            }

            if (req.Method == HttpMethod.Post && req.RequestUri!.AbsolutePath == $"/api/v1/agents/tickets/{ticketId:D}/messages")
            {
                var msg = new SupportTicketMessageDto
                {
                    Id = Guid.NewGuid(),
                    TicketId = ticketId,
                    SenderType = TicketMessageSenderType.EndUser,
                    SenderName = "maria.silva",
                    Body = "Preciso de ajuda com a impressora.",
                    SentAtUtc = DateTimeOffset.UtcNow
                };
                return JsonOk(msg);
            }

            return new HttpResponseMessage(HttpStatusCode.NotFound);
        });

        using var httpClient = new HttpClient(handler);
        var opts = Options.Create(new AgentOptions
        {
            ServerUrl = "https://fallback.invalid",
            MaxRetryAttempts = 1
        });

        var transport = new HttpAgentTransport(httpClient, opts, NullLogger<HttpAgentTransport>.Instance);

        var opened = await transport.OpenSupportTicketAsync(identity, new OpenSupportTicketRequest
        {
            RequesterName = "maria.silva",
            Subject = "Atendimento via Área de Trabalho"
        });
        Assert.Equal("CH-0001", opened.Ticket.TicketNumber);

        var sent = await transport.SendSupportTicketMessageAsync(identity, ticketId, new SendTicketMessageRequest
        {
            Body = "Preciso de ajuda com a impressora.",
            SenderName = "maria.silva"
        });
        Assert.Equal(TicketMessageSenderType.EndUser, sent.SenderType);

        var detail = await transport.GetSupportTicketDetailAsync(identity, ticketId);
        Assert.Equal("Carlos Suporte", detail.Ticket.AssignedToUserName);
        Assert.Single(detail.Messages);

        Assert.Equal(3, capturedRequests.Count);
        foreach (var req in capturedRequests)
        {
            Assert.Equal("custom-tenant.infrawatch.local", req.RequestUri!.Host);
            Assert.Equal(8443, req.RequestUri.Port);
            Assert.Equal(identity.DeviceId.ToString("D"), req.Headers.GetValues(HttpAgentTransport.AgentIdHeader).Single());
            Assert.Equal(identity.Credential, req.Headers.GetValues(HttpAgentTransport.AgentCredentialHeader).Single());
        }
    }

    [Theory]
    [InlineData(HttpStatusCode.NoContent)]
    [InlineData(HttpStatusCode.NotFound)]
    public async Task GetActiveSupportTicketAsync_ShouldReturnNullOn204Or404(HttpStatusCode statusCode)
    {
        var identity = CreateIdentity();
        var handler = new RecordingHandler(_ => new HttpResponseMessage(statusCode));

        using var httpClient = new HttpClient(handler);
        var opts = Options.Create(new AgentOptions { MaxRetryAttempts = 1 });
        var transport = new HttpAgentTransport(httpClient, opts, NullLogger<HttpAgentTransport>.Instance);

        var active = await transport.GetActiveSupportTicketAsync(identity);
        Assert.Null(active);
    }

    private static HttpResponseMessage JsonOk<T>(T value) =>
        new(HttpStatusCode.OK)
        {
            Content = new StringContent(
                JsonSerializer.Serialize(value, SupportTicketPipeProtocol.JsonOptions),
                Encoding.UTF8,
                "application/json")
        };

    private sealed class RecordingHandler(Func<HttpRequestMessage, HttpResponseMessage> responder) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(responder(request));
    }
}
