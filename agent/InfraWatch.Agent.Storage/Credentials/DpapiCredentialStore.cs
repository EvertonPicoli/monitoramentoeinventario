using System.Runtime.Versioning;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Agent.Core.Configuration;
using InfraWatch.Agent.Core.Models;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace InfraWatch.Agent.Storage.Credentials;

/// <summary>
/// Persiste AgentIdentity criptografado via Windows DPAPI (ProtectedData) com fallback seguro LocalMachine -> CurrentUser.
/// Nunca grava credenciais em texto puro em disco.
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class DpapiCredentialStore : ICredentialStore
{
    private const byte ScopeLocalMachineMarker = 1;
    private const byte ScopeCurrentUserMarker = 2;

    private static readonly byte[] ApplicationEntropy =
        Encoding.UTF8.GetBytes("InfraWatch.Enterprise.Agent.DPAPI.v1");

    private readonly string _credentialFilePath;
    private readonly ILogger<DpapiCredentialStore> _logger;

    public DpapiCredentialStore(IOptions<AgentOptions> options, ILogger<DpapiCredentialStore> logger)
    {
        _logger = logger;
        var dataDir = options.Value.DataDirectory;
        Directory.CreateDirectory(dataDir);
        _credentialFilePath = Path.Combine(dataDir, "agent.identity.dpapi");
    }

    public async Task<AgentIdentity?> LoadAsync(CancellationToken cancellationToken = default)
    {
        if (!File.Exists(_credentialFilePath))
        {
            return null;
        }

        try
        {
            var raw = await File.ReadAllBytesAsync(_credentialFilePath, cancellationToken);
            if (raw.Length < 2)
            {
                return null;
            }

            var scope = raw[0] switch
            {
                ScopeLocalMachineMarker => DataProtectionScope.LocalMachine,
                ScopeCurrentUserMarker => DataProtectionScope.CurrentUser,
                _ => throw new CryptographicException("Marcador de escopo DPAPI desconhecido.")
            };

            var cipherBytes = raw[1..];
            var plainBytes = ProtectedData.Unprotect(cipherBytes, ApplicationEntropy, scope);
            return JsonSerializer.Deserialize<AgentIdentity>(plainBytes);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Falha ao descriptografar identidade do agente em {Path}.", _credentialFilePath);
            return null;
        }
    }

    public async Task SaveAsync(AgentIdentity identity, CancellationToken cancellationToken = default)
    {
        var plainBytes = JsonSerializer.SerializeToUtf8Bytes(identity);
        byte scopeMarker;
        byte[] protectedBytes;

        try
        {
            protectedBytes = ProtectedData.Protect(plainBytes, ApplicationEntropy, DataProtectionScope.LocalMachine);
            scopeMarker = ScopeLocalMachineMarker;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "DPAPI LocalMachine indisponível; usando fallback seguro DataProtectionScope.CurrentUser.");
            protectedBytes = ProtectedData.Protect(plainBytes, ApplicationEntropy, DataProtectionScope.CurrentUser);
            scopeMarker = ScopeCurrentUserMarker;
        }

        var payload = new byte[protectedBytes.Length + 1];
        payload[0] = scopeMarker;
        Buffer.BlockCopy(protectedBytes, 0, payload, 1, protectedBytes.Length);

        var tempPath = _credentialFilePath + ".tmp";
        await File.WriteAllBytesAsync(tempPath, payload, cancellationToken);
        TryApplyRestrictiveFileAcl(tempPath);
        File.Move(tempPath, _credentialFilePath, overwrite: true);
        TryApplyRestrictiveFileAcl(_credentialFilePath);
        TryApplyRestrictiveDirectoryAcl(Path.GetDirectoryName(_credentialFilePath));
    }

    private void TryApplyRestrictiveFileAcl(string filePath)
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

            security.AddAccessRule(new FileSystemAccessRule(
                systemSid,
                FileSystemRights.FullControl,
                AccessControlType.Allow));

            security.AddAccessRule(new FileSystemAccessRule(
                adminsSid,
                FileSystemRights.FullControl,
                AccessControlType.Allow));

            using var currentIdentity = WindowsIdentity.GetCurrent();
            var currentUserSid = currentIdentity.User;
            if (currentUserSid is not null && !currentUserSid.Equals(systemSid))
            {
                var principal = new WindowsPrincipal(currentIdentity);
                if (!principal.IsInRole(WindowsBuiltInRole.Administrator))
                {
                    // Em testes locais / desenvolvimento sem elevação, mantém acesso ao próprio usuário dono do processo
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
            _logger.LogDebug(ex, "Não foi possível aplicar ACL restritiva no arquivo de credenciais {Path} (fallback gracioso).", filePath);
        }
    }

    private void TryApplyRestrictiveDirectoryAcl(string? directoryPath)
    {
        if (!OperatingSystem.IsWindows() || string.IsNullOrWhiteSpace(directoryPath) || !Directory.Exists(directoryPath))
        {
            return;
        }

        try
        {
            using var currentIdentity = WindowsIdentity.GetCurrent();
            var principal = new WindowsPrincipal(currentIdentity);
            var isSystem = currentIdentity.User?.Equals(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null)) == true;
            if (!isSystem && !principal.IsInRole(WindowsBuiltInRole.Administrator))
            {
                // Evita restringir diretório de usuário/temp sem privilégios administrativos
                return;
            }

            var dirInfo = new DirectoryInfo(directoryPath);
            var security = new DirectorySecurity();
            security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);

            var systemSid = new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null);
            var adminsSid = new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null);

            security.AddAccessRule(new FileSystemAccessRule(
                systemSid,
                FileSystemRights.FullControl,
                InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit,
                PropagationFlags.None,
                AccessControlType.Allow));

            security.AddAccessRule(new FileSystemAccessRule(
                adminsSid,
                FileSystemRights.FullControl,
                InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit,
                PropagationFlags.None,
                AccessControlType.Allow));

            dirInfo.SetAccessControl(security);
        }
        catch (Exception ex) when (ex is UnauthorizedAccessException or PrivilegeNotHeldException or PlatformNotSupportedException or IOException)
        {
            _logger.LogDebug(ex, "Não foi possível aplicar ACL restritiva no diretório de credenciais {Path} (fallback gracioso).", directoryPath);
        }
    }

    public Task ClearAsync(CancellationToken cancellationToken = default)
    {
        if (File.Exists(_credentialFilePath))
        {
            File.Delete(_credentialFilePath);
        }
        return Task.CompletedTask;
    }
}
