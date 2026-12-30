using InfraWatch.Api.Data;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using InfraWatch.Contracts.Enums;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1/changes")]
[Authorize]
public sealed class ChangesController(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    InventoryApprovalService approvalService) : ControllerBase
{
    [HttpGet]
    [RequirePermission(Security.Permissions.ChangesRead)]
    public async Task<IActionResult> List(
        [FromQuery] Guid? deviceId,
        [FromQuery] Guid? companyId,
        [FromQuery] HardwareChangeStatus? status,
        [FromQuery] int take = 100,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.InventoryChanges
            .Include(c => c.Device)
            .Include(c => c.Items)
            .AsQueryable();

        if (scopedCompanyId.HasValue) query = query.Where(c => c.Device != null && c.Device.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue) query = query.Where(c => c.Device != null && c.Device.CompanyId == companyId.Value);
        if (deviceId.HasValue) query = query.Where(c => c.DeviceId == deviceId.Value);
        if (status.HasValue) query = query.Where(c => c.Status == status.Value);

        var list = await query
            .OrderByDescending(c => c.DetectedAtUtc)
            .Take(Math.Clamp(take, 1, 500))
            .Select(c => new
            {
                c.Id,
                c.DeviceId,
                DeviceHostname = c.Device != null ? (c.Device.DisplayName != null && c.Device.DisplayName != "" ? c.Device.DisplayName : c.Device.Hostname) : null,
                c.Status,
                c.Reason,
                c.Summary,
                c.ConfidenceScore,
                c.ConfirmationCount,
                c.RequiredConfirmations,
                c.DetectedAtUtc,
                c.LastObservedAtUtc,
                c.ResponsiblePerson,
                c.Justification,
                c.ReviewedByName,
                c.ReviewedAtUtc,
                c.Version,
                Items = c.Items.Select(i => new
                {
                    i.Id,
                    i.Category,
                    i.ChangeType,
                    i.ComponentKey,
                    i.ComponentName,
                    i.Description,
                    i.ConfidenceScore,
                    i.PreviousValueJson,
                    i.NewValueJson
                }).ToList()
            })
            .ToListAsync(ct);

        return Ok(list);
    }

    [HttpGet("{id:guid}")]
    [RequirePermission(Security.Permissions.ChangesRead)]
    public async Task<IActionResult> GetDetail(Guid id, CancellationToken ct)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var change = await db.InventoryChanges
            .Include(c => c.Device)
            .Include(c => c.Items)
            .FirstOrDefaultAsync(
                c => c.Id == id && (!scopedCompanyId.HasValue || (c.Device != null && c.Device.CompanyId == scopedCompanyId.Value)),
                ct);

        if (change is null) return NotFound();

        return Ok(new
        {
            change.Id,
            change.DeviceId,
            DeviceHostname = change.Device != null ? (string.IsNullOrWhiteSpace(change.Device.DisplayName) ? change.Device.Hostname : change.Device.DisplayName) : null,
            change.Status,
            change.Reason,
            change.Summary,
            change.ConfidenceScore,
            change.ConfirmationCount,
            change.RequiredConfirmations,
            change.DetectedAtUtc,
            change.LastObservedAtUtc,
            change.ResponsiblePerson,
            change.Justification,
            change.ReviewedByName,
            change.ReviewedAtUtc,
            change.Version,
            Items = change.Items.Select(i => new
            {
                i.Id,
                i.Category,
                i.ChangeType,
                i.ComponentKey,
                i.ComponentName,
                i.Description,
                i.ConfidenceScore,
                i.PreviousValueJson,
                i.NewValueJson
            }).ToList()
        });
    }

    [HttpPost("{id:guid}/approve")]
    [RequirePermission(Security.Permissions.ChangesApprove)]
    public async Task<IActionResult> Approve(Guid id, [FromBody] ChangeDecisionRequest request, CancellationToken ct)
        => Ok(await approvalService.ApproveChangeAsync(id, request, ct));

    [HttpPost("{id:guid}/contest")]
    [RequirePermission(Security.Permissions.ChangesApprove)]
    public async Task<IActionResult> Contest(Guid id, [FromBody] ChangeDecisionRequest request, CancellationToken ct)
        => Ok(await approvalService.ContestChangeAsync(id, request, ct));

    [HttpPost("{id:guid}/investigate")]
    [RequirePermission(Security.Permissions.ChangesApprove)]
    public async Task<IActionResult> Investigate(Guid id, [FromBody] InvestigateChangeRequest request, CancellationToken ct)
        => Ok(await approvalService.MarkInvestigatingAsync(id, request, ct));
}
