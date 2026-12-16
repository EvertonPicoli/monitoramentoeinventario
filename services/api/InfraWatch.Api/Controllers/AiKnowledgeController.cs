using System.Text;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1/ai")]
[Authorize]
public sealed class AiKnowledgeController(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    AiLearningService aiLearningService,
    AuditService auditService) : ControllerBase
{
    [HttpGet("overview")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<ActionResult<AiOverviewDto>> GetOverview(CancellationToken ct)
    {
        var overview = await aiLearningService.GetOverviewAsync(ct);
        return Ok(overview);
    }

    [HttpGet("cases")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<ActionResult<List<AiKnowledgeCaseDto>>> ListCases(
        [FromQuery] string? search,
        [FromQuery] string? sourceType,
        CancellationToken ct = default)
    {
        var query = db.KnowledgeCases.AsNoTracking().AsQueryable();

        if (!string.IsNullOrWhiteSpace(sourceType))
        {
            var normalizedType = sourceType.Trim();
            query = query.Where(c => c.SourceType.ToLower() == normalizedType.ToLower());
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLowerInvariant();
            query = query.Where(c =>
                c.PatternKey.ToLower().Contains(term) ||
                c.Title.ToLower().Contains(term) ||
                c.SymptomsSummary.ToLower().Contains(term) ||
                (c.RootCause != null && c.RootCause.ToLower().Contains(term)) ||
                (c.Keywords != null && c.Keywords.ToLower().Contains(term)));
        }

        var rows = await query
            .OrderByDescending(c => c.ConfidenceScore)
            .ThenByDescending(c => c.UpdatedAtUtc)
            .Take(200)
            .ToListAsync(ct);

        return Ok(rows.Select(AiLearningService.ToCaseDto).ToList());
    }

    [HttpPost("feedback")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<ActionResult<AiKnowledgeCaseDto>> RecordFeedback(
        [FromBody] RecordAiFeedbackRequest request,
        CancellationToken ct)
    {
        var userId = tenantContext.UserId ?? Guid.Empty;
        var userName = string.IsNullOrWhiteSpace(tenantContext.UserName) ? "Usuário" : tenantContext.UserName;

        var result = await aiLearningService.RecordFeedbackAsync(request, userId, userName, ct);
        return Ok(result);
    }

    [HttpDelete("cases/{id:guid}")]
    [RequirePermission(Security.Permissions.SettingsManage)]
    public async Task<IActionResult> DeleteCase(Guid id, CancellationToken ct)
    {
        var kcase = await db.KnowledgeCases.FirstOrDefaultAsync(c => c.Id == id, ct)
            ?? throw new DomainException("AI_CASE_NOT_FOUND", "Caso de conhecimento não encontrado.", StatusCodes.Status404NotFound);

        db.KnowledgeCases.Remove(kcase);
        await db.SaveChangesAsync(ct);

        await auditService.RecordAsync(
            "AI_CASE_DELETED",
            nameof(KnowledgeCase),
            kcase.Id.ToString(),
            new { kcase.PatternKey, kcase.Title },
            ct: ct);

        return NoContent();
    }

    [HttpPost("analyze")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<ActionResult<AiAnalyzeResultDto>> Analyze(
        [FromBody] AiAnalyzeRequest request,
        CancellationToken ct)
    {
        var result = await aiLearningService.AnalyzeDeviceWithRagAsync(request, ct);
        return Ok(result);
    }

    [HttpGet("export-jsonl")]
    [RequirePermission(Security.Permissions.ReportsExport)]
    public async Task<IActionResult> ExportJsonl(CancellationToken ct)
    {
        var jsonl = await aiLearningService.ExportDatasetJsonlAsync(ct);
        var bytes = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false).GetBytes(jsonl);

        await auditService.RecordAsync(
            "AI_DATASET_EXPORTED",
            nameof(KnowledgeCase),
            details: new { SizeBytes = bytes.Length },
            ct: ct);

        return File(bytes, "application/x-ndjson", "infrawatch-knowledge-dataset.jsonl");
    }

    [HttpPut("provider")]
    [RequirePermission(Security.Permissions.SettingsManage)]
    public async Task<IActionResult> UpdateProvider(
        [FromBody] UpdateAiProviderRequest request,
        CancellationToken ct)
    {
        var tenantId = tenantContext.TenantId
            ?? throw new DomainException("TENANT_REQUIRED", "Contexto de tenant obrigatório.", StatusCodes.Status400BadRequest);

        if (!AiLearningService.TryNormalizeProvider(request.Provider, out var canonicalProvider))
        {
            throw new DomainException(
                "INVALID_AI_PROVIDER",
                "Provedor de IA inválido. Valores permitidos: None, Ollama, Gemini, OpenAI, Grok.",
                StatusCodes.Status400BadRequest);
        }

        var endpoint = string.IsNullOrWhiteSpace(request.Endpoint) ? string.Empty : request.Endpoint.Trim();
        var model = string.IsNullOrWhiteSpace(request.Model) ? string.Empty : request.Model.Trim();

        if (!string.IsNullOrEmpty(endpoint))
        {
            await AiLearningService.ValidateProviderEndpointAsync(canonicalProvider, endpoint, ct);
        }

        await UpsertSettingAsync(tenantId, AiLearningService.SettingProviderKey, canonicalProvider, "Provedor de IA configurado para o tenant.", isSecret: false, ct);
        await UpsertSettingAsync(tenantId, AiLearningService.SettingEndpointKey, endpoint, "Endpoint HTTP/HTTPS do provedor de IA.", isSecret: false, ct);
        await UpsertSettingAsync(tenantId, AiLearningService.SettingModelKey, model, "Modelo LLM utilizado na análise RAG.", isSecret: false, ct);

        if (!string.IsNullOrWhiteSpace(request.ApiKey))
        {
            await UpsertSettingAsync(tenantId, AiLearningService.SettingApiKeyKey, request.ApiKey.Trim(), "Chave de API do provedor de IA.", isSecret: true, ct);
        }

        await db.SaveChangesAsync(ct);

        await auditService.RecordAsync(
            "AI_PROVIDER_UPDATED",
            nameof(SystemSetting),
            AiLearningService.SettingProviderKey,
            new
            {
                Provider = canonicalProvider,
                Endpoint = endpoint,
                Model = model,
                ApiKeyUpdated = !string.IsNullOrWhiteSpace(request.ApiKey)
            },
            ct: ct);

        var overview = await aiLearningService.GetOverviewAsync(ct);
        return Ok(new
        {
            overview.Provider,
            overview.Endpoint,
            overview.Model,
            overview.HasApiKey
        });
    }

    private async Task UpsertSettingAsync(
        Guid tenantId,
        string key,
        string value,
        string description,
        bool isSecret,
        CancellationToken ct)
    {
        var existing = await db.SystemSettings.FirstOrDefaultAsync(s => s.Key == key, ct);
        if (existing is null)
        {
            db.SystemSettings.Add(new SystemSetting
            {
                TenantId = tenantId,
                Key = key,
                Value = value,
                Category = "AI",
                Description = description,
                IsSecret = isSecret
            });
        }
        else
        {
            existing.Value = value;
            existing.Category = "AI";
            existing.Description = description;
            existing.IsSecret = isSecret;
        }
    }
}
