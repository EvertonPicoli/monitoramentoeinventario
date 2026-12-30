using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Hubs;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using InfraWatch.Contracts.Remote;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1/remote")]
[Authorize]
public sealed class RemoteAccessController(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    IRemoteSessionRegistry registry,
    IHubContext<RemoteAccessHub> hubContext,
    AuditService auditService,
    ILogger<RemoteAccessController> logger) : ControllerBase
{
    private IQueryable<Device> ScopedDevices()
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.Devices.AsQueryable();
        if (scopedCompanyId.HasValue)
            query = query.Where(d => d.CompanyId == scopedCompanyId.Value);
        return query;
    }

    private IQueryable<RemoteSession> ScopedSessions()
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.RemoteSessions.AsQueryable();
        if (scopedCompanyId.HasValue)
            query = query.Where(s => s.CompanyId == scopedCompanyId.Value);
        return query;
    }

    [HttpGet("devices/{deviceId:guid}/status")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    [ProducesResponseType(typeof(RemoteDeviceAvailabilityDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<RemoteDeviceAvailabilityDto>> GetDeviceStatus(Guid deviceId, CancellationToken ct)
    {
        var device = await ScopedDevices()
            .AsNoTracking()
            .Where(d => d.Id == deviceId)
            .Select(d => new { d.Id, d.TenantId, d.CompanyId })
            .FirstOrDefaultAsync(ct);

        if (device is null)
            return NotFound(new { code = "DEVICE_NOT_FOUND", message = "Equipamento não encontrado no escopo atual." });

        var isOnline = registry.TryGetAgent(deviceId, out var agent) &&
                       agent is not null &&
                       agent.TenantId == device.TenantId;

        var activeCount = registry.CountActiveSessionsForDevice(deviceId);

        return Ok(new RemoteDeviceAvailabilityDto(
            DeviceId: deviceId,
            IsRemoteOnline: isOnline,
            ConnectedAtUtc: isOnline ? agent!.ConnectedAtUtc : null,
            ActiveSessionsCount: activeCount));
    }

    [HttpGet("online-devices")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    [ProducesResponseType(typeof(Guid[]), StatusCodes.Status200OK)]
    public ActionResult<Guid[]> GetOnlineDevices()
    {
        var agents = registry.GetOnlineAgents(
            tenantContext.TenantId,
            tenantContext.GetScopedCompanyId(),
            tenantContext.BypassTenantFilter);

        var deviceIds = agents
            .Select(a => a.DeviceId)
            .Distinct()
            .ToArray();

        return Ok(deviceIds);
    }

    [HttpGet("sessions")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    [ProducesResponseType(typeof(RemoteSessionSummaryDto[]), StatusCodes.Status200OK)]
    public async Task<ActionResult<RemoteSessionSummaryDto[]>> GetSessions(
        [FromQuery] Guid? deviceId = null,
        [FromQuery] int limit = 50,
        CancellationToken ct = default)
    {
        limit = Math.Clamp(limit, 1, 200);

        var query = ScopedSessions().AsNoTracking();
        if (deviceId.HasValue)
            query = query.Where(s => s.DeviceId == deviceId.Value);

        var rows = await query
            .OrderByDescending(s => s.StartedAtUtc)
            .Take(limit)
            .Select(s => new
            {
                s.Id,
                s.DeviceId,
                DeviceHostname = s.Device != null ? (s.Device.DisplayName != null && s.Device.DisplayName != "" ? s.Device.DisplayName : s.Device.Hostname) : string.Empty,
                s.InitiatedByUserId,
                s.InitiatedByUserName,
                s.Status,
                s.StartedAtUtc,
                s.EndedAtUtc,
                s.ClientIpAddress,
                s.EndReason,
                s.FramesRelayed,
                s.InputEventsRelayed
            })
            .ToListAsync(ct);

        var result = rows.Select(s =>
        {
            var frames = s.FramesRelayed;
            var inputs = s.InputEventsRelayed;
            if (s.Status == RemoteSessionStatus.Active &&
                registry.TryGetSession(s.Id, out var active) &&
                active is not null)
            {
                frames = Math.Max(frames, active.FramesRelayed);
                inputs = Math.Max(inputs, active.InputEventsRelayed);
            }

            return new RemoteSessionSummaryDto(
                Id: s.Id,
                DeviceId: s.DeviceId,
                DeviceHostname: s.DeviceHostname,
                InitiatedByUserId: s.InitiatedByUserId,
                InitiatedByUserName: s.InitiatedByUserName,
                Status: s.Status,
                StartedAtUtc: s.StartedAtUtc,
                EndedAtUtc: s.EndedAtUtc,
                ClientIpAddress: s.ClientIpAddress,
                EndReason: s.EndReason,
                FramesRelayed: frames,
                InputEventsRelayed: inputs);
        }).ToArray();

        return Ok(result);
    }

    [HttpPost("sessions/{sessionId:guid}/terminate")]
    [RequirePermission(Security.Permissions.RemoteConnect)]
    [ProducesResponseType(typeof(RemoteSessionSummaryDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<RemoteSessionSummaryDto>> TerminateSession(Guid sessionId, CancellationToken ct)
    {
        var session = await ScopedSessions()
            .Include(s => s.Device)
            .FirstOrDefaultAsync(s => s.Id == sessionId, ct);

        if (session is null)
            return NotFound(new { code = "SESSION_NOT_FOUND", message = "Sessão de acesso remoto não encontrada." });

        const string endReason = "Sessão encerrada administrativamente via API.";

        if (registry.TryRemoveSession(sessionId, out var active) && active is not null)
        {
            try
            {
                await hubContext.Clients.Client(active.AgentConnectionId)
                    .SendAsync("StopRemoteCapture", sessionId, ct);
            }
            catch (Exception ex)
            {
                logger.LogDebug(ex, "Falha ao enviar StopRemoteCapture para agente na sessão {SessionId}.", sessionId);
            }

            try
            {
                await hubContext.Clients.Client(active.TechnicianConnectionId)
                    .SendAsync("SessionEnded", sessionId, endReason, ct);
            }
            catch (Exception ex)
            {
                logger.LogDebug(ex, "Falha ao enviar SessionEnded para técnico na sessão {SessionId}.", sessionId);
            }

            session.FramesRelayed = Math.Max(session.FramesRelayed, active.FramesRelayed);
            session.InputEventsRelayed = Math.Max(session.InputEventsRelayed, active.InputEventsRelayed);
        }

        if (session.Status is RemoteSessionStatus.Active or RemoteSessionStatus.Pending)
        {
            session.Status = RemoteSessionStatus.Ended;
            session.EndedAtUtc = DateTimeOffset.UtcNow;
            session.EndReason = endReason;

            await db.SaveChangesAsync(ct);

            await auditService.RecordAsync(
                action: "RemoteAccessEnded",
                entityType: nameof(RemoteSession),
                entityId: session.Id.ToString(),
                details: new
                {
                    session.Id,
                    session.DeviceId,
                    DeviceHostname = session.Device != null ? (string.IsNullOrWhiteSpace(session.Device.DisplayName) ? session.Device.Hostname : session.Device.DisplayName) : null,
                    Reason = endReason,
                    session.FramesRelayed,
                    session.InputEventsRelayed
                },
                tenantIdOverride: session.TenantId,
                ct: ct);
        }

        return Ok(new RemoteSessionSummaryDto(
            Id: session.Id,
            DeviceId: session.DeviceId,
            DeviceHostname: session.Device?.Hostname ?? string.Empty,
            InitiatedByUserId: session.InitiatedByUserId,
            InitiatedByUserName: session.InitiatedByUserName,
            Status: session.Status,
            StartedAtUtc: session.StartedAtUtc,
            EndedAtUtc: session.EndedAtUtc,
            ClientIpAddress: session.ClientIpAddress,
            EndReason: session.EndReason,
            FramesRelayed: session.FramesRelayed,
            InputEventsRelayed: session.InputEventsRelayed));
    }
}
