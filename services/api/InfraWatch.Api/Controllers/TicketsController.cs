using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Hubs;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using InfraWatch.Contracts.Tickets;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1/tickets")]
[Authorize]
public sealed class TicketsController(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    IHubContext<TelemetryHub> hubContext,
    AuditService auditService) : ControllerBase
{
    private IQueryable<SupportTicket> ScopedTickets()
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.SupportTickets.AsQueryable();
        if (scopedCompanyId.HasValue)
            query = query.Where(t => t.CompanyId == scopedCompanyId.Value);
        return query;
    }

    [HttpGet]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<ActionResult<List<SupportTicketSummaryDto>>> List(
        [FromQuery] SupportTicketStatus? status,
        [FromQuery] Guid? companyId,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = ScopedTickets()
            .AsNoTracking()
            .Include(t => t.Device)
            .Include(t => t.Company)
            .AsQueryable();

        if (companyId.HasValue)
        {
            if (scopedCompanyId.HasValue && companyId.Value != scopedCompanyId.Value)
                return Ok(new List<SupportTicketSummaryDto>());

            query = query.Where(t => t.CompanyId == companyId.Value);
        }

        if (status.HasValue)
            query = query.Where(t => t.Status == status.Value);

        var rows = await query.ToListAsync(ct);

        var ordered = rows
            .OrderBy(t => IsActiveStatus(t.Status) ? 0 : 1)
            .ThenBy(t => t.Status)
            .ThenByDescending(t => t.LastMessageAtUtc)
            .Select(ToSummaryDto)
            .ToList();

        return Ok(ordered);
    }

    [HttpGet("{id:guid}")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<ActionResult<SupportTicketDetailDto>> GetById(Guid id, CancellationToken ct)
    {
        var ticket = await ScopedTickets()
            .Include(t => t.Device)
            .Include(t => t.Company)
            .FirstOrDefaultAsync(t => t.Id == id, ct)
            ?? throw new DomainException("TICKET_NOT_FOUND", "Chamado de suporte não encontrado.", StatusCodes.Status404NotFound);

        if (ticket.UnreadForTechCount > 0)
        {
            ticket.UnreadForTechCount = 0;
            await db.SaveChangesAsync(ct);
        }

        var messages = await db.SupportTicketMessages
            .AsNoTracking()
            .Where(m => m.TicketId == ticket.Id)
            .OrderBy(m => m.SentAtUtc)
            .ToListAsync(ct);

        return Ok(new SupportTicketDetailDto
        {
            Ticket = ToSummaryDto(ticket),
            Messages = messages.Select(ToMessageDto).ToList()
        });
    }

    [HttpPost("{id:guid}/messages")]
    [RequirePermission(Security.Permissions.AlertsManage)]
    public async Task<ActionResult<SupportTicketMessageDto>> SendMessage(
        Guid id,
        [FromBody] SendTicketMessageRequest request,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.Body))
            throw new DomainException("INVALID_MESSAGE", "A mensagem não pode estar vazia.", StatusCodes.Status400BadRequest);

        var ticket = await ScopedTickets()
            .FirstOrDefaultAsync(t => t.Id == id, ct)
            ?? throw new DomainException("TICKET_NOT_FOUND", "Chamado de suporte não encontrado.", StatusCodes.Status404NotFound);

        var now = DateTimeOffset.UtcNow;
        var body = Truncate(request.Body, 4000)!;
        var senderName = Truncate(tenantContext.UserName, 160)
                         ?? Truncate(request.SenderName, 160)
                         ?? "Técnico de Suporte";

        var message = new SupportTicketMessage
        {
            TenantId = ticket.TenantId,
            TicketId = ticket.Id,
            SenderType = TicketMessageSenderType.Technician,
            SenderUserId = tenantContext.UserId,
            SenderName = senderName,
            Body = body,
            SentAtUtc = now
        };

        db.SupportTicketMessages.Add(message);

        if (ticket.Status == SupportTicketStatus.Open)
            ticket.Status = SupportTicketStatus.InProgress;

        if (!ticket.AssignedToUserId.HasValue && tenantContext.UserId.HasValue)
            ticket.AssignedToUserId = tenantContext.UserId;

        if (string.IsNullOrWhiteSpace(ticket.AssignedToUserName))
            ticket.AssignedToUserName = senderName;

        ticket.UnreadForUserCount++;
        ticket.UnreadForTechCount = 0;
        ticket.LastMessageAtUtc = now;
        ticket.LastMessagePreview = Truncate(body, 280);

        await db.SaveChangesAsync(ct);

        var messageDto = ToMessageDto(message);
        await hubContext.Clients.Groups(TelemetryHub.GetTargetGroups(ticket.TenantId, ticket.CompanyId))
            .SendAsync("SupportTicketMessage", messageDto, ct);

        return Ok(messageDto);
    }

    [HttpPatch("{id:guid}")]
    [RequirePermission(Security.Permissions.AlertsManage)]
    public async Task<ActionResult<SupportTicketSummaryDto>> Update(
        Guid id,
        [FromBody] UpdateSupportTicketRequest request,
        CancellationToken ct)
    {
        var ticket = await ScopedTickets()
            .Include(t => t.Device)
            .Include(t => t.Company)
            .FirstOrDefaultAsync(t => t.Id == id, ct)
            ?? throw new DomainException("TICKET_NOT_FOUND", "Chamado de suporte não encontrado.", StatusCodes.Status404NotFound);

        var now = DateTimeOffset.UtcNow;
        var oldStatus = ticket.Status;
        var oldPriority = ticket.Priority;
        var actorName = Truncate(tenantContext.UserName, 160) ?? "Técnico de Suporte";
        var statusChanged = false;

        if (request.Status.HasValue && request.Status.Value != ticket.Status)
        {
            if (!Enum.IsDefined(request.Status.Value))
                throw new DomainException("INVALID_STATUS", "Status de chamado inválido.", StatusCodes.Status400BadRequest);

            ticket.Status = request.Status.Value;
            statusChanged = true;

            if (ticket.Status == SupportTicketStatus.Resolved || ticket.Status == SupportTicketStatus.Closed)
            {
                ticket.ClosedAtUtc = now;
            }
            else
            {
                ticket.ClosedAtUtc = null;
                if (ticket.Status == SupportTicketStatus.InProgress && !ticket.AssignedToUserId.HasValue && tenantContext.UserId.HasValue)
                {
                    ticket.AssignedToUserId = tenantContext.UserId;
                    ticket.AssignedToUserName ??= actorName;
                }
            }

            var systemBody = $"Status do chamado alterado de {FormatStatus(oldStatus)} para {FormatStatus(ticket.Status)} por {actorName}.";
            db.SupportTicketMessages.Add(new SupportTicketMessage
            {
                TenantId = ticket.TenantId,
                TicketId = ticket.Id,
                SenderType = TicketMessageSenderType.System,
                SenderUserId = tenantContext.UserId,
                SenderName = "InfraWatch Suporte",
                Body = systemBody,
                SentAtUtc = now
            });

            ticket.LastMessageAtUtc = now;
            ticket.LastMessagePreview = Truncate(systemBody, 280);
            ticket.UnreadForUserCount++;
        }

        if (request.Priority.HasValue && request.Priority.Value != ticket.Priority)
        {
            if (!Enum.IsDefined(request.Priority.Value))
                throw new DomainException("INVALID_PRIORITY", "Prioridade de chamado inválida.", StatusCodes.Status400BadRequest);

            ticket.Priority = request.Priority.Value;
        }

        await db.SaveChangesAsync(ct);

        await auditService.RecordAsync(
            "SUPPORT_TICKET_UPDATED",
            nameof(SupportTicket),
            ticket.Id.ToString(),
            new
            {
                ticket.TicketNumber,
                OldStatus = oldStatus,
                NewStatus = ticket.Status,
                OldPriority = oldPriority,
                NewPriority = ticket.Priority,
                StatusChanged = statusChanged
            },
            tenantIdOverride: ticket.TenantId,
            ct: ct);

        var summaryDto = ToSummaryDto(ticket);
        await hubContext.Clients.Groups(TelemetryHub.GetTargetGroups(ticket.TenantId, ticket.CompanyId))
            .SendAsync("SupportTicketUpdated", summaryDto, ct);

        return Ok(summaryDto);
    }

    private static bool IsActiveStatus(SupportTicketStatus status) =>
        status is SupportTicketStatus.Open or SupportTicketStatus.InProgress or SupportTicketStatus.WaitingUser;

    private static string FormatStatus(SupportTicketStatus status) => status switch
    {
        SupportTicketStatus.Open => "Aberto",
        SupportTicketStatus.InProgress => "Em Atendimento",
        SupportTicketStatus.WaitingUser => "Aguardando Usuário",
        SupportTicketStatus.Resolved => "Resolvido",
        SupportTicketStatus.Closed => "Encerrado",
        _ => status.ToString()
    };

    private static string? Truncate(string? value, int maxLength)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var trimmed = value.Trim();
        return trimmed.Length > maxLength ? trimmed[..maxLength] : trimmed;
    }

    private static SupportTicketSummaryDto ToSummaryDto(SupportTicket ticket) => new()
    {
        Id = ticket.Id,
        TicketNumber = ticket.TicketNumber,
        DeviceId = ticket.DeviceId,
        DeviceHostname = !string.IsNullOrWhiteSpace(ticket.Device?.DisplayName)
            ? ticket.Device.DisplayName
            : (ticket.Device?.Hostname ?? string.Empty),
        CompanyId = ticket.CompanyId,
        CompanyName = ticket.Company?.Name,
        RequesterName = ticket.RequesterName,
        Subject = ticket.Subject,
        Status = ticket.Status,
        Priority = ticket.Priority,
        AssignedToUserName = ticket.AssignedToUserName,
        UnreadForTechCount = ticket.UnreadForTechCount,
        UnreadForUserCount = ticket.UnreadForUserCount,
        OpenedAtUtc = ticket.OpenedAtUtc,
        LastMessageAtUtc = ticket.LastMessageAtUtc,
        ClosedAtUtc = ticket.ClosedAtUtc,
        LastMessagePreview = ticket.LastMessagePreview
    };

    private static SupportTicketMessageDto ToMessageDto(SupportTicketMessage message) => new()
    {
        Id = message.Id,
        TicketId = message.TicketId,
        SenderType = message.SenderType,
        SenderName = message.SenderName,
        Body = message.Body,
        SentAtUtc = message.SentAtUtc
    };
}
