using System.ComponentModel;
using System.Diagnostics;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using InfraWatch.Agent.Remote.Capture;
using InfraWatch.Agent.Remote.Input;
using InfraWatch.Contracts.Remote;
using Microsoft.Extensions.Logging;

namespace InfraWatch.Agent.Remote.Session;

public interface IRemoteDesktopBackend : IAsyncDisposable
{
    bool IsSession0Bridge { get; }
    Task<IReadOnlyList<RemoteMonitorInfoDto>> GetMonitorsAsync(CancellationToken ct = default);
    Task<ScreenCaptureResult> CaptureFrameAsync(Guid sessionId, RemoteStreamSettingsDto settings, long sequenceNumber, CancellationToken ct = default);
    Task<bool> InjectInputAsync(RemoteInputEventDto input, int monitorIndex = 0, CancellationToken ct = default);
    Task StopSessionAsync(CancellationToken ct = default);
}

[SupportedOSPlatform("windows")]
public static class RemoteDesktopBackendFactory
{
    public static IRemoteDesktopBackend Create(ILoggerFactory loggerFactory)
    {
        var sessionId = Process.GetCurrentProcess().SessionId;
        if (sessionId == 0)
        {
            return new Session0HelperDesktopBackend(loggerFactory.CreateLogger<Session0HelperDesktopBackend>());
        }

        return new DirectDesktopBackend(loggerFactory.CreateLogger<WindowsInputInjector>());
    }
}

[SupportedOSPlatform("windows")]
public sealed class DirectDesktopBackend : IRemoteDesktopBackend
{
    private readonly WindowsScreenCapture _capture;
    private readonly WindowsInputInjector _injector;

    public DirectDesktopBackend(ILogger<WindowsInputInjector>? inputLogger = null)
    {
        _capture = new WindowsScreenCapture();
        _injector = new WindowsInputInjector(_capture, inputLogger);
    }

    public bool IsSession0Bridge => false;

    public Task<IReadOnlyList<RemoteMonitorInfoDto>> GetMonitorsAsync(CancellationToken ct = default)
    {
        IReadOnlyList<RemoteMonitorInfoDto> monitors = _capture.GetMonitors();
        return Task.FromResult(monitors);
    }

    public Task<ScreenCaptureResult> CaptureFrameAsync(
        Guid sessionId,
        RemoteStreamSettingsDto settings,
        long sequenceNumber,
        CancellationToken ct = default)
    {
        var result = _capture.CaptureFrame(sessionId, settings, sequenceNumber);
        return Task.FromResult(result);
    }

    public Task<bool> InjectInputAsync(RemoteInputEventDto input, int monitorIndex = 0, CancellationToken ct = default)
    {
        var ok = _injector.Inject(input, monitorIndex);
        return Task.FromResult(ok);
    }

    public Task StopSessionAsync(CancellationToken ct = default)
    {
        _capture.ResetFrameDeduplication();
        return Task.CompletedTask;
    }

    public ValueTask DisposeAsync()
    {
        _capture.Dispose();
        return ValueTask.CompletedTask;
    }
}

internal static class RemoteHelperIpcProtocol
{
    public const int DefaultPipeBufferSize = 65536;

    public static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Converters = { new JsonStringEnumConverter() }
    };

    public static readonly Encoding Utf8NoBom = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false);

    public static string GetInputPipeName(string mainPipeName) => $"{mainPipeName}.input";
}

internal sealed record HelperIpcRequest(
    string Command,
    Guid? SessionId = null,
    RemoteStreamSettingsDto? Settings = null,
    long? SequenceNumber = null,
    RemoteInputEventDto? Input = null,
    int MonitorIndex = 0
);

internal sealed record HelperIpcResponse(
    bool Success,
    string? Error = null,
    List<RemoteMonitorInfoDto>? Monitors = null,
    RemoteFrameDto? Frame = null,
    bool InputInjected = false,
    bool SkippedUnchanged = false
);

[SupportedOSPlatform("windows")]
public sealed class Session0HelperDesktopBackend : IRemoteDesktopBackend
{
    private const uint NoActiveSession = 0xFFFFFFFF;
    private const uint MaximumAllowed = 0x02000000;
    private const int SecurityImpersonation = 2;
    private const int TokenPrimary = 1;
    private const uint CreateNoWindow = 0x08000000;
    private const uint CreateUnicodeEnvironment = 0x00000400;

