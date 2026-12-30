using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using InfraWatch.Contracts.Enums;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1/alerts")]
[Authorize]
public sealed class AlertsController(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    AlertEngineService alertEngine,
    AuditService auditService) : ControllerBase
{
    [HttpGet]
    [RequirePermission(Security.Permissions.AlertsRead)]
    public async Task<IActionResult> List(
        [FromQuery] Guid? deviceId,
        [FromQuery] Guid? companyId,
        [FromQuery] AlertStatus? status,
        [FromQuery] AlertSeverity? severity,
        [FromQuery] int take = 100,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.AlertInstances
            .Include(a => a.Device)
            .AsQueryable();

        if (scopedCompanyId.HasValue) query = query.Where(a => a.Device != null && a.Device.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue) query = query.Where(a => a.Device != null && a.Device.CompanyId == companyId.Value);
        if (deviceId.HasValue) query = query.Where(a => a.DeviceId == deviceId.Value);
        if (status.HasValue) query = query.Where(a => a.Status == status.Value);
        if (severity.HasValue) query = query.Where(a => a.Severity == severity.Value);

        var items = await query
            .OrderByDescending(a => a.OpenedAtUtc)
            .Take(Math.Clamp(take, 1, 500))
            .Select(a => new
            {
                a.Id,
                a.DeviceId,
                DeviceHostname = a.Device != null ? (a.Device.DisplayName != null && a.Device.DisplayName != "" ? a.Device.DisplayName : a.Device.Hostname) : null,
                a.SensorId,
                a.Title,
                a.Message,
                a.Category,
                a.Severity,
                a.Status,
                a.CurrentValue,
                a.ThresholdValue,
                a.TriggerCount,
                a.OpenedAtUtc,
                a.LastTriggeredAtUtc,
                a.AcknowledgedAtUtc,
                a.ResolvedAtUtc,
                a.SilencedUntilUtc,
                a.ResolutionNotes
            })
            .ToListAsync(ct);

        return Ok(items);
    }

    [HttpPost("{id:guid}/acknowledge")]
    [RequirePermission(Security.Permissions.AlertsManage)]
    public async Task<IActionResult> Acknowledge(Guid id, [FromBody] AlertActionRequest? request, CancellationToken ct)
        => Ok(await alertEngine.TransitionAlertAsync(id, AlertStatus.Acknowledged, request?.Note ?? "Alerta reconhecido", ct: ct));

    [HttpPost("{id:guid}/resolve")]
    [RequirePermission(Security.Permissions.AlertsManage)]
    public async Task<IActionResult> Resolve(Guid id, [FromBody] AlertActionRequest? request, CancellationToken ct)
        => Ok(await alertEngine.TransitionAlertAsync(id, AlertStatus.Resolved, request?.Note ?? "Alerta resolvido manualmente", ct: ct));

    [HttpPost("{id:guid}/silence")]
    [RequirePermission(Security.Permissions.AlertsManage)]
    public async Task<IActionResult> Silence(Guid id, [FromBody] SilenceAlertRequest request, CancellationToken ct)
    {
        var until = DateTimeOffset.UtcNow.AddMinutes(request.DurationMinutes);
        return Ok(await alertEngine.TransitionAlertAsync(id, AlertStatus.Silenced,
            request.Note ?? $"Silenciado por {request.DurationMinutes} minutos", until, ct));
    }

    [HttpGet("rules")]
    [RequirePermission(Security.Permissions.AlertsRead)]
    public async Task<IActionResult> ListRules([FromQuery] Guid? companyId, CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.AlertRules.AsQueryable();
        if (scopedCompanyId.HasValue)
            query = query.Where(r => r.CompanyId == null || r.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue)
            query = query.Where(r => r.CompanyId == companyId.Value);

        var rules = await query.OrderBy(r => r.Name).ToListAsync(ct);
        return Ok(rules);
    }

    [HttpPost("rules")]
    [RequirePermission(Security.Permissions.AlertsManage)]
    public async Task<IActionResult> CreateRule([FromBody] CreateAlertRuleRequest request, CancellationToken ct)
    {
        if (!tenantContext.TenantId.HasValue)
            throw new DomainException("TENANT_REQUIRED", "Tenant obrigatório.");

        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        Guid? effectiveCompanyId = request.CompanyId;

        if (scopedCompanyId.HasValue)
        {
            if (request.CompanyId.HasValue && request.CompanyId.Value != scopedCompanyId.Value)
                throw new DomainException("FORBIDDEN", "Acesso negado à empresa informada.", StatusCodes.Status403Forbidden);
            effectiveCompanyId = scopedCompanyId.Value;
        }

        if (effectiveCompanyId.HasValue)
        {
            var companyExists = await db.Companies.AnyAsync(c => c.Id == effectiveCompanyId.Value, ct);
            if (!companyExists)
                throw new DomainException("COMPANY_NOT_FOUND", "Empresa informada não encontrada.", StatusCodes.Status404NotFound);
        }

        if (request.DeviceId.HasValue)
        {
            var device = await db.Devices.FirstOrDefaultAsync(d => d.Id == request.DeviceId.Value, ct);
            if (device is null || (effectiveCompanyId.HasValue && device.CompanyId != effectiveCompanyId.Value))
                throw new DomainException("DEVICE_NOT_FOUND", "Equipamento informado não encontrado no escopo.", StatusCodes.Status404NotFound);
        }

        var rule = new AlertRule
        {
            TenantId = tenantContext.TenantId.Value,
            CompanyId = effectiveCompanyId,
            DeviceId = request.DeviceId,
            Name = request.Name.Trim(),
            Description = request.Description?.Trim(),
            RuleType = request.RuleType.Trim(),
            SensorCategory = request.SensorCategory,
            SensorType = request.SensorType,
            SensorKeyPattern = request.SensorKeyPattern?.Trim(),
            ThresholdValue = request.ThresholdValue,
            HysteresisValue = request.HysteresisValue,
            CooldownMinutes = request.CooldownMinutes,
            Severity = request.Severity,
            IsEnabled = true
        };

        db.AlertRules.Add(rule);
        await db.SaveChangesAsync(ct);
        await auditService.RecordAsync("ALERT_RULE_CREATED", nameof(AlertRule), rule.Id.ToString(), new { rule.Name, rule.RuleType }, ct: ct);
        return Created(string.Empty, rule);
    }
}
