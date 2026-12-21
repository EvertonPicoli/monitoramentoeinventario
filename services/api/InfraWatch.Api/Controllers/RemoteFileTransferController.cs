using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1/remote-files")]
public sealed class RemoteFileTransferController(
    IWebHostEnvironment env,
    AgentAuthService agentAuthService,
    ILogger<RemoteFileTransferController> logger) : ControllerBase
{
    public const long MaxTransferSizeBytes = 25L * 1024 * 1024 * 1024; // 25 GB
    private const int StreamBufferSize = 1024 * 1024; // 1 MB buffer para I/O direto em disco

    private static readonly ConcurrentDictionary<string, RemoteTransferState> Transfers =
        new(StringComparer.Ordinal);

    private string BaseDirectory
    {
        get
        {
            var dir = Path.Combine(env.ContentRootPath, "App_Data", "remote-transfers");
            Directory.CreateDirectory(dir);
            return dir;
        }
    }

    /// <summary>
    /// Inicializa uma sessão de transferência de arquivo grande (até 25 GB) por streaming binário direto em disco.
    /// </summary>
    [HttpPost("init")]
    [Authorize]
    [RequirePermission(Security.Permissions.RemoteConnect)]
    public ActionResult<InitRemoteTransferResponse> Init([FromBody] InitRemoteTransferRequest request)
    {
        if (request is null)
            return BadRequest(new { error = "Payload inválido." });

        if (request.DeviceId == Guid.Empty)
            return BadRequest(new { error = "DeviceId é obrigatório." });

        var sanitizedFileName = SanitizeFileName(request.FileName);
        if (string.IsNullOrWhiteSpace(sanitizedFileName))
            return BadRequest(new { error = "Nome do arquivo inválido." });

        if (request.TotalSizeBytes <= 0)
            return BadRequest(new { error = "TotalSizeBytes deve ser maior que zero." });

        if (request.TotalSizeBytes > MaxTransferSizeBytes)
            return BadRequest(new { error = "Tamanho do arquivo excede o limite máximo de 25 GB." });

        var direction = string.Equals(request.Direction, "Download", StringComparison.OrdinalIgnoreCase)
            ? "Download"
            : string.Equals(request.Direction, "Upload", StringComparison.OrdinalIgnoreCase)
                ? "Upload"
                : null;

        if (direction is null)
            return BadRequest(new { error = "Direction deve ser 'Upload' ou 'Download'." });

        var transferId = Guid.NewGuid().ToString("N");
        var downloadToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();

        var state = new RemoteTransferState
        {
            TransferId = transferId,
            DeviceId = request.DeviceId,
            Direction = direction,
            FileName = sanitizedFileName,
            RemoteDirectory = request.RemoteDirectory?.Trim(),
            TotalSizeBytes = request.TotalSizeBytes,
            BytesReceived = 0,
            Status = "Uploading",
            DownloadToken = downloadToken,
            CreatedAtUtc = DateTimeOffset.UtcNow
        };

        Transfers[transferId] = state;

        // Garante criação do diretório base imediatamente
        _ = BaseDirectory;

        logger.LogInformation(
            "Transferência remota iniciada: TransferId={TransferId}, DeviceId={DeviceId}, Direction={Direction}, FileName={FileName}, TotalSizeBytes={TotalSizeBytes}.",
            transferId, state.DeviceId, state.Direction, state.FileName, state.TotalSizeBytes);

        return Ok(new InitRemoteTransferResponse(
            TransferId: transferId,
            DownloadToken: downloadToken,
            ChunkUploadUrl: $"/api/v1/remote-files/{transferId}/chunk",
            DownloadUrl: $"/api/v1/remote-files/{transferId}/download?token={downloadToken}"));
    }

    /// <summary>
    /// Recebe um chunk binário via HTTP PUT e grava diretamente em disco no offset informado (zero Base64).
    /// Aceita autenticação via JWT, token da transferência ou headers X-Agent-Id/X-Agent-Credential.
    /// </summary>
    [HttpPut("{transferId}/chunk")]
    [AllowAnonymous]
    [DisableRequestSizeLimit]
    [RequestSizeLimit(32_000_000)]
    public async Task<IActionResult> UploadChunk(
        string transferId,
        [FromQuery] long offset = 0,
        [FromQuery] string? token = null,
        CancellationToken ct = default)
    {
        if (!TryGetState(transferId, out var state))
            return NotFound(new { error = "Transferência não encontrada." });

        if (!await IsAuthorizedForChunkAsync(state, token))
            return Unauthorized(new { error = "Não autorizado para enviar chunks desta transferência." });

        if (offset < 0 || offset > MaxTransferSizeBytes)
            return BadRequest(new { error = "Offset inválido." });

        var filePath = GetTransferFilePath(state.TransferId);
        long writtenThisChunk = 0;

        try
        {
            await using var fileStream = new FileStream(
                filePath,
                FileMode.OpenOrCreate,
                FileAccess.Write,
                FileShare.ReadWrite,
                StreamBufferSize,
                useAsync: true);

            fileStream.Seek(offset, SeekOrigin.Begin);

            var buffer = new byte[StreamBufferSize];
            int bytesRead;
            while ((bytesRead = await Request.Body.ReadAsync(buffer, ct)) > 0)
            {
                if (offset + writtenThisChunk + bytesRead > MaxTransferSizeBytes)
                {
                    state.Status = "Failed";
                    return BadRequest(new { error = "Limite máximo de 25 GB excedido durante o upload." });
                }

                await fileStream.WriteAsync(buffer.AsMemory(0, bytesRead), ct);
                writtenThisChunk += bytesRead;
            }

            await fileStream.FlushAsync(ct);

            var endPosition = offset + writtenThisChunk;
            long bytesReceived;
            string status;

            lock (state.SyncLock)
            {
                if (endPosition > state.BytesReceived)
                    state.BytesReceived = endPosition;

                if (state.BytesReceived >= state.TotalSizeBytes)
                    state.Status = "Ready";

                bytesReceived = state.BytesReceived;
                status = state.Status;
            }

            var percent = state.TotalSizeBytes > 0
                ? Math.Min(100.0, Math.Round((double)bytesReceived * 100.0 / state.TotalSizeBytes, 2))
                : 100.0;

            return Ok(new
            {
                transferId = state.TransferId,
                bytesReceived,
                totalSizeBytes = state.TotalSizeBytes,
                percent,
                status
            });
        }
        catch (Exception ex)
        {
            state.Status = "Failed";
            logger.LogError(ex, "Erro ao gravar chunk da transferência {TransferId} no offset {Offset}.", transferId, offset);
            return StatusCode(StatusCodes.Status500InternalServerError, new { error = "Falha ao gravar chunk no disco." });
        }
    }

    /// <summary>
    /// Consulta o progresso e status de uma transferência em andamento ou concluída.
    /// </summary>
    [HttpGet("{transferId}/status")]
    [AllowAnonymous]
    public IActionResult GetStatus(string transferId, [FromQuery] string? token = null)
    {
        if (!TryGetState(transferId, out var state))
            return NotFound(new { error = "Transferência não encontrada." });

        var isJwtAuthenticated = User?.Identity?.IsAuthenticated == true;
        var hasValidToken = TokenEquals(state.DownloadToken, token);
        if (!isJwtAuthenticated && !hasValidToken)
            return Unauthorized(new { error = "Autenticação ou token válido é obrigatório." });

        long bytesReceived;
        string status;
        lock (state.SyncLock)
        {
            bytesReceived = state.BytesReceived;
            status = state.Status;
        }

        var percent = state.TotalSizeBytes > 0
            ? Math.Min(100.0, Math.Round((double)bytesReceived * 100.0 / state.TotalSizeBytes, 2))
            : 100.0;

        return Ok(new
        {
            transferId = state.TransferId,
            fileName = state.FileName,
            totalSizeBytes = state.TotalSizeBytes,
            bytesReceived,
            percent,
            status,
            downloadUrl = $"/api/v1/remote-files/{state.TransferId}/download?token={state.DownloadToken}"
        });
    }

    /// <summary>
    /// Faz download nativo via streaming com suporte a HTTP Range / Resume (arquivos de 10 GB+ sem usar RAM).
    /// </summary>
    [HttpGet("{transferId}/download")]
    [AllowAnonymous]
    public IActionResult Download(string transferId, [FromQuery] string? token = null)
    {
        if (!TryGetState(transferId, out var state))
            return NotFound(new { error = "Transferência não encontrada." });

        if (!TokenEquals(state.DownloadToken, token))
            return Unauthorized(new { error = "Token de download inválido ou ausente." });

        var filePath = GetTransferFilePath(state.TransferId);
        if (!System.IO.File.Exists(filePath))
            return NotFound(new { error = "Arquivo temporário não encontrado no servidor." });

        var fileStream = new FileStream(
            filePath,
            FileMode.Open,
            FileAccess.Read,
            FileShare.ReadWrite,
            StreamBufferSize,
            useAsync: true);

        return File(fileStream, "application/octet-stream", state.FileName, enableRangeProcessing: true);
    }

    /// <summary>
    /// Remove os metadados da transferência e apaga o arquivo temporário do disco.
    /// </summary>
    [HttpDelete("{transferId}")]
    [AllowAnonymous]
    public IActionResult Delete(string transferId, [FromQuery] string? token = null)
    {
        if (!TryGetState(transferId, out var state))
            return NotFound(new { error = "Transferência não encontrada." });

        var isJwtAuthenticated = User?.Identity?.IsAuthenticated == true;
        var hasValidToken = TokenEquals(state.DownloadToken, token);
        if (!isJwtAuthenticated && !hasValidToken)
            return Unauthorized(new { error = "Autenticação ou token válido é obrigatório." });

        Transfers.TryRemove(transferId, out _);

        var filePath = GetTransferFilePath(state.TransferId);
        try
        {
            if (System.IO.File.Exists(filePath))
                System.IO.File.Delete(filePath);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Não foi possível remover arquivo temporário da transferência {TransferId}.", transferId);
        }

        return NoContent();
    }

    private async Task<bool> IsAuthorizedForChunkAsync(RemoteTransferState state, string? token)
    {
        if (User?.Identity?.IsAuthenticated == true)
            return true;

        if (TokenEquals(state.DownloadToken, token))
            return true;

        var agentIdHeader = Request.Headers["X-Agent-Id"].FirstOrDefault();
        var agentCredentialHeader = Request.Headers["X-Agent-Credential"].FirstOrDefault();
        if (!string.IsNullOrWhiteSpace(agentIdHeader) || !string.IsNullOrWhiteSpace(agentCredentialHeader))
        {
            var authenticated = await agentAuthService.AuthenticateAgentAsync(agentIdHeader, agentCredentialHeader);
            return authenticated is not null && authenticated.DeviceId == state.DeviceId;
        }

        return false;
    }

    private bool TryGetState(string transferId, out RemoteTransferState state)
    {
        if (string.IsNullOrWhiteSpace(transferId) || transferId.Any(c => !char.IsLetterOrDigit(c)))
        {
            state = null!;
            return false;
        }

        return Transfers.TryGetValue(transferId, out state!);
    }

    private string GetTransferFilePath(string transferId)
        => Path.Combine(BaseDirectory, $"{transferId}.bin");

    private static string SanitizeFileName(string? fileName)
    {
        if (string.IsNullOrWhiteSpace(fileName))
            return string.Empty;

        var sanitized = Path.GetFileName(fileName.Trim());
        foreach (var invalid in Path.GetInvalidFileNameChars())
            sanitized = sanitized.Replace(invalid, '_');

        return sanitized;
    }

    private static bool TokenEquals(string expected, string? provided)
    {
        if (string.IsNullOrWhiteSpace(expected) || string.IsNullOrWhiteSpace(provided))
            return false;

        var a = Encoding.UTF8.GetBytes(expected);
        var b = Encoding.UTF8.GetBytes(provided);
        return a.Length == b.Length && CryptographicOperations.FixedTimeEquals(a, b);
    }

    public sealed class RemoteTransferState
    {
        public object SyncLock { get; } = new();
        public required string TransferId { get; init; }
        public required Guid DeviceId { get; init; }
        public required string Direction { get; init; }
        public required string FileName { get; init; }
        public string? RemoteDirectory { get; init; }
        public required long TotalSizeBytes { get; init; }
        public long BytesReceived { get; set; }
        public required string Status { get; set; }
        public required string DownloadToken { get; init; }
        public DateTimeOffset CreatedAtUtc { get; init; }
    }

    public sealed record InitRemoteTransferRequest(
        Guid DeviceId,
        string FileName,
        string? RemoteDirectory,
        long TotalSizeBytes,
        string Direction);

    public sealed record InitRemoteTransferResponse(
        string TransferId,
        string DownloadToken,
        string ChunkUploadUrl,
        string DownloadUrl);
}
