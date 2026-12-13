using System.Runtime.Versioning;
using System.Security.Cryptography;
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
        File.Move(tempPath, _credentialFilePath, overwrite: true);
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
