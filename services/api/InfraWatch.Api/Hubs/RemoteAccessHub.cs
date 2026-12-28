using System.Security.Claims;
using System.Text.Json;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using InfraWatch.Contracts.Remote;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Hubs;

public sealed class RemoteAccessHub(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    AgentAuthService agentAuthService,
    IRemoteSessionRegistry registry,
    IConfiguration configuration,
    ILogger<RemoteAccessHub> logger) : Hub
{
    private const string RoleKey = "Role";
    private const string RoleAgent = "Agent";
    private const string RoleUser = "User";
    private const string DeviceIdKey = "DeviceId";
    private const string TenantIdKey = "TenantId";
    private const string CompanyIdKey = "CompanyId";

    public override async Task OnConnectedAsync()
    {
        var httpContext = Context.GetHttpContext();
        var agentIdHeader = httpContext?.Request.Headers["X-Agent-Id"].FirstOrDefault();
        var agentCredentialHeader = httpContext?.Request.Headers["X-Agent-Credential"].FirstOrDefault();

        if (!string.IsNullOrWhiteSpace(agentIdHeader) || !string.IsNullOrWhiteSpace(agentCredentialHeader))
        {
            var authenticated = await agentAuthService.AuthenticateAgentAsync(agentIdHeader, agentCredentialHeader);
            if (authenticated is null)
            {
                logger.LogWarning("Conexão de agente rejeitada no RemoteAccessHub (ConnectionId={ConnectionId}).", Context.ConnectionId);
                Context.Abort();
                return;
            }

            string? hostname;
            using (tenantContext.BeginBypassScope())
            {
                hostname = await db.Devices
                    .IgnoreQueryFilters()
                    .AsNoTracking()
                    .Where(d => d.Id == authenticated.DeviceId && d.TenantId == authenticated.TenantId)
                    .Select(d => d.Hostname)
                    .FirstOrDefaultAsync();
            }

            if (string.IsNullOrWhiteSpace(hostname))
            {
                logger.LogWarning("Dispositivo {DeviceId} não encontrado para agente autenticado no RemoteAccessHub.", authenticated.DeviceId);
                Context.Abort();
                return;
            }

            registry.RegisterAgent(new ConnectedRemoteAgent(
                Context.ConnectionId,
                authenticated.DeviceId,
                authenticated.TenantId,
                authenticated.CompanyId,
                hostname,
                DateTimeOffset.UtcNow));

            Context.Items[RoleKey] = RoleAgent;
            Context.Items[DeviceIdKey] = authenticated.DeviceId;
            Context.Items[TenantIdKey] = authenticated.TenantId;
            Context.Items[CompanyIdKey] = authenticated.CompanyId;

            logger.LogInformation("Agente conectado ao canal de acesso remoto: DeviceId={DeviceId}, Hostname={Hostname}, ConnectionId={ConnectionId}.",
                authenticated.DeviceId, hostname, Context.ConnectionId);

            await base.OnConnectedAsync();
            return;
        }

        if (Context.User?.Identity?.IsAuthenticated == true)
        {
            Context.Items[RoleKey] = RoleUser;
            await base.OnConnectedAsync();
            return;
        }

        logger.LogWarning("Conexão não autenticada rejeitada no RemoteAccessHub (ConnectionId={ConnectionId}).", Context.ConnectionId);
        Context.Abort();
    }

    public async Task<RemoteSessionStartResultDto> StartSession(Guid deviceId, RemoteStreamSettingsDto? settings = null)
    {
        if (!IsUser() || Context.User?.Identity?.IsAuthenticated != true)
            throw new HubException("Autenticação de usuário obrigatória para iniciar sessão remota.");

        var isSuperAdmin = string.Equals(Context.User.FindFirstValue("is_super_admin"), "true", StringComparison.OrdinalIgnoreCase);
        var hasPermission = isSuperAdmin || Context.User.FindAll("perm")
            .Any(c => string.Equals(c.Value, Security.Permissions.RemoteConnect, StringComparison.OrdinalIgnoreCase));

        if (!hasPermission)
            throw new HubException("Permissão 'remote.connect' necessária para iniciar acesso remoto.");

        var userTenantClaim = Context.User.FindFirstValue("tenant_id");
        var userCompanyClaim = Context.User.FindFirstValue("company_id");
        var userIdClaim = Context.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? Context.User.FindFirstValue("sub");
        var userName = Context.User.FindFirstValue(ClaimTypes.Name) ?? Context.User.FindFirstValue("name") ?? "Usuário";

        Guid? jwtTenantId = Guid.TryParse(userTenantClaim, out var tid) ? tid : null;
        Guid? jwtCompanyId = Guid.TryParse(userCompanyClaim, out var cid) ? cid : null;
        var userId = Guid.TryParse(userIdClaim, out var uid) ? uid : Guid.Empty;

        if (!isSuperAdmin && !jwtTenantId.HasValue)
            throw new HubException("Tenant inválido no token de autenticação.");

        Device? device;
        using (isSuperAdmin ? tenantContext.BeginBypassScope() : tenantContext.BeginTenantScope(jwtTenantId!.Value))
        {
            device = await db.Devices
                .AsNoTracking()
                .FirstOrDefaultAsync(d => d.Id == deviceId);
        }

        if (device is null || (!isSuperAdmin && jwtCompanyId.HasValue && device.CompanyId != jwtCompanyId.Value))
        {
            logger.LogWarning("Tentativa não autorizada de iniciar acesso remoto ao dispositivo {DeviceId} pelo usuário {UserId}.",
                deviceId, userId);
            throw new HubException("Equipamento não encontrado ou acesso negado.");
        }

        if (!registry.TryGetAgent(device.Id, out var agent) || agent is null || agent.TenantId != device.TenantId)
        {
            return new RemoteSessionStartResultDto(
                SessionId: Guid.Empty,
                DeviceId: device.Id,
                DeviceHostname: string.IsNullOrWhiteSpace(device.DisplayName) ? device.Hostname : device.DisplayName,
                Status: RemoteSessionStatus.Failed,
                StartedAtUtc: DateTimeOffset.UtcNow,
                Message: "O agente deste equipamento não está conectado ao canal de acesso remoto no momento.");
        }

        var effectiveSettings = SanitizeSettings(settings);
        var now = DateTimeOffset.UtcNow;
        var clientIp = Context.GetHttpContext()?.Connection.RemoteIpAddress?.ToString();

        var sessionEntity = new RemoteSession
        {
            Id = Guid.NewGuid(),
            TenantId = device.TenantId,
            DeviceId = device.Id,
            CompanyId = device.CompanyId,
            InitiatedByUserId = userId,
            InitiatedByUserName = userName,
            Status = RemoteSessionStatus.Active,
            StartedAtUtc = now,
            ClientIpAddress = clientIp
        };

        using (tenantContext.BeginTenantScope(device.TenantId))
        {
            db.RemoteSessions.Add(sessionEntity);
            db.AuditLogs.Add(new AuditLog
            {
                TenantId = device.TenantId,
                UserId = userId == Guid.Empty ? null : userId,
                ActorName = userName,
                Action = "RemoteAccessStarted",
                EntityType = nameof(RemoteSession),
                EntityId = sessionEntity.Id.ToString(),
                IpAddress = clientIp,
                CorrelationId = Context.GetHttpContext()?.TraceIdentifier,
                DetailsJson = JsonSerializer.Serialize(new
                {
                    sessionEntity.Id,
                    device.Hostname,
                    DeviceId = device.Id,
                    effectiveSettings.Quality,
                    effectiveSettings.MaxFps,
                    effectiveSettings.ScalePercent,
                    effectiveSettings.MonitorIndex
                }),
                OccurredAtUtc = now
            });

            await db.SaveChangesAsync();
        }

        var activeSession = new ActiveRemoteSession
        {
            SessionId = sessionEntity.Id,
            DeviceId = device.Id,
            TenantId = device.TenantId,
            CompanyId = device.CompanyId,
            DeviceHostname = device.Hostname,
            TechnicianConnectionId = Context.ConnectionId,
            AgentConnectionId = agent.ConnectionId,
            InitiatedByUserId = userId,
            InitiatedByUserName = userName,
            StartedAtUtc = now
        };

        registry.TryAddSession(activeSession);

        await Clients.Client(agent.ConnectionId).SendAsync("StartRemoteCapture", sessionEntity.Id, effectiveSettings);

        logger.LogInformation("Sessão remota {SessionId} iniciada por {UserName} ({UserId}) no equipamento {Hostname} ({DeviceId}).",
            sessionEntity.Id, userName, userId, device.Hostname, device.Id);

        return new RemoteSessionStartResultDto(
            SessionId: sessionEntity.Id,
            DeviceId: device.Id,
            DeviceHostname: string.IsNullOrWhiteSpace(device.DisplayName) ? device.Hostname : device.DisplayName,
            Status: RemoteSessionStatus.Active,
            StartedAtUtc: now,
            Message: "Sessão de acesso remoto iniciada com sucesso.");
    }

    public async Task SendFrame(RemoteFrameDto frame)
    {
        if (frame is null || !TryGetAgentDeviceId(out var agentDeviceId))
            return;

        if (!registry.TryGetSession(frame.SessionId, out var session) || session is null)
            return;

        if (session.DeviceId != agentDeviceId ||
            !string.Equals(session.AgentConnectionId, Context.ConnectionId, StringComparison.Ordinal))
        {
            return;
        }

        session.IncrementFramesRelayed();
        await Clients.Client(session.TechnicianConnectionId).SendAsync("ReceiveFrame", frame);
    }

    public async Task SendMonitors(Guid sessionId, IReadOnlyList<RemoteMonitorInfoDto> monitors)
    {
        if (!TryGetAgentDeviceId(out var agentDeviceId))
            return;

        if (!registry.TryGetSession(sessionId, out var session) || session is null)
            return;

        if (session.DeviceId != agentDeviceId ||
            !string.Equals(session.AgentConnectionId, Context.ConnectionId, StringComparison.Ordinal))
        {
            return;
        }

        await Clients.Client(session.TechnicianConnectionId).SendAsync("ReceiveMonitors", sessionId, monitors);
    }

    public async Task ReportSessionError(Guid sessionId, string message)
    {
        if (!TryGetAgentDeviceId(out var agentDeviceId))
            return;

        if (!registry.TryGetSession(sessionId, out var session) || session is null)
            return;

        if (session.DeviceId != agentDeviceId ||
            !string.Equals(session.AgentConnectionId, Context.ConnectionId, StringComparison.Ordinal))
        {
            return;
        }

        await Clients.Client(session.TechnicianConnectionId).SendAsync("SessionError", sessionId, message);
    }

    public async Task SendInput(RemoteInputEventDto input)
    {
        if (input is null)
            return;

        if (!registry.TryGetSession(input.SessionId, out var session) || session is null)
            return;

        if (!string.Equals(session.TechnicianConnectionId, Context.ConnectionId, StringComparison.Ordinal))
            return;

        session.IncrementInputEventsRelayed();
        await Clients.Client(session.AgentConnectionId).SendAsync("ReceiveInput", input);
    }

    public async Task UpdateStreamSettings(Guid sessionId, RemoteStreamSettingsDto settings)
    {
        if (settings is null)
            return;

        if (!registry.TryGetSession(sessionId, out var session) || session is null)
            return;

        if (!string.Equals(session.TechnicianConnectionId, Context.ConnectionId, StringComparison.Ordinal))
            return;

        var sanitized = SanitizeSettings(settings);
        await Clients.Client(session.AgentConnectionId).SendAsync("UpdateCaptureSettings", sessionId, sanitized);
    }

    public async Task RequestFileList(Guid sessionId, string? path)
    {
        if (!registry.TryGetSession(sessionId, out var session) || session is null)
            return;

        if (!string.Equals(session.TechnicianConnectionId, Context.ConnectionId, StringComparison.Ordinal))
            return;

        await Clients.Client(session.AgentConnectionId).SendAsync("ListFiles", sessionId, path ?? "");
    }

    public async Task UploadFileChunk(RemoteFileChunkDto chunk)
    {
        if (chunk is null)
            return;

        if (!registry.TryGetSession(chunk.SessionId, out var session) || session is null)
            return;

        if (!string.Equals(session.TechnicianConnectionId, Context.ConnectionId, StringComparison.Ordinal))
            return;

        if (chunk.ChunkIndex == 0)
        {
            logger.LogInformation(
                "Iniciando envio de arquivo na sessão remota {SessionId}: TransferId={TransferId}, FileName={FileName}, TotalSizeBytes={TotalSizeBytes}, TotalChunks={TotalChunks}.",
                chunk.SessionId, chunk.TransferId, chunk.FileName, chunk.TotalSizeBytes, chunk.TotalChunks);
        }

        await Clients.Client(session.AgentConnectionId).SendAsync("ReceiveFileChunk", chunk);
    }

    public async Task RequestFileDownload(Guid sessionId, string remotePath, string transferId)
    {
        if (string.IsNullOrWhiteSpace(remotePath) || string.IsNullOrWhiteSpace(transferId))
            return;

        if (!registry.TryGetSession(sessionId, out var session) || session is null)
            return;

        if (!string.Equals(session.TechnicianConnectionId, Context.ConnectionId, StringComparison.Ordinal))
            return;

        logger.LogInformation(
            "Solicitação de download de arquivo na sessão remota {SessionId}: TransferId={TransferId}, RemotePath={RemotePath}.",
            sessionId, transferId, remotePath);

        await Clients.Client(session.AgentConnectionId).SendAsync("SendFileToViewer", sessionId, remotePath, transferId);
    }

    public async Task SendFileList(RemoteFileListResponseDto response)
    {
        if (response is null || !TryGetAgentDeviceId(out var agentDeviceId))
            return;

        if (!registry.TryGetSession(response.SessionId, out var session) || session is null)
            return;

        if (session.DeviceId != agentDeviceId ||
            !string.Equals(session.AgentConnectionId, Context.ConnectionId, StringComparison.Ordinal))
        {
            return;
        }

        await Clients.Client(session.TechnicianConnectionId).SendAsync("ReceiveFileList", response);
    }

    public async Task SendFileChunkToViewer(RemoteFileChunkDto chunk)
    {
        if (chunk is null || !TryGetAgentDeviceId(out var agentDeviceId))
            return;

        if (!registry.TryGetSession(chunk.SessionId, out var session) || session is null)
            return;

        if (session.DeviceId != agentDeviceId ||
            !string.Equals(session.AgentConnectionId, Context.ConnectionId, StringComparison.Ordinal))
        {
            return;
        }

        if (chunk.ChunkIndex == 0)
        {
            logger.LogInformation(
                "Iniciando recebimento de arquivo do agente na sessão remota {SessionId}: TransferId={TransferId}, FileName={FileName}, TotalSizeBytes={TotalSizeBytes}, TotalChunks={TotalChunks}.",
                chunk.SessionId, chunk.TransferId, chunk.FileName, chunk.TotalSizeBytes, chunk.TotalChunks);
        }

        await Clients.Client(session.TechnicianConnectionId).SendAsync("ReceiveFileChunkFromAgent", chunk);
    }

    public async Task SendFileTransferResult(RemoteFileTransferResultDto result)
    {
        if (result is null || !TryGetAgentDeviceId(out var agentDeviceId))
            return;

        if (!registry.TryGetSession(result.SessionId, out var session) || session is null)
            return;

        if (session.DeviceId != agentDeviceId ||
            !string.Equals(session.AgentConnectionId, Context.ConnectionId, StringComparison.Ordinal))
        {
            return;
        }

        logger.LogInformation(
            "Transferência de arquivo finalizada na sessão remota {SessionId}: TransferId={TransferId}, Direction={Direction}, FileName={FileName}, Success={Success}, RemotePath={RemotePath}.",
            result.SessionId, result.TransferId, result.Direction, result.FileName, result.Success, result.RemotePath);

        await Clients.Client(session.TechnicianConnectionId).SendAsync("ReceiveFileTransferResult", result);
    }

    public async Task EndSession(Guid sessionId, string? reason = null)
    {
        if (!registry.TryGetSession(sessionId, out var existing) || existing is null)
            return;

        var isTechnician = string.Equals(existing.TechnicianConnectionId, Context.ConnectionId, StringComparison.Ordinal);
        var isAgent = string.Equals(existing.AgentConnectionId, Context.ConnectionId, StringComparison.Ordinal);

        if (!isTechnician && !isAgent)
            throw new HubException("Acesso negado para encerrar esta sessão remota.");

        if (!registry.TryRemoveSession(sessionId, out var session) || session is null)
            return;

        var effectiveReason = string.IsNullOrWhiteSpace(reason)
            ? (isTechnician ? "Sessão encerrada pelo técnico." : "Sessão encerrada pelo agente.")
            : reason.Trim();

        await NotifyPeerSafeAsync(session.AgentConnectionId, "StopRemoteCapture", session.SessionId);
        await NotifyPeerSafeAsync(session.TechnicianConnectionId, "SessionEnded", session.SessionId, effectiveReason);

        await PersistSessionEndedAsync(session, effectiveReason);
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        if (IsAgent() && registry.TryUnregisterAgentByConnection(Context.ConnectionId, out var removedAgent) && removedAgent is not null)
        {
            logger.LogInformation("Agente desconectado do canal de acesso remoto: DeviceId={DeviceId}, Hostname={Hostname}.",
                removedAgent.DeviceId, removedAgent.Hostname);
        }

        var affectedSessions = registry.RemoveSessionsByConnection(Context.ConnectionId);
        foreach (var session in affectedSessions)
        {
            var disconnectedWasAgent = string.Equals(session.AgentConnectionId, Context.ConnectionId, StringComparison.Ordinal);
            var reason = disconnectedWasAgent
                ? "Agente desconectado do canal de acesso remoto."
                : "Técnico desconectado da sessão remota.";

            if (disconnectedWasAgent)
            {
                await NotifyPeerSafeAsync(session.TechnicianConnectionId, "SessionEnded", session.SessionId, reason);
            }
            else
            {
                await NotifyPeerSafeAsync(session.AgentConnectionId, "StopRemoteCapture", session.SessionId);
            }

            await PersistSessionEndedAsync(session, reason);
        }

        await base.OnDisconnectedAsync(exception);
    }

    private async Task PersistSessionEndedAsync(ActiveRemoteSession session, string reason)
    {
        var now = DateTimeOffset.UtcNow;
        var clientIp = Context.GetHttpContext()?.Connection.RemoteIpAddress?.ToString();

        try
        {
            using (tenantContext.BeginTenantScope(session.TenantId))
            {
                var entity = await db.RemoteSessions.FirstOrDefaultAsync(s => s.Id == session.SessionId);
                if (entity is not null)
                {
                    entity.Status = RemoteSessionStatus.Ended;
                    entity.EndedAtUtc = now;
                    entity.EndReason = reason.Length > 512 ? reason[..512] : reason;
                    entity.FramesRelayed = session.FramesRelayed;
                    entity.InputEventsRelayed = session.InputEventsRelayed;
                }

                db.AuditLogs.Add(new AuditLog
                {
                    TenantId = session.TenantId,
                    UserId = session.InitiatedByUserId == Guid.Empty ? null : session.InitiatedByUserId,
                    ActorName = session.InitiatedByUserName,
                    Action = "RemoteAccessEnded",
                    EntityType = nameof(RemoteSession),
                    EntityId = session.SessionId.ToString(),
                    IpAddress = clientIp,
                    CorrelationId = Context.GetHttpContext()?.TraceIdentifier,
                    DetailsJson = JsonSerializer.Serialize(new
                    {
                        session.SessionId,
                        session.DeviceId,
                        session.DeviceHostname,
                        Reason = reason,
                        session.FramesRelayed,
                        session.InputEventsRelayed
                    }),
                    OccurredAtUtc = now
                });

                await db.SaveChangesAsync();
            }
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Erro ao persistir encerramento da sessão remota {SessionId}.", session.SessionId);
        }
    }

    public async Task RequestStreamDownload(
        Guid sessionId,
        string remotePath,
        string transferId,
        string uploadChunkUrl,
        string uploadToken)
    {
        if (!IsUser())
            throw new HubException("Apenas usuários autenticados podem solicitar transferência em streaming.");

        if (!registry.TryGetSession(sessionId, out var session) || session is null)
            throw new HubException("Sessão remota não encontrada.");

        if (!string.Equals(session.TechnicianConnectionId, Context.ConnectionId, StringComparison.Ordinal))
            throw new HubException("Você não pertence a esta sessão remota.");

        await Clients.Client(session.AgentConnectionId).SendAsync(
            "StreamFileToServer",
            sessionId,
            remotePath,
            transferId,
            uploadChunkUrl,
            uploadToken);
    }

    public async Task NotifyStreamUploadReady(
        Guid sessionId,
        string transferId,
        string fileName,
        string remoteDirectory,
        string downloadUrl)
    {
        if (!IsUser())
            throw new HubException("Apenas usuários autenticados podem notificar upload em streaming.");

        if (!registry.TryGetSession(sessionId, out var session) || session is null)
            throw new HubException("Sessão remota não encontrada.");

        if (!string.Equals(session.TechnicianConnectionId, Context.ConnectionId, StringComparison.Ordinal))
            throw new HubException("Você não pertence a esta sessão remota.");

        await Clients.Client(session.AgentConnectionId).SendAsync(
            "StreamFileFromServer",
            sessionId,
            transferId,
            fileName,
            remoteDirectory,
            downloadUrl);
    }

    private async Task NotifyPeerSafeAsync(string connectionId, string method, params object[] args)
    {
        try
        {
            await Clients.Client(connectionId).SendCoreAsync(method, args);
        }
        catch (Exception ex)
        {
            logger.LogDebug(ex, "Falha ao notificar cliente SignalR {ConnectionId} com método {Method}.", connectionId, method);
        }
    }

    public Task<WebRtcIceServerDto[]> GetIceServers()
    {
        var servers = new List<WebRtcIceServerDto>
        {
            new WebRtcIceServerDto(new[]
            {
                "stun:stun.l.google.com:19302",
                "stun:stun1.l.google.com:19302"
            })
        };

        var turnUrl = configuration["WebRtc:TurnUrl"];
        var turnUser = configuration["WebRtc:TurnUsername"];
        var turnPass = configuration["WebRtc:TurnPassword"];

        if (!string.IsNullOrWhiteSpace(turnUrl) &&
            !string.IsNullOrWhiteSpace(turnUser) &&
            !string.IsNullOrWhiteSpace(turnPass))
        {
            var turnHost = turnUrl.Split(':')[0];
            servers.Add(new WebRtcIceServerDto(
                Urls: new[]
                {
                    $"turn:{turnUrl}?transport=udp",
                    $"turn:{turnUrl}?transport=tcp",
                    $"turn:{turnHost}:443?transport=tcp"
                },
                Username: turnUser,
                Credential: turnPass));
            logger.LogInformation("WebRTC GetIceServers: retornando STUN + TURN ({TurnUrl}).", turnUrl);
        }
        else
        {
            logger.LogWarning("WebRTC GetIceServers: TURN não configurado, retornando apenas STUN.");
        }

        return Task.FromResult(servers.ToArray());
    }

    public async Task SendWebRtcSignal(WebRtcSignalDto signal)
    {
        if (signal is null || signal.SessionId == Guid.Empty)
            throw new HubException("Sinal WebRTC inválido.");

        if (!registry.TryGetSession(signal.SessionId, out var session) || session is null)
        {
            logger.LogWarning("WebRTC signal ({Type}) descartado: sessão {SessionId} não encontrada.", signal.Type, signal.SessionId);
            return;
        }

        if (IsUser() && string.Equals(session.TechnicianConnectionId, Context.ConnectionId, StringComparison.Ordinal))
        {
            logger.LogInformation("WebRTC signal User->Agent: Session={SessionId}, Type={Type}.", signal.SessionId, signal.Type);
            await NotifyPeerSafeAsync(session.AgentConnectionId, "ReceiveWebRtcSignal", signal);
        }
        else if (IsAgent() && string.Equals(session.AgentConnectionId, Context.ConnectionId, StringComparison.Ordinal))
        {
            logger.LogInformation("WebRTC signal Agent->User: Session={SessionId}, Type={Type}.", signal.SessionId, signal.Type);
            await NotifyPeerSafeAsync(session.TechnicianConnectionId, "ReceiveWebRtcSignal", signal);
        }
        else
        {
            logger.LogWarning("WebRTC signal ({Type}) ignorado: ConnectionId não corresponde à sessão {SessionId}.", signal.Type, signal.SessionId);
        }
    }

    private bool IsAgent()
        => Context.Items.TryGetValue(RoleKey, out var role) &&
           string.Equals(role as string, RoleAgent, StringComparison.Ordinal);

    private bool IsUser()
        => Context.Items.TryGetValue(RoleKey, out var role) &&
           string.Equals(role as string, RoleUser, StringComparison.Ordinal);

    private bool TryGetAgentDeviceId(out Guid deviceId)
    {
        if (IsAgent() && Context.Items.TryGetValue(DeviceIdKey, out var raw) && raw is Guid id)
        {
            deviceId = id;
            return true;
        }

        deviceId = Guid.Empty;
        return false;
    }

    private static RemoteStreamSettingsDto SanitizeSettings(RemoteStreamSettingsDto? settings)
    {
        if (settings is null)
            return new RemoteStreamSettingsDto();

        return new RemoteStreamSettingsDto(
            Quality: Math.Clamp(settings.Quality, 10, 95),
            MaxFps: Math.Clamp(settings.MaxFps, 1, 30),
            ScalePercent: Math.Clamp(settings.ScalePercent, 25, 100),
            MonitorIndex: Math.Max(0, settings.MonitorIndex));
    }
}
