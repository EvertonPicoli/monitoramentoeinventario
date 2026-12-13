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

    public Task StopSessionAsync(CancellationToken ct = default) => Task.CompletedTask;

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;
}

internal static class RemoteHelperIpcProtocol
{
    public static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Converters = { new JsonStringEnumConverter() }
    };

    public static readonly Encoding Utf8NoBom = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false);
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
    bool InputInjected = false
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

    private NamedPipeServerStream? _pipeServer;
    private StreamReader? _reader;
    private StreamWriter? _writer;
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

        return new ScreenCaptureResult(response.Success, response.Frame, response.Error);
    }

    public async Task<bool> InjectInputAsync(RemoteInputEventDto input, int monitorIndex = 0, CancellationToken ct = default)
    {
        var response = await SendCommandAsync(
            new HelperIpcRequest(
                Command: "input",
                Input: input,
                MonitorIndex: monitorIndex),
            ct);

        return response?.Success == true && response.InputInjected;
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
        }
    }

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
            _helperProcess is { HasExited: false } &&
            _helperSessionId == activeSessionId;

        if (isHealthy)
        {
            return true;
        }

        await TearDownHelperLockedAsync(sendStopCommand: false);

        var pipeName = $"InfraWatch.RemoteHelper.{Guid.NewGuid():N}";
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

            if (!DuplicateTokenEx(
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
                outBufferSize: 64 * 1024,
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

            await _pipeServer.WaitForConnectionAsync(connectTimeoutCts.Token);
            _reader = new StreamReader(_pipeServer, RemoteHelperIpcProtocol.Utf8NoBom, detectEncodingFromByteOrderMarks: false, bufferSize: 65536, leaveOpen: true);
            _writer = new StreamWriter(_pipeServer, RemoteHelperIpcProtocol.Utf8NoBom, bufferSize: 16384, leaveOpen: true)
            {
                AutoFlush = false
            };

            _logger.LogInformation("Remote helper iniciado com sucesso na SessionId={SessionId} (PID={Pid}).", activeSessionId, procInfo.dwProcessId);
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

        var capture = new WindowsScreenCapture();
        var injector = new WindowsInputInjector(capture);

        try
        {
            await using var pipeClient = new NamedPipeClientStream(
                serverName: ".",
                pipeName: pipeName,
                direction: PipeDirection.InOut,
                options: PipeOptions.Asynchronous);

            await pipeClient.ConnectAsync(timeout: 10_000, ct);

            using var reader = new StreamReader(pipeClient, RemoteHelperIpcProtocol.Utf8NoBom, detectEncodingFromByteOrderMarks: false, bufferSize: 16384, leaveOpen: true);
            using var writer = new StreamWriter(pipeClient, RemoteHelperIpcProtocol.Utf8NoBom, bufferSize: 1024 * 1024, leaveOpen: true)
            {
                AutoFlush = false
            };

            while (!ct.IsCancellationRequested && pipeClient.IsConnected)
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
                    await WriteResponseAsync(writer, new HelperIpcResponse(false, $"Payload IPC inválido: {ex.Message}"), ct);
                    continue;
                }

                if (req is null)
                {
                    continue;
                }

                if (string.Equals(req.Command, "stop", StringComparison.OrdinalIgnoreCase))
                {
                    await WriteResponseAsync(writer, new HelperIpcResponse(true), ct);
                    break;
                }

                var response = HandleRequest(req, capture, injector);
                await WriteResponseAsync(writer, response, ct);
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
                    Frame: result.Frame);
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