    private readonly ILogger<Session0HelperDesktopBackend> _logger;
    private readonly SemaphoreSlim _ipcLock = new(1, 1);
    private readonly SemaphoreSlim _inputLock = new(1, 1);

    // Canal principal persistente (captura + controle)
    private NamedPipeServerStream? _pipeServer;
    private StreamReader? _reader;
    private StreamWriter? _writer;

    // Canal dedicado persistente de baixa latência para comandos de input (mouse/teclado)
    private NamedPipeServerStream? _inputPipeServer;
    private StreamReader? _inputReader;
    private StreamWriter? _inputWriter;

    private Process? _helperProcess;
    private uint _helperSessionId = NoActiveSession;
    private bool _disposed;

    public Session0HelperDesktopBackend(ILogger<Session0HelperDesktopBackend> logger)
    {
        _logger = logger;
    }

    public bool IsSession0Bridge => true;

    public async Task<IReadOnlyList<RemoteMonitorInfoDto>> GetMonitorsAsync(CancellationToken ct = default)
    {
        var response = await SendCommandAsync(new HelperIpcRequest("monitors"), ct);
        return response?.Success == true && response.Monitors is not null
            ? response.Monitors
            : Array.Empty<RemoteMonitorInfoDto>();
    }

    public async Task<ScreenCaptureResult> CaptureFrameAsync(
        Guid sessionId,
        RemoteStreamSettingsDto settings,
        long sequenceNumber,
        CancellationToken ct = default)
    {
        var response = await SendCommandAsync(
            new HelperIpcRequest(
                Command: "capture",
                SessionId: sessionId,
                Settings: settings,
                SequenceNumber: sequenceNumber),
            ct);

        if (response is null)
        {
            return new ScreenCaptureResult(
                Success: false,
                Frame: null,
                ErrorMessage: "Sem comunicação com o helper de desktop na sessão ativa do usuário.");
        }

        return new ScreenCaptureResult(
            response.Success,
            response.Frame,
            response.Error,
            response.SkippedUnchanged);
    }

