using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net.Security;
using System.Runtime.Versioning;
using System.Text.Json;
using System.Text.Json.Serialization;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Agent.Core.Configuration;
using InfraWatch.Agent.Core.Models;
using InfraWatch.Agent.Remote.Session;
using InfraWatch.Contracts.Remote;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace InfraWatch.Agent.Remote.Client;

[SupportedOSPlatform("windows")]
public sealed class RemoteAccessClientService : BackgroundService
{
    public const string AgentIdHeader = "X-Agent-Id";
    public const string AgentCredentialHeader = "X-Agent-Credential";

    private readonly ICredentialStore _credentialStore;
    private readonly IRemoteDesktopBackend _desktopBackend;
    private readonly IOptions<AgentOptions> _options;
    private readonly ILogger<RemoteAccessClientService> _logger;
    private readonly IAgentStatusTracker? _statusTracker;

    private readonly ConcurrentDictionary<Guid, ActiveCaptureSession> _activeSessions = new();
    private HubConnection? _connection;

    public RemoteAccessClientService(
        ICredentialStore credentialStore,
        IRemoteDesktopBackend desktopBackend,
        IOptions<AgentOptions> options,
        ILogger<RemoteAccessClientService> logger,
        IAgentStatusTracker? statusTracker = null)
    {
        _credentialStore = credentialStore;
        _desktopBackend = desktopBackend;
        _options = options;
        _logger = logger;
        _statusTracker = statusTracker;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _logger.LogInformation(
            "Serviço de Acesso Remoto iniciado (Modo={Mode}). Aguardando identidade enrolled...",
            _desktopBackend.IsSession0Bridge ? "Session0-HelperBridge" : "Direct-Interactive");

        var identity = await WaitForEnrolledIdentityAsync(stoppingToken);
        if (identity is null)
        {
            return;
        }

        var hubUri = ResolveHubUri(identity);
        _logger.LogInformation(
            "Conectando canal outbound de Acesso Remoto em {HubUri} (DeviceId={DeviceId}).",
            hubUri,
            identity.DeviceId);

        _connection = BuildHubConnection(hubUri, identity);
        RegisterHubHandlers(_connection, stoppingToken);

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                if (_connection.State == HubConnectionState.Disconnected)
                {
                    await _connection.StartAsync(stoppingToken);
                    _statusTracker?.SetRemoteConnected(true);
                    _logger.LogInformation("Canal SignalR de Acesso Remoto conectado com sucesso ({HubUri}).", hubUri);
                }

                await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Falha ao conectar ao hub de Acesso Remoto ({HubUri}). Nova tentativa em 10s.", hubUri);
                try
                {
                    await Task.Delay(TimeSpan.FromSeconds(10), stoppingToken);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }
        }
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        _statusTracker?.SetRemoteConnected(false);
        await StopAllSessionsAsync();

        if (_connection is not null)
        {
            try
            {
                await _connection.StopAsync(cancellationToken);
            }
            catch
            {
                // Ignora falhas de shutdown
            }
            finally
            {
                await _connection.DisposeAsync();
                _connection = null;
            }
        }

