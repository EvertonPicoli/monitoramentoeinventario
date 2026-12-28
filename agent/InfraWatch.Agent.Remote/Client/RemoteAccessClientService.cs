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
    private const long MaxFileTransferBytes = 100L * 1024 * 1024; // 100 MB (legado)
    private const int FileChunkSizeBytes = 512 * 1024; // 512 KB (legado)
    private const int StreamChunkSizeBytes = 4 * 1024 * 1024; // 4 MB (streaming HTTP)
    private const int MaxStreamChunkRetries = 3;
    private const double IceServersCacheTtlSeconds = 300.0; // 5 minutos

    private readonly ICredentialStore _credentialStore;
    private readonly IRemoteDesktopBackend _desktopBackend;
    private readonly IOptions<AgentOptions> _options;
    private readonly ILogger<RemoteAccessClientService> _logger;
    private readonly ILogger<WebRtcPeerManager> _webRtcLogger;
    private readonly IAgentStatusTracker? _statusTracker;

    private readonly ConcurrentDictionary<Guid, ActiveCaptureSession> _activeSessions = new();
    private readonly ConcurrentDictionary<string, PendingUpload> _pendingUploads = new();
    private readonly SemaphoreSlim _iceServersCacheLock = new(1, 1);
    private WebRtcIceServerDto[]? _cachedIceServers;
    private long _cachedIceServersTimestampTicks;
    private HubConnection? _connection;
    private AgentIdentity? _activeIdentity;
    private WebRtcPeerManager? _webRtcManager;

    public RemoteAccessClientService(
        ICredentialStore credentialStore,
        IRemoteDesktopBackend desktopBackend,
        IOptions<AgentOptions> options,
        ILogger<RemoteAccessClientService> logger,
        IAgentStatusTracker? statusTracker = null,
        ILoggerFactory? loggerFactory = null)
    {
        _credentialStore = credentialStore;
        _desktopBackend = desktopBackend;
        _options = options;
        _logger = logger;
        _statusTracker = statusTracker;
        _webRtcLogger = loggerFactory is not null
            ? loggerFactory.CreateLogger<WebRtcPeerManager>()
            : new DelegatingTypedLogger<WebRtcPeerManager>(logger);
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

        _activeIdentity = identity;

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
        CleanupAllPendingUploads();
        await StopAllSessionsAsync();

        if (_webRtcManager is not null)
        {
            await _webRtcManager.DisposeAsync();
            _webRtcManager = null;
        }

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
            _ = GetCachedIceServersAsync(connection, serviceStoppingToken);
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
                var monitorChanged = session.Settings.MonitorIndex != settings.MonitorIndex;
                session.UpdateSettings(settings);
                if (monitorChanged)
                {
                    _webRtcManager?.RequestKeyFrame(sessionId);
                }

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
            _webRtcManager?.CloseSession(sessionId);
            await StopCaptureSessionAsync(sessionId);
        });

        connection.On<Guid, string>("ListFiles", async (sessionId, path) =>
        {
            await HandleListFilesAsync(connection, sessionId, path, serviceStoppingToken);
        });

        connection.On<RemoteFileChunkDto>("ReceiveFileChunk", async chunk =>
        {
            await HandleReceiveFileChunkAsync(connection, chunk, serviceStoppingToken);
        });

        connection.On<Guid, string, string>("SendFileToViewer", async (sessionId, remotePath, transferId) =>
        {
            await HandleSendFileToViewerAsync(connection, sessionId, remotePath, transferId, serviceStoppingToken);
        });

        connection.On<Guid, string, string, string, string>("StreamFileToServer", async (sessionId, remotePath, transferId, uploadChunkUrl, uploadToken) =>
        {
            await HandleStreamFileToServerAsync(connection, sessionId, remotePath, transferId, uploadChunkUrl, uploadToken, serviceStoppingToken);
        });

        connection.On<Guid, string, string, string, string>("StreamFileFromServer", async (sessionId, transferId, fileName, remoteDirectory, downloadUrl) =>
        {
            await HandleStreamFileFromServerAsync(connection, sessionId, transferId, fileName, remoteDirectory, downloadUrl, serviceStoppingToken);
        });

        _webRtcManager = new WebRtcPeerManager(
            _webRtcLogger,
            async signal =>
            {
                if (connection.State == HubConnectionState.Connected)
                {
                    await connection.SendAsync("SendWebRtcSignal", signal, serviceStoppingToken);
                }
            },
            input =>
            {
                _ = Task.Run(async () =>
                {
                    try
                    {
                        var monitorIndex = _activeSessions.TryGetValue(input.SessionId, out var active)
                            ? active.Settings.MonitorIndex
                            : 0;
                        await _desktopBackend.InjectInputAsync(input, monitorIndex, serviceStoppingToken);
                    }
                    catch (Exception ex)
                    {
                        _logger.LogDebug(ex, "Erro ao injetar input WebRTC P2P na sessão {SessionId}.", input.SessionId);
                    }
                }, serviceStoppingToken);
            });

        connection.On<WebRtcSignalDto>("ReceiveWebRtcSignal", signal =>
        {
            if (_webRtcManager is null || signal is null)
            {
                return;
            }

            // Desacopla do ReceiveLoop do SignalR para nunca causar deadlock ao chamar InvokeAsync("GetIceServers").
            // A ordenação por sessão é garantida por _signalLocks e _pendingRemoteCandidates no WebRtcPeerManager.
            _ = Task.Run(async () =>
            {
                try
                {
                    WebRtcIceServerDto[]? iceServers = null;
                    if (string.Equals(signal.Type, "offer", StringComparison.OrdinalIgnoreCase))
                    {
                        iceServers = await GetCachedIceServersAsync(connection, serviceStoppingToken);
                    }

                    await _webRtcManager.HandleSignalAsync(signal, iceServers);
                }
                catch (Exception ex)
                {
                    _logger.LogDebug(ex, "Erro ao processar sinal WebRTC em background.");
                }
            }, serviceStoppingToken);
        });
    }

    private async Task<WebRtcIceServerDto[]?> GetCachedIceServersAsync(HubConnection connection, CancellationToken ct)
    {
        var cached = _cachedIceServers;
        var cachedTicks = Volatile.Read(ref _cachedIceServersTimestampTicks);
        if (cached is { Length: > 0 } &&
            cachedTicks != 0 &&
            (Stopwatch.GetTimestamp() - cachedTicks) / (double)Stopwatch.Frequency < IceServersCacheTtlSeconds)
        {
            return cached;
        }

        await _iceServersCacheLock.WaitAsync(ct);
        try
        {
            cached = _cachedIceServers;
            cachedTicks = Volatile.Read(ref _cachedIceServersTimestampTicks);
            if (cached is { Length: > 0 } &&
                cachedTicks != 0 &&
                (Stopwatch.GetTimestamp() - cachedTicks) / (double)Stopwatch.Frequency < IceServersCacheTtlSeconds)
            {
                return cached;
            }

            try
            {
                var fresh = await connection.InvokeAsync<WebRtcIceServerDto[]>("GetIceServers", ct);
                if (fresh is { Length: > 0 })
                {
                    _cachedIceServers = fresh;
                    Volatile.Write(ref _cachedIceServersTimestampTicks, Stopwatch.GetTimestamp());
                    return fresh;
                }
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "Falha ao obter GetIceServers do hub; utilizando cache anterior ou STUN público padrão.");
            }

            return _cachedIceServers;
        }
        finally
        {
            _iceServersCacheLock.Release();
        }
    }

    private async Task HandleListFilesAsync(
        HubConnection connection,
        Guid sessionId,
        string? path,
        CancellationToken ct)
    {
        RemoteFileListResponseDto response;
        try
        {
            if (string.IsNullOrWhiteSpace(path))
            {
                var entries = new List<RemoteFileEntryDto>();

                foreach (var drive in DriveInfo.GetDrives())
                {
                    try
                    {
                        if (!drive.IsReady)
                        {
                            continue;
                        }

                        var label = string.IsNullOrWhiteSpace(drive.VolumeLabel)
                            ? drive.Name
                            : $"{drive.Name} ({drive.VolumeLabel})";

                        entries.Add(new RemoteFileEntryDto(
                            Name: label,
                            FullPath: drive.RootDirectory.FullName,
                            IsDirectory: true,
                            SizeBytes: drive.TotalSize,
                            LastModifiedUtc: DateTimeOffset.UtcNow));
                    }
                    catch
                    {
                        // Ignora unidade inacessível
                    }
                }

                response = new RemoteFileListResponseDto(
                    SessionId: sessionId,
                    CurrentPath: string.Empty,
                    ParentPath: null,
                    Entries: entries);
            }
            else
            {
                var fullPath = Path.GetFullPath(path.Trim());
                var dirInfo = new DirectoryInfo(fullPath);

                if (!dirInfo.Exists)
                {
                    response = new RemoteFileListResponseDto(
                        SessionId: sessionId,
                        CurrentPath: fullPath,
                        ParentPath: dirInfo.Parent?.FullName ?? string.Empty,
                        Entries: new List<RemoteFileEntryDto>(),
                        Error: "O diretório informado não existe.");
                }
                else
                {
                    var dirs = dirInfo.GetDirectories()
                        .OrderBy(d => d.Name, StringComparer.OrdinalIgnoreCase)
                        .Select(d => new RemoteFileEntryDto(
                            Name: d.Name,
                            FullPath: d.FullName,
                            IsDirectory: true,
                            SizeBytes: 0,
                            LastModifiedUtc: d.LastWriteTimeUtc));

                    var files = dirInfo.GetFiles()
                        .OrderBy(f => f.Name, StringComparer.OrdinalIgnoreCase)
                        .Select(f => new RemoteFileEntryDto(
                            Name: f.Name,
                            FullPath: f.FullName,
                            IsDirectory: false,
                            SizeBytes: f.Length,
                            LastModifiedUtc: f.LastWriteTimeUtc));

                    var entries = dirs.Concat(files).ToList();
                    var parentPath = dirInfo.Parent?.FullName ?? string.Empty;

                    response = new RemoteFileListResponseDto(
                        SessionId: sessionId,
                        CurrentPath: dirInfo.FullName,
                        ParentPath: parentPath,
                        Entries: entries);
                }
            }
        }
        catch (UnauthorizedAccessException)
        {
            response = new RemoteFileListResponseDto(
                SessionId: sessionId,
                CurrentPath: path ?? string.Empty,
                ParentPath: TryGetParentPath(path),
                Entries: new List<RemoteFileEntryDto>(),
                Error: "Acesso negado ao diretório solicitado.");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Erro ao listar arquivos em '{Path}' para sessão {SessionId}.", path, sessionId);
            response = new RemoteFileListResponseDto(
                SessionId: sessionId,
                CurrentPath: path ?? string.Empty,
                ParentPath: TryGetParentPath(path),
                Entries: new List<RemoteFileEntryDto>(),
                Error: $"Não foi possível listar o diretório: {ex.Message}");
        }

        if (connection.State == HubConnectionState.Connected)
        {
            await connection.InvokeAsync("SendFileList", response, ct);
        }
    }

    private async Task HandleReceiveFileChunkAsync(
        HubConnection connection,
        RemoteFileChunkDto? chunk,
        CancellationToken ct)
    {
        if (chunk is null || string.IsNullOrWhiteSpace(chunk.TransferId))
        {
            return;
        }

        var safeName = Path.GetFileName(chunk.FileName ?? string.Empty);
        if (string.IsNullOrWhiteSpace(safeName))
        {
            await SendTransferResultAsync(
                connection,
                new RemoteFileTransferResultDto(
                    chunk.SessionId,
                    chunk.TransferId,
                    "Upload",
                    chunk.FileName ?? string.Empty,
                    null,
                    false,
                    "Nome de arquivo inválido."),
                ct);
            return;
        }

        if (chunk.TotalSizeBytes > MaxFileTransferBytes)
        {
            await SendTransferResultAsync(
                connection,
                new RemoteFileTransferResultDto(
                    chunk.SessionId,
                    chunk.TransferId,
                    "Upload",
                    safeName,
                    null,
                    false,
                    "Arquivo excede o limite máximo permitido (100 MB)."),
                ct);
            return;
        }

        try
        {
            var targetDir = ResolveDefaultDownloadDirectory(chunk.RemoteDirectory);
            Directory.CreateDirectory(targetDir);

            var finalPath = Path.Combine(targetDir, safeName);
            var upload = _pendingUploads.GetOrAdd(chunk.TransferId, _ =>
            {
                var partPath = Path.Combine(targetDir, $".{safeName}.{chunk.TransferId}.part");
                var stream = new FileStream(partPath, FileMode.Create, FileAccess.Write, FileShare.None);
                return new PendingUpload(partPath, finalPath, stream);
            });

            var bytes = Convert.FromBase64String(chunk.DataBase64 ?? string.Empty);
            await upload.Stream.WriteAsync(bytes, ct);

            if (chunk.ChunkIndex >= chunk.TotalChunks - 1)
            {
                _pendingUploads.TryRemove(chunk.TransferId, out _);
                await upload.Stream.FlushAsync(ct);
                await upload.Stream.DisposeAsync();

                File.Move(upload.PartPath, upload.FinalPath, overwrite: true);

                _logger.LogInformation(
                    "Upload concluído na sessão {SessionId}: {FinalPath} ({Size} bytes).",
                    chunk.SessionId,
                    upload.FinalPath,
                    chunk.TotalSizeBytes);

                await SendTransferResultAsync(
                    connection,
                    new RemoteFileTransferResultDto(
                        chunk.SessionId,
                        chunk.TransferId,
                        "Upload",
                        safeName,
                        upload.FinalPath,
                        true,
                        "Arquivo enviado com sucesso."),
                    ct);
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Erro no upload '{FileName}' (TransferId={TransferId}).", safeName, chunk.TransferId);
            CleanupPendingUpload(chunk.TransferId);

            await SendTransferResultAsync(
                connection,
                new RemoteFileTransferResultDto(
                    chunk.SessionId,
                    chunk.TransferId,
                    "Upload",
                    safeName,
                    null,
                    false,
                    $"Falha ao salvar arquivo: {ex.Message}"),
                ct);
        }
    }

    private async Task HandleSendFileToViewerAsync(
        HubConnection connection,
        Guid sessionId,
        string remotePath,
        string transferId,
        CancellationToken ct)
    {
        var fileName = Path.GetFileName(remotePath ?? string.Empty);
        try
        {
            if (string.IsNullOrWhiteSpace(remotePath) || !File.Exists(remotePath))
            {
                await SendTransferResultAsync(
                    connection,
                    new RemoteFileTransferResultDto(
                        sessionId,
                        transferId,
                        "Download",
                        fileName,
                        remotePath,
                        false,
                        "Arquivo não encontrado no dispositivo remoto."),
                    ct);
                return;
            }

            var fileInfo = new FileInfo(remotePath);
            if (fileInfo.Length > MaxFileTransferBytes)
            {
                await SendTransferResultAsync(
                    connection,
                    new RemoteFileTransferResultDto(
                        sessionId,
                        transferId,
                        "Download",
                        fileInfo.Name,
                        fileInfo.FullName,
                        false,
                        "Arquivo excede o limite máximo permitido para download (100 MB)."),
                    ct);
                return;
            }

            var totalSize = fileInfo.Length;
            var totalChunks = Math.Max(1, (int)Math.Ceiling((double)totalSize / FileChunkSizeBytes));
            var buffer = new byte[FileChunkSizeBytes];

            await using var stream = new FileStream(fileInfo.FullName, FileMode.Open, FileAccess.Read, FileShare.Read);

            for (var chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++)
            {
                var bytesRead = await stream.ReadAsync(buffer.AsMemory(0, buffer.Length), ct);
                var dataBase64 = bytesRead > 0
                    ? Convert.ToBase64String(buffer, 0, bytesRead)
                    : string.Empty;

                var chunk = new RemoteFileChunkDto(
                    SessionId: sessionId,
                    TransferId: transferId,
                    FileName: fileInfo.Name,
                    RemoteDirectory: fileInfo.DirectoryName,
                    ChunkIndex: chunkIndex,
                    TotalChunks: totalChunks,
                    TotalSizeBytes: totalSize,
                    DataBase64: dataBase64);

                if (connection.State == HubConnectionState.Connected)
                {
                    await connection.InvokeAsync("SendFileChunkToViewer", chunk, ct);
                }
            }

            await SendTransferResultAsync(
                connection,
                new RemoteFileTransferResultDto(
                    sessionId,
                    transferId,
                    "Download",
                    fileInfo.Name,
                    fileInfo.FullName,
                    true,
                    "Download concluído."),
                ct);
        }
        catch (UnauthorizedAccessException)
        {
            await SendTransferResultAsync(
                connection,
                new RemoteFileTransferResultDto(
                    sessionId,
                    transferId,
                    "Download",
                    fileName,
                    remotePath,
                    false,
                    "Acesso negado ao arquivo solicitado."),
                ct);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Erro ao enviar arquivo '{RemotePath}' na sessão {SessionId}.", remotePath, sessionId);
            await SendTransferResultAsync(
                connection,
                new RemoteFileTransferResultDto(
                    sessionId,
                    transferId,
                    "Download",
                    fileName,
                    remotePath,
                    false,
                    $"Falha no download: {ex.Message}"),
                ct);
        }
    }

    private async Task HandleStreamFileToServerAsync(
        HubConnection connection,
        Guid sessionId,
        string remotePath,
        string transferId,
        string uploadChunkUrl,
        string uploadToken,
        CancellationToken ct)
    {
        var fileName = Path.GetFileName(remotePath ?? string.Empty);
        try
        {
            if (string.IsNullOrWhiteSpace(remotePath) || !File.Exists(remotePath))
            {
                await SendTransferResultAsync(
                    connection,
                    new RemoteFileTransferResultDto(
                        sessionId,
                        transferId,
                        "Download",
                        fileName,
                        remotePath,
                        false,
                        "Arquivo não encontrado no dispositivo remoto."),
                    ct);
                return;
            }

            var baseUri = ResolveServerBaseUri();
            using var httpClient = CreateStreamingHttpClient();
            var buffer = new byte[StreamChunkSizeBytes];
            long offset = 0;

            await using var fileStream = File.OpenRead(remotePath);
            while (true)
            {
                var bytesRead = await fileStream.ReadAsync(buffer.AsMemory(0, buffer.Length), ct);
                if (bytesRead <= 0)
                {
                    break;
                }

                var sep = uploadChunkUrl.Contains('?') ? "&" : "?";
                var relative = $"{uploadChunkUrl}{sep}offset={offset}&token={Uri.EscapeDataString(uploadToken ?? string.Empty)}";
                var requestUri = new Uri(baseUri, relative);

                Exception? lastError = null;
                var sent = false;

                for (var attempt = 1; attempt <= MaxStreamChunkRetries; attempt++)
                {
                    try
                    {
                        using var content = new ByteArrayContent(buffer, 0, bytesRead);
                        content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/octet-stream");

                        using var response = await httpClient.PutAsync(requestUri, content, ct);
                        response.EnsureSuccessStatusCode();
                        sent = true;
                        break;
                    }
                    catch (OperationCanceledException) when (ct.IsCancellationRequested)
                    {
                        throw;
                    }
                    catch (Exception ex) when (attempt < MaxStreamChunkRetries)
                    {
                        lastError = ex;
                        _logger.LogWarning(
                            ex,
                            "Falha transitória ao enviar chunk (offset={Offset}, tentativa {Attempt}/{Max}) do arquivo '{FileName}'.",
                            offset,
                            attempt,
                            MaxStreamChunkRetries,
                            fileName);
                        await Task.Delay(TimeSpan.FromMilliseconds(500 * attempt), ct);
                    }
                    catch (Exception ex)
                    {
                        lastError = ex;
                    }
                }

                if (!sent)
                {
                    throw new IOException($"Falha ao enviar chunk no offset {offset} após {MaxStreamChunkRetries} tentativas.", lastError);
                }

                offset += bytesRead;
            }

            _logger.LogInformation(
                "Streaming de download concluído na sessão {SessionId}: {RemotePath} ({Bytes} bytes).",
                sessionId,
                remotePath,
                offset);

            await SendTransferResultAsync(
                connection,
                new RemoteFileTransferResultDto(
                    sessionId,
                    transferId,
                    "Download",
                    fileName,
                    remotePath,
                    true,
                    "Arquivo pronto para download."),
                ct);
        }
        catch (UnauthorizedAccessException)
        {
            await SendTransferResultAsync(
                connection,
                new RemoteFileTransferResultDto(
                    sessionId,
                    transferId,
                    "Download",
                    fileName,
                    remotePath,
                    false,
                    "Acesso negado ao arquivo solicitado."),
                ct);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Erro no streaming de envio do arquivo '{RemotePath}' na sessão {SessionId}.", remotePath, sessionId);
            await SendTransferResultAsync(
                connection,
                new RemoteFileTransferResultDto(
                    sessionId,
                    transferId,
                    "Download",
                    fileName,
                    remotePath,
                    false,
                    $"Falha no download: {ex.Message}"),
                ct);
        }
    }

    private async Task HandleStreamFileFromServerAsync(
        HubConnection connection,
        Guid sessionId,
        string transferId,
        string fileName,
        string remoteDirectory,
        string downloadUrl,
        CancellationToken ct)
    {
        var safeName = Path.GetFileName(fileName ?? string.Empty);
        if (string.IsNullOrWhiteSpace(safeName))
        {
            await SendTransferResultAsync(
                connection,
                new RemoteFileTransferResultDto(
                    sessionId,
                    transferId,
                    "Upload",
                    fileName ?? string.Empty,
                    null,
                    false,
                    "Nome de arquivo inválido."),
                ct);
            return;
        }

        string? partPath = null;
        try
        {
            var targetDir = ResolveDefaultDownloadDirectory(remoteDirectory);
            Directory.CreateDirectory(targetDir);

            var finalPath = Path.Combine(targetDir, safeName);
            partPath = Path.Combine(targetDir, $".{safeName}.{transferId}.part");

            var baseUri = ResolveServerBaseUri();
            var requestUri = new Uri(baseUri, downloadUrl);
            using var httpClient = CreateStreamingHttpClient();

            using var response = await httpClient.GetAsync(requestUri, HttpCompletionOption.ResponseHeadersRead, ct);
            response.EnsureSuccessStatusCode();

            await using (var remoteStream = await response.Content.ReadAsStreamAsync(ct))
            await using (var fileStream = new FileStream(partPath, FileMode.Create, FileAccess.Write, FileShare.None, StreamChunkSizeBytes, useAsync: true))
            {
                await remoteStream.CopyToAsync(fileStream, StreamChunkSizeBytes, ct);
                await fileStream.FlushAsync(ct);
            }

            File.Move(partPath, finalPath, overwrite: true);
            partPath = null;

            _logger.LogInformation(
                "Streaming de upload concluído na sessão {SessionId}: {FinalPath}.",
                sessionId,
                finalPath);

            await SendTransferResultAsync(
                connection,
                new RemoteFileTransferResultDto(
                    sessionId,
                    transferId,
                    "Upload",
                    safeName,
                    finalPath,
                    true,
                    "Arquivo salvo com sucesso."),
                ct);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Erro no streaming de recebimento do arquivo '{FileName}' (TransferId={TransferId}).", safeName, transferId);
            if (!string.IsNullOrWhiteSpace(partPath))
            {
                try
                {
                    if (File.Exists(partPath))
                    {
                        File.Delete(partPath);
                    }
                }
                catch
                {
                    // Ignora falha ao remover arquivo parcial
                }
            }

            await SendTransferResultAsync(
                connection,
                new RemoteFileTransferResultDto(
                    sessionId,
                    transferId,
                    "Upload",
                    safeName,
                    null,
                    false,
                    $"Falha ao salvar arquivo: {ex.Message}"),
                ct);
        }
    }

    private Uri ResolveServerBaseUri()
    {
        var rawUrl = !string.IsNullOrWhiteSpace(_activeIdentity?.ServerUrl)
            ? _activeIdentity.ServerUrl
            : _options.Value.ServerUrl;

        if (string.IsNullOrWhiteSpace(rawUrl) || !Uri.TryCreate(rawUrl.TrimEnd('/'), UriKind.Absolute, out var baseUri))
        {
            throw new InvalidOperationException($"ServerUrl inválida para streaming de arquivo: '{rawUrl}'.");
        }

        return baseUri;
    }

    private HttpClient CreateStreamingHttpClient()
    {
        var handler = new HttpClientHandler();
        if (_options.Value.AllowInsecureTlsForLocalDev)
        {
            handler.ServerCertificateCustomValidationCallback = (req, _, _, errors) =>
            {
                if (errors == SslPolicyErrors.None)
                {
                    return true;
                }

                return req.RequestUri is not null && req.RequestUri.IsLoopback;
            };
        }

        var client = new HttpClient(handler)
        {
            Timeout = TimeSpan.FromMinutes(30)
        };

        if (_activeIdentity is not null)
        {
            client.DefaultRequestHeaders.Add(AgentIdHeader, _activeIdentity.DeviceId.ToString("D"));
            client.DefaultRequestHeaders.Add(AgentCredentialHeader, _activeIdentity.Credential);
        }

        return client;
    }

    private static async Task SendTransferResultAsync(
        HubConnection connection,
        RemoteFileTransferResultDto result,
        CancellationToken ct)
    {
        if (connection.State == HubConnectionState.Connected)
        {
            await connection.InvokeAsync("SendFileTransferResult", result, ct);
        }
    }

    private static string ResolveDefaultDownloadDirectory(string? remoteDirectory)
    {
        if (!string.IsNullOrWhiteSpace(remoteDirectory))
        {
            return Path.GetFullPath(remoteDirectory.Trim());
        }

        var userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        if (string.IsNullOrWhiteSpace(userProfile) ||
            userProfile.Contains("systemprofile", StringComparison.OrdinalIgnoreCase))
        {
            return @"C:\Users\Public\Downloads";
        }

        return Path.Combine(userProfile, "Downloads");
    }

    private static string TryGetParentPath(string? path)
    {
        if (string.IsNullOrWhiteSpace(path))
        {
            return string.Empty;
        }

        try
        {
            return Directory.GetParent(path)?.FullName ?? string.Empty;
        }
        catch
        {
            return string.Empty;
        }
    }

    private void CleanupPendingUpload(string transferId)
    {
        if (_pendingUploads.TryRemove(transferId, out var upload))
        {
            upload.DisposeAndDeletePart();
        }
    }

    private void CleanupAllPendingUploads()
    {
        foreach (var transferId in _pendingUploads.Keys.ToArray())
        {
            CleanupPendingUpload(transferId);
        }
    }

    private sealed class PendingUpload
    {
        public PendingUpload(string partPath, string finalPath, FileStream stream)
        {
            PartPath = partPath;
            FinalPath = finalPath;
            Stream = stream;
        }

        public string PartPath { get; }
        public string FinalPath { get; }
        public FileStream Stream { get; }

        public void DisposeAndDeletePart()
        {
            try
            {
                Stream.Dispose();
            }
            catch
            {
                // Ignora
            }

            try
            {
                if (File.Exists(PartPath))
                {
                    File.Delete(PartPath);
                }
            }
            catch
            {
                // Ignora
            }
        }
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
            var lastRtpSendTimestampTicks = 0L;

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

                var webRtcManager = _webRtcManager;
                if (webRtcManager is not null && webRtcManager.IsRtpVideoReady(session.SessionId))
                {
                    var forceKeyFrame = webRtcManager.ConsumeKeyFrameRequest(session.SessionId);
                    var vp8Result = await _desktopBackend.CaptureVp8FrameAsync(
                        session.SessionId,
                        normalizedSettings,
                        forceKeyFrame,
                        ct);

                    if (vp8Result.Success)
                    {
                        if (!vp8Result.SkippedUnchanged && vp8Result.Vp8Payload is { Length: > 0 })
                        {
                            var nowRtpTicks = Stopwatch.GetTimestamp();
                            uint durationRtpUnits;
                            if (lastRtpSendTimestampTicks == 0)
                            {
                                durationRtpUnits = (uint)Math.Clamp(Math.Round(90000.0 / targetFps), 1500.0, 90000.0);
                            }
                            else
                            {
                                var elapsedRtpSeconds = (nowRtpTicks - lastRtpSendTimestampTicks) / (double)Stopwatch.Frequency;
                                durationRtpUnits = (uint)Math.Clamp(elapsedRtpSeconds * 90000.0, 1500.0, 90000.0);
                            }

                            if (webRtcManager.TrySendVp8Rtp(session.SessionId, durationRtpUnits, vp8Result.Vp8Payload))
                            {
                                lastRtpSendTimestampTicks = nowRtpTicks;
                            }
                            else
                            {
                                lastRtpSendTimestampTicks = 0;
                            }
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
                                "Captura VP8 indisponível na sessão {SessionId}: {Error}",
                                session.SessionId,
                                vp8Result.ErrorMessage ?? "Erro desconhecido");
                        }

                        await Task.Delay(500, ct);
                        continue;
                    }
                }
                else
                {
                    lastRtpSendTimestampTicks = 0;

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
            // Se o DataChannel WebRTC P2P/TURN de vídeo estiver aberto, envia os bytes JPEG direto
            // (Brasil <-> Brasil via TURN 191.252.182.91), sem passar pela VPS nos EUA.
            if (_webRtcManager is not null &&
                _webRtcManager.IsVideoChannelOpen(sessionId) &&
                !string.IsNullOrEmpty(frame.ImageBase64))
            {
                var jpegBytes = Convert.FromBase64String(frame.ImageBase64);
                if (_webRtcManager.TrySendVideoFrame(sessionId, jpegBytes))
                {
                    return;
                }
            }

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

    private sealed class DelegatingTypedLogger<T> : ILogger<T>
    {
        private readonly ILogger _inner;

        public DelegatingTypedLogger(ILogger inner)
        {
            _inner = inner;
        }

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull =>
            _inner.BeginScope(state);

        public bool IsEnabled(LogLevel logLevel) =>
            _inner.IsEnabled(logLevel);

        public void Log<TState>(
            LogLevel logLevel,
            EventId eventId,
            TState state,
            Exception? exception,
            Func<TState, Exception?, string> formatter) =>
            _inner.Log(logLevel, eventId, state, exception, formatter);
    }
}