    public async Task<bool> InjectInputAsync(RemoteInputEventDto input, int monitorIndex = 0, CancellationToken ct = default)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);

        // Garante que o helper está ativo sem segurar _inputLock (evita qualquer risco de deadlock)
        if (!IsInputChannelReady())
        {
            await _ipcLock.WaitAsync(ct);
            try
            {
                if (!await EnsureHelperRunningLockedAsync(ct))
                {
                    return false;
                }
            }
            finally
            {
                _ipcLock.Release();
            }
        }

        var request = new HelperIpcRequest(
            Command: "input",
            Input: input,
            MonitorIndex: monitorIndex);

        // Envia pelo canal dedicado de input (não bloqueado pela captura de frames)
        await _inputLock.WaitAsync(ct);
        try
        {
            if (_inputPipeServer is not { IsConnected: true } || _inputWriter is null || _inputReader is null)
            {
                return false;
            }

            var json = JsonSerializer.Serialize(request, RemoteHelperIpcProtocol.JsonOptions);
            await _inputWriter.WriteLineAsync(json.AsMemory(), ct);
            await _inputWriter.FlushAsync(ct);

            var responseLine = await _inputReader.ReadLineAsync(ct);
            if (string.IsNullOrWhiteSpace(responseLine))
            {
                return false;
            }

            var response = JsonSerializer.Deserialize<HelperIpcResponse>(responseLine, RemoteHelperIpcProtocol.JsonOptions);
            return response?.Success == true && response.InputInjected;
        }
        catch (IOException ex)
        {
            _logger.LogDebug(ex, "Falha de I/O no canal rápido de input do helper Session 0.");
            return false;
        }
        finally
        {
            _inputLock.Release();
        }
    }

    public async Task StopSessionAsync(CancellationToken ct = default)
    {
        await _ipcLock.WaitAsync(ct);
        try
        {
            await TearDownHelperLockedAsync(sendStopCommand: true);
        }
        finally
        {
            _ipcLock.Release();
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (_disposed)
        {
            return;
        }

        _disposed = true;
        await _ipcLock.WaitAsync();
        try
        {
            await TearDownHelperLockedAsync(sendStopCommand: true);
        }
        finally
        {
            _ipcLock.Release();
            _ipcLock.Dispose();
            _inputLock.Dispose();
        }
    }

    private bool IsInputChannelReady() =>
        _inputPipeServer is { IsConnected: true } &&
        _inputWriter is not null &&
        _inputReader is not null &&
        _helperProcess is { HasExited: false };

    private async Task<HelperIpcResponse?> SendCommandAsync(HelperIpcRequest request, CancellationToken ct)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);

        await _ipcLock.WaitAsync(ct);
        try
        {
            if (!await EnsureHelperRunningLockedAsync(ct))
            {
                return new HelperIpcResponse(
                    Success: false,
                    Error: "Nenhuma sessão interativa de usuário ativa disponível para captura em Session 0.");
            }

            if (_writer is null || _reader is null)
            {
                return new HelperIpcResponse(false, "Canal IPC com o helper não inicializado.");
            }

            try
            {
                var json = JsonSerializer.Serialize(request, RemoteHelperIpcProtocol.JsonOptions);
                await _writer.WriteLineAsync(json.AsMemory(), ct);
                await _writer.FlushAsync(ct);

                var responseLine = await _reader.ReadLineAsync(ct);
                if (string.IsNullOrWhiteSpace(responseLine))
                {
                    await TearDownHelperLockedAsync(sendStopCommand: false);
                    return new HelperIpcResponse(false, "Helper de sessão interativa encerrou a conexão inesperadamente.");
                }

                return JsonSerializer.Deserialize<HelperIpcResponse>(responseLine, RemoteHelperIpcProtocol.JsonOptions);
            }
            catch (IOException ex)
            {
                _logger.LogWarning(ex, "Falha de I/O no NamedPipe do helper Session 0. Reciclando helper.");
                await TearDownHelperLockedAsync(sendStopCommand: false);
                return new HelperIpcResponse(false, $"Falha de comunicação IPC com helper: {ex.Message}");
            }
        }
        finally
        {
            _ipcLock.Release();
        }
    }

    private async Task<bool> EnsureHelperRunningLockedAsync(CancellationToken ct)
    {
        var activeSessionId = WTSGetActiveConsoleSessionId();
        if (activeSessionId == NoActiveSession)
        {
            await TearDownHelperLockedAsync(sendStopCommand: false);
            return false;
        }

        var isHealthy =
            _pipeServer is { IsConnected: true } &&
            _inputPipeServer is { IsConnected: true } &&
            _helperProcess is { HasExited: false } &&
            _helperSessionId == activeSessionId;

        if (isHealthy)
        {
            return true;
        }

        await TearDownHelperLockedAsync(sendStopCommand: false);

        var pipeName = $"InfraWatch.RemoteHelper.{Guid.NewGuid():N}";
        var inputPipeName = RemoteHelperIpcProtocol.GetInputPipeName(pipeName);
        var exePath = Environment.ProcessPath;
        if (string.IsNullOrWhiteSpace(exePath))
        {
            _logger.LogError("Não foi possível resolver Environment.ProcessPath para lançar o remote-helper.");
            return false;
        }

        nint userToken = nint.Zero;
        nint primaryToken = nint.Zero;
        nint envBlock = nint.Zero;

        try
        {
            if (!WTSQueryUserToken(activeSessionId, out userToken))
            {
                var err = Marshal.GetLastWin32Error();
                _logger.LogWarning("WTSQueryUserToken falhou para SessionId={SessionId} (Win32Error={Error}).", activeSessionId, err);
                return false;
            }

            if (!TryCreateElevatedSystemSessionToken(activeSessionId, out primaryToken) &&
                !DuplicateTokenEx(
                    userToken,
                    MaximumAllowed,
                    nint.Zero,
                    SecurityImpersonation,
                    TokenPrimary,
                    out primaryToken))
            {
                var err = Marshal.GetLastWin32Error();
                _logger.LogWarning("DuplicateTokenEx falhou (Win32Error={Error}).", err);
                return false;
            }

            var pipeSecurity = BuildPipeSecurity(userToken);
            _pipeServer = NamedPipeServerStreamAcl.Create(
                pipeName,
                PipeDirection.InOut,
                maxNumberOfServerInstances: 1,
                PipeTransmissionMode.Byte,
                PipeOptions.Asynchronous,
                inBufferSize: 1024 * 1024,
                outBufferSize: RemoteHelperIpcProtocol.DefaultPipeBufferSize,
                pipeSecurity);

            _inputPipeServer = NamedPipeServerStreamAcl.Create(
                inputPipeName,
                PipeDirection.InOut,
                maxNumberOfServerInstances: 1,
                PipeTransmissionMode.Byte,
                PipeOptions.Asynchronous,
                inBufferSize: RemoteHelperIpcProtocol.DefaultPipeBufferSize,
                outBufferSize: RemoteHelperIpcProtocol.DefaultPipeBufferSize,
                pipeSecurity);

            CreateEnvironmentBlock(out envBlock, primaryToken, bInherit: false);

            var startupInfo = new STARTUPINFO
            {
                cb = Marshal.SizeOf<STARTUPINFO>(),
                lpDesktop = @"winsta0\default"
            };

            var commandLine = $"\"{exePath}\" --remote-helper --pipe {pipeName}";
            var creationFlags = CreateNoWindow | (envBlock != nint.Zero ? CreateUnicodeEnvironment : 0u);

            if (!CreateProcessAsUserW(
                    primaryToken,
                    exePath,
                    commandLine,
                    nint.Zero,
                    nint.Zero,
                    bInheritHandles: false,
                    creationFlags,
                    envBlock,
                    Path.GetDirectoryName(exePath),
                    ref startupInfo,
                    out var procInfo))
            {
                var err = Marshal.GetLastWin32Error();
                _logger.LogWarning("CreateProcessAsUserW falhou para SessionId={SessionId} (Win32Error={Error}).", activeSessionId, err);
                await TearDownHelperLockedAsync(sendStopCommand: false);
                return false;
            }

            CloseHandle(procInfo.hThread);
            CloseHandle(procInfo.hProcess);

            try
            {
                _helperProcess = Process.GetProcessById(procInfo.dwProcessId);
            }
            catch
            {
                _helperProcess = null;
            }

            _helperSessionId = activeSessionId;

            using var connectTimeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            connectTimeoutCts.CancelAfter(TimeSpan.FromSeconds(10));

            await Task.WhenAll(
                _pipeServer.WaitForConnectionAsync(connectTimeoutCts.Token),
                _inputPipeServer.WaitForConnectionAsync(connectTimeoutCts.Token));

            _reader = new StreamReader(
                _pipeServer,
                RemoteHelperIpcProtocol.Utf8NoBom,
                detectEncodingFromByteOrderMarks: false,
                bufferSize: RemoteHelperIpcProtocol.DefaultPipeBufferSize,
                leaveOpen: true);
            _writer = new StreamWriter(
                _pipeServer,
                RemoteHelperIpcProtocol.Utf8NoBom,
                bufferSize: RemoteHelperIpcProtocol.DefaultPipeBufferSize,
                leaveOpen: true)
            {
                AutoFlush = false
            };

            await _inputLock.WaitAsync(ct);
            try
            {
                _inputReader = new StreamReader(
                    _inputPipeServer,
                    RemoteHelperIpcProtocol.Utf8NoBom,
                    detectEncodingFromByteOrderMarks: false,
                    bufferSize: RemoteHelperIpcProtocol.DefaultPipeBufferSize,
                    leaveOpen: true);
                _inputWriter = new StreamWriter(
                    _inputPipeServer,
                    RemoteHelperIpcProtocol.Utf8NoBom,
                    bufferSize: RemoteHelperIpcProtocol.DefaultPipeBufferSize,
                    leaveOpen: true)
                {
                    AutoFlush = false
                };
            }
            finally
            {
                _inputLock.Release();
            }

            _logger.LogInformation("Remote helper iniciado com sucesso na SessionId={SessionId} (PID={Pid}) com canal dedicado de input.", activeSessionId, procInfo.dwProcessId);
            return true;
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            _logger.LogWarning("Timeout aguardando conexão do remote-helper via NamedPipe.");
            await TearDownHelperLockedAsync(sendStopCommand: false);
            return false;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Erro ao inicializar remote-helper na sessão interativa.");
            await TearDownHelperLockedAsync(sendStopCommand: false);
            return false;
        }
        finally
        {
            if (envBlock != nint.Zero)
            {
                DestroyEnvironmentBlock(envBlock);
            }

            if (primaryToken != nint.Zero)
            {
                CloseHandle(primaryToken);
            }

            if (userToken != nint.Zero)
            {
                CloseHandle(userToken);
            }
        }
    }

    private static PipeSecurity BuildPipeSecurity(nint userToken)
    {
        var security = new PipeSecurity();
        security.AddAccessRule(new PipeAccessRule(
            new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
            PipeAccessRights.FullControl,
            AccessControlType.Allow));
        security.AddAccessRule(new PipeAccessRule(
            new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null),
            PipeAccessRights.FullControl,
            AccessControlType.Allow));

        try
        {
            using var identity = new WindowsIdentity(userToken);
            if (identity.User is not null)
            {
                security.AddAccessRule(new PipeAccessRule(
                    identity.User,
                    PipeAccessRights.ReadWrite,
                    AccessControlType.Allow));
            }
        }
        catch
        {
            security.AddAccessRule(new PipeAccessRule(
                new SecurityIdentifier(WellKnownSidType.AuthenticatedUserSid, null),
                PipeAccessRights.ReadWrite,
                AccessControlType.Allow));
        }

        return security;
    }

    private async Task TearDownHelperLockedAsync(bool sendStopCommand)
    {
        if (sendStopCommand && _writer is not null && _pipeServer is { IsConnected: true })
        {
            try
            {
                var stopJson = JsonSerializer.Serialize(new HelperIpcRequest("stop"), RemoteHelperIpcProtocol.JsonOptions);
                await _writer.WriteLineAsync(stopJson);
                await _writer.FlushAsync();
            }
            catch
            {
                // Ignora erro ao enviar stop durante teardown
            }
        }

        // Fecha o canal dedicado de input sob _inputLock (ordem fixa: _ipcLock -> _inputLock)
        await _inputLock.WaitAsync();
        try
        {
            _inputWriter?.Dispose();
            _inputWriter = null;

            _inputReader?.Dispose();
            _inputReader = null;

            if (_inputPipeServer is not null)
            {
                try
                {
                    await _inputPipeServer.DisposeAsync();
                }
                catch
                {
                    // Ignora erro no dispose do pipe de input
                }

                _inputPipeServer = null;
            }
        }
        finally
        {
            _inputLock.Release();
        }

        _writer?.Dispose();
        _writer = null;

        _reader?.Dispose();
        _reader = null;

        if (_pipeServer is not null)
        {
            try
            {
                await _pipeServer.DisposeAsync();
            }
            catch
            {
                // Ignora erro no dispose do pipe
            }

            _pipeServer = null;
        }

        if (_helperProcess is not null)
        {
            try
            {
                if (!_helperProcess.HasExited)
                {
                    if (!_helperProcess.WaitForExit(1500))
                    {
                        _helperProcess.Kill(entireProcessTree: true);
                    }
                }
            }
            catch
            {
                // Processo já finalizado
            }
            finally
            {
                _helperProcess.Dispose();
                _helperProcess = null;
            }
        }

        _helperSessionId = NoActiveSession;
    }

    [DllImport("kernel32.dll")]
    private static extern uint WTSGetActiveConsoleSessionId();

    [DllImport("wtsapi32.dll", SetLastError = true)]
    private static extern bool WTSQueryUserToken(uint sessionId, out nint phToken);

    private bool TryCreateElevatedSystemSessionToken(uint sessionId, out nint elevatedToken)
    {
        elevatedToken = nint.Zero;
        nint selfToken = nint.Zero;
        try
        {
            if (!OpenProcessToken(GetCurrentProcess(), TokenDuplicate | TokenQuery | TokenAssignPrimary, out selfToken))
            {
                return false;
            }

            if (!DuplicateTokenEx(
                    selfToken,
                    MaximumAllowed,
                    nint.Zero,
                    SecurityImpersonation,
                    TokenPrimary,
                    out elevatedToken))
            {
                return false;
            }

            uint targetSession = sessionId;
            if (!SetTokenInformation(elevatedToken, TokenSessionId, ref targetSession, sizeof(uint)))
            {
                var err = Marshal.GetLastWin32Error();
                _logger.LogDebug("SetTokenInformation(TokenSessionId={SessionId}) falhou (Win32Error={Error}); usando token do usuário.", sessionId, err);
                CloseHandle(elevatedToken);
                elevatedToken = nint.Zero;
                return false;
            }

            _logger.LogInformation("Remote-helper será iniciado com token elevado (SYSTEM) na SessionId={SessionId} para suportar UIPI/Task Manager.", sessionId);
            return true;
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Falha ao criar token elevado SYSTEM; usando fallback do usuário.");
            if (elevatedToken != nint.Zero)
            {
                CloseHandle(elevatedToken);
                elevatedToken = nint.Zero;
            }
            return false;
        }
        finally
        {
            if (selfToken != nint.Zero)
            {
                CloseHandle(selfToken);
            }
        }
    }

    private const uint TokenAssignPrimary = 0x0001;
    private const uint TokenDuplicate = 0x0002;
    private const uint TokenQuery = 0x0008;
    private const int TokenSessionId = 12;

    [DllImport("kernel32.dll")]
    private static extern nint GetCurrentProcess();

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool OpenProcessToken(nint processHandle, uint desiredAccess, out nint tokenHandle);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool SetTokenInformation(
        nint tokenHandle,
        int tokenInformationClass,
        ref uint tokenInformation,
        uint tokenInformationLength);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool DuplicateTokenEx(
        nint hExistingToken,
        uint dwDesiredAccess,
        nint lpTokenAttributes,
        int impersonationLevel,
        int tokenType,
        out nint phNewToken);

    [DllImport("userenv.dll", SetLastError = true)]
    private static extern bool CreateEnvironmentBlock(out nint lpEnvironment, nint hToken, bool bInherit);

    [DllImport("userenv.dll", SetLastError = true)]
    private static extern bool DestroyEnvironmentBlock(nint lpEnvironment);

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcessAsUserW(
        nint hToken,
        string? lpApplicationName,
        string? lpCommandLine,
        nint lpProcessAttributes,
        nint lpThreadAttributes,
        bool bInheritHandles,
        uint dwCreationFlags,
        nint lpEnvironment,
        string? lpCurrentDirectory,
        ref STARTUPINFO lpStartupInfo,
        out PROCESS_INFORMATION lpProcessInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(nint hObject);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct STARTUPINFO
    {
        public int cb;
        public string? lpReserved;
        public string? lpDesktop;
        public string? lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public int dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public nint lpReserved2;
        public nint hStdInput;
        public nint hStdOutput;
        public nint hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_INFORMATION
    {
        public nint hProcess;
        public nint hThread;
        public int dwProcessId;
        public int dwThreadId;
    }
}

[SupportedOSPlatform("windows")]
public static class RemoteHelperHost
{
    public static async Task<int> RunAsync(string pipeName, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(pipeName))
        {
            Console.Error.WriteLine("[RemoteHelper] Nome do pipe inválido.");
            return 2;
        }

        using var capture = new WindowsScreenCapture();
        var injector = new WindowsInputInjector(capture);
        var inputPipeName = RemoteHelperIpcProtocol.GetInputPipeName(pipeName);

        try
        {
            await using var pipeClient = new NamedPipeClientStream(
                serverName: ".",
                pipeName: pipeName,
                direction: PipeDirection.InOut,
                options: PipeOptions.Asynchronous);

            await using var inputPipeClient = new NamedPipeClientStream(
                serverName: ".",
                pipeName: inputPipeName,
                direction: PipeDirection.InOut,
                options: PipeOptions.Asynchronous);

            await Task.WhenAll(
                pipeClient.ConnectAsync(timeout: 10_000, ct),
                inputPipeClient.ConnectAsync(timeout: 10_000, ct));

            using var sessionCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            var inputLoopTask = RunInputLoopAsync(inputPipeClient, injector, sessionCts.Token);

            using var reader = new StreamReader(
                pipeClient,
                RemoteHelperIpcProtocol.Utf8NoBom,
                detectEncodingFromByteOrderMarks: false,
                bufferSize: RemoteHelperIpcProtocol.DefaultPipeBufferSize,
                leaveOpen: true);
            using var writer = new StreamWriter(
                pipeClient,
                RemoteHelperIpcProtocol.Utf8NoBom,
                bufferSize: RemoteHelperIpcProtocol.DefaultPipeBufferSize,
                leaveOpen: true)
            {
                AutoFlush = false
            };

            try
            {
                while (!sessionCts.Token.IsCancellationRequested && pipeClient.IsConnected)
                {
                    var line = await reader.ReadLineAsync(sessionCts.Token);
                    if (line is null)
                    {
                        break;
                    }

                    if (string.IsNullOrWhiteSpace(line))
                    {
                        continue;
                    }

                    HelperIpcRequest? req;
                    try
                    {
                        req = JsonSerializer.Deserialize<HelperIpcRequest>(line, RemoteHelperIpcProtocol.JsonOptions);
                    }
                    catch (Exception ex)
                    {
                        await WriteResponseAsync(writer, new HelperIpcResponse(false, $"Payload IPC inválido: {ex.Message}"), sessionCts.Token);
                        continue;
                    }

                    if (req is null)
                    {
                        continue;
                    }

                    if (string.Equals(req.Command, "stop", StringComparison.OrdinalIgnoreCase))
                    {
                        await WriteResponseAsync(writer, new HelperIpcResponse(true), sessionCts.Token);
                        break;
                    }

                    var response = HandleRequest(req, capture, injector);
                    await WriteResponseAsync(writer, response, sessionCts.Token);
                }
            }
            finally
            {
                sessionCts.Cancel();
                try
                {
                    await inputLoopTask.WaitAsync(TimeSpan.FromSeconds(2));
                }
                catch
                {
                    // Encerramento normal do loop de input
                }
            }

            return 0;
        }
        catch (OperationCanceledException)
        {
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[RemoteHelper] Erro fatal: {ex.Message}");
            return 1;
        }
    }

    private static async Task RunInputLoopAsync(
        NamedPipeClientStream inputPipeClient,
        WindowsInputInjector injector,
        CancellationToken ct)
    {
        using var reader = new StreamReader(
            inputPipeClient,
            RemoteHelperIpcProtocol.Utf8NoBom,
            detectEncodingFromByteOrderMarks: false,
            bufferSize: RemoteHelperIpcProtocol.DefaultPipeBufferSize,
            leaveOpen: true);
        using var writer = new StreamWriter(
            inputPipeClient,
            RemoteHelperIpcProtocol.Utf8NoBom,
            bufferSize: RemoteHelperIpcProtocol.DefaultPipeBufferSize,
            leaveOpen: true)
        {
            AutoFlush = false
        };

        try
        {
            while (!ct.IsCancellationRequested && inputPipeClient.IsConnected)
            {
                var line = await reader.ReadLineAsync(ct);
                if (line is null)
                {
                    break;
                }

                if (string.IsNullOrWhiteSpace(line))
                {
                    continue;
                }

                HelperIpcRequest? req;
                try
                {
                    req = JsonSerializer.Deserialize<HelperIpcRequest>(line, RemoteHelperIpcProtocol.JsonOptions);
                }
                catch (Exception ex)
                {
                    await WriteResponseAsync(writer, new HelperIpcResponse(false, $"Payload IPC de input inválido: {ex.Message}"), ct);
                    continue;
                }

                if (req?.Input is null)
                {
                    await WriteResponseAsync(writer, new HelperIpcResponse(false, Error: "Evento de input ausente."), ct);
                    continue;
                }

                var ok = injector.Inject(req.Input, req.MonitorIndex);
                await WriteResponseAsync(writer, new HelperIpcResponse(true, InputInjected: ok), ct);
            }
        }
        catch (OperationCanceledException)
        {
            // Encerramento normal
        }
        catch (IOException)
        {
            // Pipe fechado pelo servidor
        }
    }

    private static HelperIpcResponse HandleRequest(
        HelperIpcRequest req,
        WindowsScreenCapture capture,
        WindowsInputInjector injector)
    {
        switch (req.Command.ToLowerInvariant())
        {
            case "monitors":
                return new HelperIpcResponse(true, Monitors: capture.GetMonitors());

            case "capture":
            {
                var sessionId = req.SessionId ?? Guid.Empty;
                var settings = req.Settings ?? new RemoteStreamSettingsDto();
                var seq = req.SequenceNumber ?? 0;
                var result = capture.CaptureFrame(sessionId, settings, seq);
                return new HelperIpcResponse(
                    Success: result.Success,
                    Error: result.ErrorMessage,
                    Frame: result.Frame,
                    SkippedUnchanged: result.SkippedUnchanged);
            }

            case "input":
            {
                if (req.Input is null)
                {
                    return new HelperIpcResponse(false, Error: "Evento de input ausente.");
                }

                var ok = injector.Inject(req.Input, req.MonitorIndex);
                return new HelperIpcResponse(true, InputInjected: ok);
            }

            default:
                return new HelperIpcResponse(false, Error: $"Comando IPC desconhecido: '{req.Command}'.");
        }
    }

    private static async Task WriteResponseAsync(StreamWriter writer, HelperIpcResponse response, CancellationToken ct)
    {
        var json = JsonSerializer.Serialize(response, RemoteHelperIpcProtocol.JsonOptions);
        await writer.WriteLineAsync(json.AsMemory(), ct);
        await writer.FlushAsync(ct);
    }
}
