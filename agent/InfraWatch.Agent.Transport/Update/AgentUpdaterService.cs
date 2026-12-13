using System.Security.Cryptography;
using InfraWatch.Agent.Core.Configuration;
using InfraWatch.Agent.Core.Models;
using InfraWatch.Contracts.Agent;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace InfraWatch.Agent.Transport.Update;

/// <summary>
/// Valida manifestos de atualização do agente (origem permitida, HTTPS, tamanho e SHA-256 em tempo constante).
/// Nunca executa nenhum binário sem validação criptográfica bem-sucedida.
/// </summary>
public sealed class AgentUpdaterService
{
    public const long MaxUpdateSizeBytes = 200L * 1024 * 1024; // 200 MB
    private const int DownloadBufferSize = 81_920;

    private readonly HttpClient _httpClient;
    private readonly AgentOptions _options;
    private readonly ILogger<AgentUpdaterService> _logger;

    public AgentUpdaterService(
        HttpClient httpClient,
        IOptions<AgentOptions> options,
        ILogger<AgentUpdaterService> logger)
    {
        _httpClient = httpClient;
        _options = options.Value;
        _logger = logger;
    }

    public async Task<UpdateVerificationResult> DownloadAndVerifyAsync(
        AgentUpdateManifestDto manifest,
        CancellationToken cancellationToken = default)
    {
        // 1. Valida URL e origem do manifesto
        if (!Uri.TryCreate(manifest.DownloadUrl, UriKind.Absolute, out var downloadUri))
        {
            return Fail("URL de download do manifesto é inválida.");
        }

        if (!downloadUri.Scheme.Equals("https", StringComparison.OrdinalIgnoreCase) &&
            !(_options.AllowInsecureTlsForLocalDev && downloadUri.IsLoopback))
        {
            return Fail("Atualizações do agente exigem HTTPS.");
        }

        if (!IsAllowedOrigin(downloadUri))
        {
            return Fail($"Origem '{downloadUri.Host}' não está autorizada para atualizações do agente.");
        }

        // 2. Valida formato do SHA-256 esperado
        var expectedHashHex = manifest.Sha256Checksum?.Trim();
        if (string.IsNullOrWhiteSpace(expectedHashHex) || expectedHashHex.Length != 64)
        {
            return Fail("Hash SHA-256 ausente ou malformado no manifesto.");
        }

        byte[] expectedHashBytes;
        try
        {
            expectedHashBytes = Convert.FromHexString(expectedHashHex);
        }
        catch (FormatException)
        {
            return Fail("Hash SHA-256 contém caracteres hexadecimais inválidos.");
        }

        if (manifest.FileSizeBytes > MaxUpdateSizeBytes)
        {
            return Fail($"Tamanho declarado do pacote ({manifest.FileSizeBytes} bytes) excede o limite máximo permitido ({MaxUpdateSizeBytes} bytes).");
        }

        var maxAllowedBytes = manifest.FileSizeBytes > 0
            ? Math.Min(manifest.FileSizeBytes, MaxUpdateSizeBytes)
            : MaxUpdateSizeBytes;

        // 3. Baixa para pasta de staging isolada com limite rígido de tamanho e sem redirecionamento
        var stagingDir = Path.Combine(_options.DataDirectory, "updates");
        Directory.CreateDirectory(stagingDir);
        var safeVersion = string.Concat(manifest.Version.Where(c => char.IsLetterOrDigit(c) || c is '.' or '-' or '_'));
        var targetPath = Path.Combine(stagingDir, $"InfraWatchAgent-{safeVersion}-{Guid.NewGuid():N}.msi");

        try
        {
            using var response = await _httpClient.GetAsync(downloadUri, HttpCompletionOption.ResponseHeadersRead, cancellationToken);

            var statusCode = (int)response.StatusCode;
            if (statusCode is >= 300 and < 400)
            {
                return Fail($"Redirecionamento HTTP ({statusCode}) não é permitido para downloads de atualização.");
            }

            response.EnsureSuccessStatusCode();

            if (response.Content.Headers.ContentLength is long contentLength && contentLength > maxAllowedBytes)
            {
                return Fail($"Content-Length ({contentLength} bytes) excede o limite máximo permitido ({maxAllowedBytes} bytes).");
            }

            long totalBytesRead = 0;
            await using (var remoteStream = await response.Content.ReadAsStreamAsync(cancellationToken))
            await using (var localFile = new FileStream(targetPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                var buffer = new byte[DownloadBufferSize];
                int bytesRead;
                while ((bytesRead = await remoteStream.ReadAsync(buffer, cancellationToken)) > 0)
                {
                    totalBytesRead += bytesRead;
                    if (totalBytesRead > maxAllowedBytes)
                    {
                        await localFile.DisposeAsync();
                        SafeDelete(targetPath);
                        return Fail($"Download abortado: fluxo excedeu o limite máximo permitido de {maxAllowedBytes} bytes.");
                    }

                    await localFile.WriteAsync(buffer.AsMemory(0, bytesRead), cancellationToken);
                }
            }

            var fileInfo = new FileInfo(targetPath);
            if (manifest.FileSizeBytes > 0 && fileInfo.Length != manifest.FileSizeBytes)
            {
                SafeDelete(targetPath);
                return Fail($"Tamanho do pacote divergente: esperado {manifest.FileSizeBytes} bytes, recebido {fileInfo.Length} bytes.");
            }

            // 4. Calcula e compara SHA-256 em tempo constante
            byte[] actualHashBytes;
            await using (var readStream = File.OpenRead(targetPath))
            {
                actualHashBytes = await SHA256.HashDataAsync(readStream, cancellationToken);
            }

            var actualHashHex = Convert.ToHexString(actualHashBytes).ToLowerInvariant();
            if (!CryptographicOperations.FixedTimeEquals(actualHashBytes, expectedHashBytes))
            {
                SafeDelete(targetPath);
                _logger.LogError("Falha de integridade SHA-256 no pacote {Version}. Esperado={Expected}, Atual={Actual}", manifest.Version, expectedHashHex, actualHashHex);
                return Fail("Falha na verificação de integridade SHA-256 do pacote.");
            }

            _logger.LogInformation("Pacote de atualização {Version} validado com sucesso (SHA-256={Hash}).", manifest.Version, actualHashHex);
            return new UpdateVerificationResult
            {
                IsValid = true,
                DownloadedFilePath = targetPath,
                ComputedSha256 = actualHashHex
            };
        }
        catch (Exception ex)
        {
            SafeDelete(targetPath);
            _logger.LogError(ex, "Erro ao baixar ou validar atualização {Version}.", manifest.Version);
            return Fail($"Erro ao baixar/validar atualização: {ex.Message}");
        }
    }

    private bool IsAllowedOrigin(Uri downloadUri)
    {
        if (_options.AllowedUpdateHosts is { Length: > 0 })
        {
            return _options.AllowedUpdateHosts.Any(h =>
                h.Equals(downloadUri.Host, StringComparison.OrdinalIgnoreCase));
        }

        if (Uri.TryCreate(_options.ServerUrl, UriKind.Absolute, out var serverUri))
        {
            return serverUri.Host.Equals(downloadUri.Host, StringComparison.OrdinalIgnoreCase);
        }

        return false;
    }

    private static UpdateVerificationResult Fail(string reason) => new()
    {
        IsValid = false,
        FailureReason = reason
    };

    private static void SafeDelete(string path)
    {
        try
        {
            if (File.Exists(path)) File.Delete(path);
        }
        catch
        {
            // Ignora falha de limpeza
        }
    }
}