        await _desktopBackend.DisposeAsync();
        await base.StopAsync(cancellationToken);
    }

    private async Task<AgentIdentity?> WaitForEnrolledIdentityAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var identity = await _credentialStore.LoadAsync(ct);
                if (identity is { IsEnrolled: true })
                {
                    return identity;
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return null;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Erro ao consultar ICredentialStore para Acesso Remoto.");
            }

            try
            {
                await Task.Delay(TimeSpan.FromSeconds(5), ct);
            }
            catch (OperationCanceledException)
            {
                return null;
            }
        }

        return null;
    }

    private Uri ResolveHubUri(AgentIdentity identity)
    {
        var rawUrl = !string.IsNullOrWhiteSpace(identity.ServerUrl)
            ? identity.ServerUrl
            : _options.Value.ServerUrl;

        if (string.IsNullOrWhiteSpace(rawUrl) || !Uri.TryCreate(rawUrl.TrimEnd('/'), UriKind.Absolute, out var baseUri))
        {
            throw new InvalidOperationException($"ServerUrl inválida para canal de acesso remoto: '{rawUrl}'.");
        }

        if (!_options.Value.AllowInsecureTlsForLocalDev &&
            baseUri.Scheme.Equals("http", StringComparison.OrdinalIgnoreCase) &&
            !baseUri.IsLoopback)
        {
            throw new InvalidOperationException("Conexão HTTP não criptografada não é permitida fora de localhost.");
        }

        return new Uri(baseUri, "/hubs/remote");
    }

    private HubConnection BuildHubConnection(Uri hubUri, AgentIdentity identity)
    {
        var allowInsecureLocal = _options.Value.AllowInsecureTlsForLocalDev;

        return new HubConnectionBuilder()
            .WithUrl(hubUri, options =>
            {
                options.Headers[AgentIdHeader] = identity.DeviceId.ToString("D");
                options.Headers[AgentCredentialHeader] = identity.Credential;

                options.HttpMessageHandlerFactory = innerHandler =>
                {
                    if (allowInsecureLocal && innerHandler is HttpClientHandler clientHandler)
                    {
                        clientHandler.ServerCertificateCustomValidationCallback = (req, _, _, errors) =>
                        {
                            if (errors == SslPolicyErrors.None)
                            {
                                return true;
                            }

                            return req.RequestUri is not null && req.RequestUri.IsLoopback;
                        };
                    }

                    return innerHandler;
                };
            })
            .AddJsonProtocol(protocol =>
            {
                protocol.PayloadSerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
                protocol.PayloadSerializerOptions.PropertyNameCaseInsensitive = true;
                protocol.PayloadSerializerOptions.Converters.Add(new JsonStringEnumConverter());
            })
            .WithAutomaticReconnect(new[]
            {
                TimeSpan.Zero,
                TimeSpan.FromSeconds(2),
                TimeSpan.FromSeconds(5),
                TimeSpan.FromSeconds(10),
                TimeSpan.FromSeconds(30)
            })
            .Build();
    }

    private void RegisterHubHandlers(HubConnection connection, CancellationToken serviceStoppingToken)
    {
        connection.Reconnecting += ex =>
        {
            _statusTracker?.SetRemoteConnected(false);
            _logger.LogWarning(ex, "Canal SignalR de Acesso Remoto reconectando...");
            return Task.CompletedTask;
        };

        connection.Reconnected += connectionId =>
        {
            _statusTracker?.SetRemoteConnected(true);
            _logger.LogInformation("Canal SignalR de Acesso Remoto reconectado (ConnectionId={ConnectionId}).", connectionId);
            return Task.CompletedTask;
        };

        connection.Closed += async ex =>
        {
            _statusTracker?.SetRemoteConnected(false);
            _logger.LogWarning(ex, "Canal SignalR de Acesso Remoto desconectado. Encerrando loops de captura ativos.");
            await StopAllSessionsAsync();
        };

        connection.On<Guid, RemoteStreamSettingsDto>("StartRemoteCapture", (sessionId, settings) =>
        {
            StartCaptureSession(sessionId, settings ?? new RemoteStreamSettingsDto(), serviceStoppingToken);
        });

        connection.On<RemoteInputEventDto>("ReceiveInput", async input =>
        {
            if (input is null)
            {
                return;
            }

            var monitorIndex = _activeSessions.TryGetValue(input.SessionId, out var active)
                ? active.Settings.MonitorIndex
                : 0;

            try
            {
                await _desktopBackend.InjectInputAsync(input, monitorIndex, serviceStoppingToken);
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "Falha ao injetar evento de input ({InputType}) na sessão {SessionId}.", input.InputType, input.SessionId);
            }
        });

        connection.On<Guid, RemoteStreamSettingsDto>("UpdateCaptureSettings", (sessionId, settings) =>
        {
            if (settings is null)
            {
                return;
            }

            if (_activeSessions.TryGetValue(sessionId, out var session))
            {
                session.UpdateSettings(settings);
                _logger.LogInformation(
                    "Configurações da sessão remota {SessionId} atualizadas: Quality={Quality}, MaxFps={MaxFps}, Scale={Scale}%, Monitor={Monitor}.",
                    sessionId,
                    settings.Quality,
                    settings.MaxFps,
                    settings.ScalePercent,
                    settings.MonitorIndex);
            }
        });

        connection.On<Guid>("StopRemoteCapture", async sessionId =>
        {
            await StopCaptureSessionAsync(sessionId);
        });
    }

    private void StartCaptureSession(
        Guid sessionId,
        RemoteStreamSettingsDto initialSettings,
        CancellationToken serviceStoppingToken)
    {
        if (_activeSessions.TryRemove(sessionId, out var existing))
        {
            existing.CancelAndDispose();
        }

        var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(serviceStoppingToken);
        var session = new ActiveCaptureSession(sessionId, initialSettings, linkedCts);
        _activeSessions[sessionId] = session;

        _logger.LogInformation(
            "Iniciando captura remota para SessionId={SessionId} (Quality={Quality}, MaxFps={MaxFps}, Scale={Scale}%, Monitor={Monitor}).",
            sessionId,
            initialSettings.Quality,
            initialSettings.MaxFps,
            initialSettings.ScalePercent,
            initialSettings.MonitorIndex);

        session.LoopTask = Task.Run(() => RunCaptureLoopAsync(session), linkedCts.Token);
    }

    private async Task RunCaptureLoopAsync(ActiveCaptureSession session)
    {
        var ct = session.CancellationToken;
        long sequenceNumber = 0;
        var lastErrorLogTicks = 0L;
        var inFlightSends = new SemaphoreSlim(2, 2);

        try
        {
            var monitors = await _desktopBackend.GetMonitorsAsync(ct);
            if (_connection is { State: HubConnectionState.Connected })
            {
                await _connection.InvokeAsync("SendMonitors", session.SessionId, monitors, ct);
            }

            var stopwatch = new Stopwatch();

            while (!ct.IsCancellationRequested)
            {
                var rawSettings = session.Settings;
                var targetFps = Math.Clamp(rawSettings.MaxFps, 1, 30);
                var normalizedSettings = new RemoteStreamSettingsDto(
                    Quality: Math.Clamp(rawSettings.Quality, 30, 95),
                    MaxFps: targetFps,
                    ScalePercent: Math.Clamp(rawSettings.ScalePercent, 30, 100),
                    MonitorIndex: rawSettings.MonitorIndex);
                var frameIntervalMs = 1000.0 / targetFps;

                var connection = _connection;
                if (connection is not { State: HubConnectionState.Connected })
                {
                    await Task.Delay(250, ct);
                    continue;
                }

                stopwatch.Restart();

                var captureResult = await _desktopBackend.CaptureFrameAsync(
                    session.SessionId,
                    normalizedSettings,
                    ++sequenceNumber,
                    ct);

                if (captureResult.Success)
                {
                    if (!captureResult.SkippedUnchanged && captureResult.Frame is not null)
                    {
                        // Backpressure: no máximo 2 frames em voo simultaneamente sem bloquear o pipeline
                        await inFlightSends.WaitAsync(ct);
                        var frameToSend = captureResult.Frame;
                        _ = SendFrameInBackgroundAsync(
                            connection,
                            frameToSend,
                            session.SessionId,
                            inFlightSends,
                            () => Volatile.Read(ref lastErrorLogTicks),
                            ticks => Volatile.Write(ref lastErrorLogTicks, ticks),
                            ct);
                    }
                }
                else
                {
                    var nowTicks = Stopwatch.GetTimestamp();
                    var prevTicks = Volatile.Read(ref lastErrorLogTicks);
                    if (prevTicks == 0 || (nowTicks - prevTicks) / (double)Stopwatch.Frequency > 10.0)
                    {
                        Volatile.Write(ref lastErrorLogTicks, nowTicks);
                        _logger.LogWarning(
                            "Captura indisponível na sessão {SessionId}: {Error}",
                            session.SessionId,
                            captureResult.ErrorMessage ?? "Erro desconhecido");
                    }

                    await Task.Delay(500, ct);
                    continue;
                }

                stopwatch.Stop();
                var remainingMs = frameIntervalMs - stopwatch.Elapsed.TotalMilliseconds;
                if (remainingMs >= 1.0)
                {
                    var delayMs = Math.Max(1, (int)Math.Floor(remainingMs));
                    await Task.Delay(delayMs, ct);
                }
            }
        }
        catch (OperationCanceledException)
        {
            // Encerramento normal da sessão
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Loop de captura remota encerrado com erro na sessão {SessionId}.", session.SessionId);
        }
        finally
        {
            // Aguarda envios em voo concluírem antes de descartar o semáforo
            var drainDeadline = Stopwatch.GetTimestamp() + (long)(1.5 * Stopwatch.Frequency);
            var acquired = 0;
            try
            {
                while (acquired < 2 && Stopwatch.GetTimestamp() < drainDeadline)
                {
                    if (await inFlightSends.WaitAsync(100))
                    {
                        acquired++;
                    }
                }
            }
            catch
            {
                // Ignora durante shutdown
            }

            if (acquired == 2)
            {
                inFlightSends.Dispose();
            }

            _logger.LogInformation("Loop de captura remota finalizado para SessionId={SessionId}.", session.SessionId);
        }
    }

    private async Task SendFrameInBackgroundAsync(
        HubConnection connection,
        RemoteFrameDto frame,
        Guid sessionId,
        SemaphoreSlim inFlightSends,
        Func<long> getLastErrorLogTicks,
        Action<long> setLastErrorLogTicks,
        CancellationToken ct)
    {
        try
        {
            if (connection.State == HubConnectionState.Connected)
            {
                await connection.SendAsync("SendFrame", frame, ct);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // Cancelamento normal
        }
        catch (Exception ex)
        {
            var nowTicks = Stopwatch.GetTimestamp();
            var prevTicks = getLastErrorLogTicks();
            if (prevTicks == 0 || (nowTicks - prevTicks) / (double)Stopwatch.Frequency > 10.0)
            {
                setLastErrorLogTicks(nowTicks);
                _logger.LogWarning(ex, "Erro ao enviar frame da sessão remota {SessionId}.", sessionId);
            }
        }
        finally
        {
            try
            {
                inFlightSends.Release();
            }
            catch (ObjectDisposedException)
            {
                // Semáforo já descartado durante encerramento forçado
            }
        }
    }

    private async Task StopCaptureSessionAsync(Guid sessionId)
    {
        if (_activeSessions.TryRemove(sessionId, out var session))
        {
            _logger.LogInformation("Encerrando captura remota da sessão {SessionId}.", sessionId);
            await session.StopAsync();
        }

        if (_activeSessions.IsEmpty && _desktopBackend.IsSession0Bridge)
        {
            try
            {
                await _desktopBackend.StopSessionAsync();
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "Erro ao finalizar helper Session 0 após término das sessões.");
            }
        }
    }

    private async Task StopAllSessionsAsync()
    {
        var keys = _activeSessions.Keys.ToArray();
        foreach (var sessionId in keys)
        {
            await StopCaptureSessionAsync(sessionId);
        }
    }

    private sealed class ActiveCaptureSession
    {
        private readonly CancellationTokenSource _cts;
        private volatile RemoteStreamSettingsDto _settings;

        public ActiveCaptureSession(Guid sessionId, RemoteStreamSettingsDto settings, CancellationTokenSource cts)
        {
            SessionId = sessionId;
            _settings = settings;
            _cts = cts;
        }

        public Guid SessionId { get; }
        public RemoteStreamSettingsDto Settings => _settings;
        public CancellationToken CancellationToken => _cts.Token;
        public Task? LoopTask { get; set; }

        public void UpdateSettings(RemoteStreamSettingsDto settings)
        {
            _settings = settings;
        }

        public async Task StopAsync()
        {
            try
            {
                _cts.Cancel();
            }
            catch
            {
                // Ignora se já cancelado
            }

            if (LoopTask is not null)
            {
                try
                {
                    await LoopTask.WaitAsync(TimeSpan.FromSeconds(3));
                }
                catch
                {
                    // Ignora timeout ou cancelamento
                }
            }

            _cts.Dispose();
        }

        public void CancelAndDispose()
        {
            try
            {
                _cts.Cancel();
            }
            catch
            {
                // Ignora
            }
            finally
            {
                _cts.Dispose();
            }
        }
    }
}
