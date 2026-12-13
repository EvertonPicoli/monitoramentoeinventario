using System.Runtime.Versioning;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text.Json;
using System.Text.Json.Serialization;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Agent.Core.Configuration;
using InfraWatch.Agent.Core.Models;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace InfraWatch.Agent.Storage.Status;

/// <summary>
/// Persiste o snapshot não-sensível status.json em %ProgramData%\InfraWatch\Agent\status.json
/// com permissão somente leitura para BUILTIN\Users, permitindo que o InfraWatch.Agent.Tray
/// leia o estado do agente sem privilégios administrativos e sem acessar o arquivo DPAPI.
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class AgentPublicStatusStore : IAgentStatusTracker
{
    public const string StatusFileName = "status.json";

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        WriteIndented = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    private readonly object _sync = new();
    private readonly string _statusFilePath;
    private readonly ILogger<AgentPublicStatusStore> _logger;
    private AgentPublicStatus _current = new();

    public AgentPublicStatusStore(IOptions<AgentOptions> options, ILogger<AgentPublicStatusStore> logger)
    {
        _logger = logger;
        var dataDir = options.Value.DataDirectory;
        Directory.CreateDirectory(dataDir);
        _statusFilePath = Path.Combine(dataDir, StatusFileName);

        var existing = TryRead(dataDir);
        if (existing is not null)
        {
            _current = existing;
        }
    }

    public void SetEnrolled(Guid deviceId, string? serverUrl)
    {
        UpdateAndPersist(prev => prev with
        {
            Enrolled = true,
            DeviceId = deviceId,
            ServerUrl = string.IsNullOrWhiteSpace(serverUrl) ? prev.ServerUrl : serverUrl.TrimEnd('/'),
            UpdatedAtUtc = DateTimeOffset.UtcNow
        });
    }

    public void SetNotEnrolled(string? serverUrl)
    {
        UpdateAndPersist(prev => prev with
        {
            Enrolled = false,
            DeviceId = null,
            ServerUrl = string.IsNullOrWhiteSpace(serverUrl) ? prev.ServerUrl : serverUrl.TrimEnd('/'),
            RemoteConnected = false,
            UpdatedAtUtc = DateTimeOffset.UtcNow
        });
    }

    public void SetHeartbeat(DateTimeOffset heartbeatUtc)
    {
        UpdateAndPersist(prev => prev with
        {
            LastHeartbeatUtc = heartbeatUtc,
            UpdatedAtUtc = DateTimeOffset.UtcNow
        });
    }

    public void SetRemoteConnected(bool connected)
    {
        UpdateAndPersist(prev => prev with
        {
            RemoteConnected = connected,
            UpdatedAtUtc = DateTimeOffset.UtcNow
        });
    }

    public AgentPublicStatus GetSnapshot()
    {
        lock (_sync)
        {
            return _current;
        }
    }

    public static AgentPublicStatus? TryRead(string dataDirectory)
    {
        try
        {
            var path = Path.Combine(dataDirectory, StatusFileName);
            if (!File.Exists(path))
            {
                return null;
            }

            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            return JsonSerializer.Deserialize<AgentPublicStatus>(stream, JsonOptions);
        }
        catch
        {
            return null;
        }
    }

    private void UpdateAndPersist(Func<AgentPublicStatus, AgentPublicStatus> updater)
    {
        AgentPublicStatus snapshot;
        lock (_sync)
        {
            _current = updater(_current);
            snapshot = _current;
        }

        try
        {
            var dir = Path.GetDirectoryName(_statusFilePath);
            if (!string.IsNullOrWhiteSpace(dir))
            {
                Directory.CreateDirectory(dir);
            }

            var json = JsonSerializer.Serialize(snapshot, JsonOptions);
            var tempPath = _statusFilePath + ".tmp";
            File.WriteAllText(tempPath, json);
            TryApplyUsersReadAcl(tempPath);
            File.Move(tempPath, _statusFilePath, overwrite: true);
            TryApplyUsersReadAcl(_statusFilePath);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Não foi possível gravar status público em {Path}.", _statusFilePath);
        }
    }

    private void TryApplyUsersReadAcl(string filePath)
    {
        if (!OperatingSystem.IsWindows() || !File.Exists(filePath))
        {
            return;
        }

        try
        {
            var fileInfo = new FileInfo(filePath);
            var security = new FileSecurity();
            security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);

            var systemSid = new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null);
            var adminsSid = new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null);
            var usersSid = new SecurityIdentifier(WellKnownSidType.BuiltinUsersSid, null);

            security.AddAccessRule(new FileSystemAccessRule(
                systemSid,
                FileSystemRights.FullControl,
                AccessControlType.Allow));

            security.AddAccessRule(new FileSystemAccessRule(
                adminsSid,
                FileSystemRights.FullControl,
                AccessControlType.Allow));

            security.AddAccessRule(new FileSystemAccessRule(
                usersSid,
                FileSystemRights.ReadAndExecute,
                AccessControlType.Allow));

            using var currentIdentity = WindowsIdentity.GetCurrent();
            var currentUserSid = currentIdentity.User;
            if (currentUserSid is not null && !currentUserSid.Equals(systemSid))
            {
                var principal = new WindowsPrincipal(currentIdentity);
                if (!principal.IsInRole(WindowsBuiltInRole.Administrator))
                {
                    security.AddAccessRule(new FileSystemAccessRule(
                        currentUserSid,
                        FileSystemRights.FullControl,
                        AccessControlType.Allow));
                }
            }

            fileInfo.SetAccessControl(security);
        }
        catch (Exception ex) when (ex is UnauthorizedAccessException or PrivilegeNotHeldException or PlatformNotSupportedException or IOException)
        {
            _logger.LogDebug(ex, "Não foi possível aplicar ACL de leitura para Users em {Path} (fallback gracioso).", filePath);
        }
    }
}
