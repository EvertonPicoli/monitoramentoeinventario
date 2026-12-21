using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using InfraWatch.Contracts.Rmm;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1/agent-updates")]
public sealed partial class AgentUpdatesController(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    AuditService auditService,
    IWebHostEnvironment env) : ControllerBase
{
    private const long MaxUploadBytes = 250_000_000;

    [GeneratedRegex(@"[^a-zA-Z0-9._-]+")]
    private static partial Regex UnsafeVersionCharsRegex();

    private Guid RequireTenantId() =>
        tenantContext.TenantId ?? throw new DomainException(
            "TENANT_REQUIRED",
            "Contexto de tenant obrigatório.",
            StatusCodes.Status400BadRequest);

    private string GetStorageDirectory() =>
        Path.Combine(env.ContentRootPath, "App_Data", "agent-updates");

    private string ResolveSafeFilePath(string storageFileName)
    {
        var baseDir = Path.GetFullPath(GetStorageDirectory());
        var safeFileName = Path.GetFileName(storageFileName);
        var fullPath = Path.GetFullPath(Path.Combine(baseDir, safeFileName));
        if (!fullPath.StartsWith(baseDir + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            throw new DomainException("INVALID_FILE_PATH", "Caminho de arquivo inválido.", StatusCodes.Status400BadRequest);
        return fullPath;
    }

    [HttpGet]
    [Authorize]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> ListReleases(CancellationToken ct)
    {
        RequireTenantId();

        var releases = await db.AgentUpdateReleases
            .AsNoTracking()
            .OrderByDescending(r => r.UploadedAtUtc)
            .Select(r => new
            {
                id = r.Id,
                version = r.Version,
                fileName = r.FileName,
                fileSizeBytes = r.FileSizeBytes,
                sha256 = r.Sha256,
                notes = r.Notes,
                uploadedAtUtc = r.UploadedAtUtc,
                uploadedByName = r.UploadedByName
            })
            .ToListAsync(ct);

        return Ok(releases);
    }

    [HttpDelete("{id:guid}")]
    [Authorize]
    [RequirePermission(Security.Permissions.SettingsManage)]
    public async Task<IActionResult> DeleteRelease(Guid id, CancellationToken ct)
    {
        var tenantId = RequireTenantId();

        var release = await db.AgentUpdateReleases
            .FirstOrDefaultAsync(r => r.Id == id && r.TenantId == tenantId, ct);

        if (release is null)
            return NotFound(new { message = "Versão de atualização não encontrada." });

        var filePath = ResolveSafeFilePath(release.StorageFileName);
        db.AgentUpdateReleases.Remove(release);
        await db.SaveChangesAsync(ct);

        if (System.IO.File.Exists(filePath))
        {
            try
            {
                System.IO.File.Delete(filePath);
            }
            catch
            {
                // Mantém exclusão no banco mesmo se o arquivo estiver em uso temporariamente
            }
        }

        await auditService.RecordAsync(
            "AGENT_UPDATE_DELETED",
            nameof(AgentUpdateRelease),
            release.Id.ToString(),
            new { release.Version, release.FileName },
            tenantId,
            ct);

        return NoContent();
    }

    [HttpPost("upload")]
    [Authorize]
    [RequirePermission(Security.Permissions.SettingsManage)]
    [RequestSizeLimit(MaxUploadBytes)]
    [RequestFormLimits(MultipartBodyLengthLimit = MaxUploadBytes)]
    public async Task<IActionResult> UploadRelease(
        [FromForm] IFormFile? file,
        [FromForm] string? version,
        [FromForm] string? notes,
        CancellationToken ct)
    {
        var tenantId = RequireTenantId();

        if (file is null || file.Length == 0)
            return BadRequest(new { code = "FILE_REQUIRED", message = "Arquivo MSI obrigatório." });

        var originalFileName = Path.GetFileName(file.FileName);
        if (!originalFileName.EndsWith(".msi", StringComparison.OrdinalIgnoreCase))
            return BadRequest(new { code = "INVALID_FILE_TYPE", message = "Apenas arquivos com extensão .msi são permitidos." });

        var sanitizedVersion = UnsafeVersionCharsRegex().Replace((version ?? string.Empty).Trim(), string.Empty);
        if (string.IsNullOrWhiteSpace(sanitizedVersion) || sanitizedVersion.Length > 64)
            return BadRequest(new { code = "INVALID_VERSION", message = "Informe uma versão válida (ex.: 1.0.21)." });

        var storageDir = GetStorageDirectory();
        Directory.CreateDirectory(storageDir);

        var storageFileName = $"{sanitizedVersion}-{Guid.NewGuid():N}.msi";
        var fullPath = ResolveSafeFilePath(storageFileName);

        string sha256Hex;
        long totalBytes = 0;

        try
        {
            await using var fileStream = new FileStream(fullPath, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, useAsync: true);
            using var sha256 = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            await using var inputStream = file.OpenReadStream();
            var buffer = new byte[81920];
            int bytesRead;
            while ((bytesRead = await inputStream.ReadAsync(buffer.AsMemory(0, buffer.Length), ct)) > 0)
            {
                await fileStream.WriteAsync(buffer.AsMemory(0, bytesRead), ct);
                sha256.AppendData(buffer, 0, bytesRead);
                totalBytes += bytesRead;
            }
            sha256Hex = Convert.ToHexString(sha256.GetHashAndReset()).ToLowerInvariant();
        }
        catch
        {
            if (System.IO.File.Exists(fullPath))
                System.IO.File.Delete(fullPath);
            throw;
        }

        var release = new AgentUpdateRelease
        {
            TenantId = tenantId,
            Version = sanitizedVersion,
            FileName = originalFileName,
            StorageFileName = storageFileName,
            FileSizeBytes = totalBytes,
            Sha256 = sha256Hex,
            Notes = string.IsNullOrWhiteSpace(notes) ? null : notes.Trim()[..Math.Min(notes.Trim().Length, 2000)],
            UploadedAtUtc = DateTimeOffset.UtcNow,
            UploadedByUserId = tenantContext.UserId,
            UploadedByName = User.Identity?.Name ?? "Administrador"
        };

        db.AgentUpdateReleases.Add(release);
        await db.SaveChangesAsync(ct);

        await auditService.RecordAsync(
            "AGENT_UPDATE_UPLOADED",
            nameof(AgentUpdateRelease),
            release.Id.ToString(),
            new
            {
                release.Version,
                release.FileName,
                release.FileSizeBytes,
                release.Sha256
            },
            tenantId,
            ct);

        var result = new
        {
            id = release.Id,
            version = release.Version,
            fileName = release.FileName,
            fileSizeBytes = release.FileSizeBytes,
            sha256 = release.Sha256,
            notes = release.Notes,
            uploadedAtUtc = release.UploadedAtUtc,
            uploadedByName = release.UploadedByName
        };

        return CreatedAtAction(nameof(DownloadRelease), new { id = release.Id }, result);
    }

    [HttpGet("{id:guid}/download")]
    [Authorize]
    public async Task<IActionResult> DownloadRelease(Guid id, CancellationToken ct)
    {
        RequireTenantId();

        var release = await db.AgentUpdateReleases
            .AsNoTracking()
            .FirstOrDefaultAsync(r => r.Id == id, ct);

        if (release is null)
            return NotFound(new { code = "RELEASE_NOT_FOUND", message = "Versão de atualização não encontrada." });

        var fullPath = ResolveSafeFilePath(release.StorageFileName);
        if (!System.IO.File.Exists(fullPath))
            return NotFound(new { code = "FILE_NOT_FOUND", message = "Arquivo MSI não encontrado no armazenamento." });

        Response.Headers["X-InfraWatch-Sha256"] = release.Sha256;
        var stream = new FileStream(fullPath, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, useAsync: true);
        return File(stream, "application/octet-stream", Path.GetFileName(release.FileName));
    }

    [HttpPost("{id:guid}/deploy")]
    [Authorize]
    [RequirePermission(Security.Permissions.DevicesManage)]
    public async Task<IActionResult> DeployRelease(Guid id, [FromBody] DeployAgentUpdateRequest request, CancellationToken ct)
    {
        var tenantId = RequireTenantId();
        var scopedCompanyId = tenantContext.GetScopedCompanyId();

        var release = await db.AgentUpdateReleases
            .AsNoTracking()
            .FirstOrDefaultAsync(r => r.Id == id, ct);

        if (release is null)
            return NotFound(new { code = "RELEASE_NOT_FOUND", message = "Versão de atualização não encontrada." });

        var deviceQuery = db.Devices.AsNoTracking().AsQueryable();
        if (scopedCompanyId.HasValue)
            deviceQuery = deviceQuery.Where(d => d.CompanyId == scopedCompanyId.Value);

        if (request.DeviceId.HasValue && request.DeviceId.Value != Guid.Empty)
        {
            deviceQuery = deviceQuery.Where(d => d.Id == request.DeviceId.Value);
        }
        else if (request.CompanyId.HasValue && request.CompanyId.Value != Guid.Empty)
        {
            deviceQuery = deviceQuery.Where(d => d.CompanyId == request.CompanyId.Value);
        }
        else if (!request.DeployAll)
        {
            return BadRequest(new { code = "TARGET_REQUIRED", message = "Informe deviceId, companyId ou deployAll = true." });
        }

        var devices = await deviceQuery
            .Select(d => new { d.Id, d.Hostname })
            .ToListAsync(ct);

        if (devices.Count == 0)
            return BadRequest(new { code = "NO_TARGET_DEVICES", message = "Nenhum equipamento elegível encontrado para atualização." });

        var downloadUrl = $"{Request.Scheme}://{Request.Host}/api/v1/agents/updates/{release.Id}/download";
        var payload = JsonSerializer.Serialize(new
        {
            releaseId = release.Id,
            version = release.Version,
            downloadUrl,
            sha256 = release.Sha256
        });

        var requestedByName = User.Identity?.Name ?? "Administrador";
        foreach (var device in devices)
        {
            db.RemoteCommands.Add(new RemoteCommandRecord
            {
                TenantId = tenantId,
                DeviceId = device.Id,
                CommandType = RemoteCommandType.SelfUpdateAgent,
                Payload = payload,
                TimeoutSeconds = 300,
                Status = RemoteCommandStatus.Pending,
                RequestedByUserId = tenantContext.UserId,
                RequestedByName = requestedByName
            });
        }

        await db.SaveChangesAsync(ct);

        await auditService.RecordAsync(
            "AGENT_UPDATE_DEPLOYED",
            nameof(AgentUpdateRelease),
            release.Id.ToString(),
            new
            {
                release.Version,
                queuedCount = devices.Count,
                request.DeviceId,
                request.CompanyId,
                request.DeployAll
            },
            tenantId,
            ct);

        return Ok(new { queuedCount = devices.Count, version = release.Version });
    }
}

public sealed record DeployAgentUpdateRequest(
    Guid? DeviceId = null,
    Guid? CompanyId = null,
    bool DeployAll = false
);
