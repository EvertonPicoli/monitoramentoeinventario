using System.Text.Json;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using InfraWatch.Contracts.Agent;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1/inventory")]
[Authorize]
public sealed class InventoryController(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    InventoryApprovalService approvalService,
    AuditService auditService) : ControllerBase
{
    private Task<bool> DeviceInScopeAsync(Guid deviceId, CancellationToken ct)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        return db.Devices.AnyAsync(
            d => d.Id == deviceId && (!scopedCompanyId.HasValue || d.CompanyId == scopedCompanyId.Value),
            ct);
    }

    [HttpGet("devices/{deviceId:guid}/detected")]
    [RequirePermission(Security.Permissions.InventoryRead)]
    public async Task<IActionResult> GetDetected(Guid deviceId, CancellationToken ct)
    {
        if (!await DeviceInScopeAsync(deviceId, ct)) return NotFound();
        var snapshot = await db.HardwareSnapshots
            .Include(s => s.Items)
            .Where(s => s.DeviceId == deviceId)
            .OrderByDescending(s => s.CollectedAtUtc)
            .FirstOrDefaultAsync(ct);

        if (snapshot is null)
            return Ok(new { Snapshot = (object?)null, Components = Array.Empty<object>() });

        return Ok(new
        {
            Snapshot = new
            {
                snapshot.Id,
                snapshot.SnapshotId,
                snapshot.CollectedAtUtc,
                snapshot.CollectionReason,
                snapshot.IsPartial,
                snapshot.ComponentCount
            },
            Components = snapshot.Items.OrderBy(i => i.Category).ThenBy(i => i.Name).ToList()
        });
    }

    [HttpGet("devices/{deviceId:guid}/official")]
    [RequirePermission(Security.Permissions.InventoryRead)]
    public async Task<IActionResult> GetOfficial(Guid deviceId, CancellationToken ct)
    {
        if (!await DeviceInScopeAsync(deviceId, ct)) return NotFound();
        var official = await db.OfficialInventories.FirstOrDefaultAsync(o => o.DeviceId == deviceId, ct);
        if (official is null)
            return Ok(new { Approved = false, Official = (object?)null, Components = Array.Empty<HardwareComponentDto>() });

        var components = JsonSerializer.Deserialize<List<HardwareComponentDto>>(official.ComponentsJson)
                         ?? new List<HardwareComponentDto>();

        return Ok(new
        {
            Approved = true,
            Official = new
            {
                official.Id,
                official.DeviceId,
                official.CurrentVersion,
                official.ApprovedByName,
                official.ApprovedAtUtc,
                official.ApprovalNotes
            },
            Components = components
        });
    }

    [HttpPost("devices/{deviceId:guid}/approve-initial")]
    [RequirePermission(Security.Permissions.InventoryApprove)]
    public async Task<IActionResult> ApproveInitial(Guid deviceId, [FromBody] ApproveInitialInventoryRequest? request, CancellationToken ct)
    {
        var official = await approvalService.ApproveInitialInventoryAsync(deviceId, request ?? new ApproveInitialInventoryRequest(), ct);
        return Created(string.Empty, official);
    }

    [HttpGet("devices/{deviceId:guid}/versions")]
    [RequirePermission(Security.Permissions.InventoryRead)]
    public async Task<IActionResult> GetVersions(Guid deviceId, CancellationToken ct)
    {
        if (!await DeviceInScopeAsync(deviceId, ct)) return NotFound();
        var versions = await db.OfficialInventoryVersions
            .Where(v => v.DeviceId == deviceId)
            .OrderByDescending(v => v.VersionNumber)
            .Select(v => new
            {
                v.Id,
                v.VersionNumber,
                v.ApprovedByName,
                v.ApprovedAtUtc,
                v.RelatedChangeId,
                v.ChangeReason,
                v.Justification,
                v.ComponentsJson
            })
            .ToListAsync(ct);

        return Ok(versions);
    }

    [HttpGet("devices/{deviceId:guid}/manual-components")]
    [RequirePermission(Security.Permissions.InventoryRead)]
    public async Task<IActionResult> ListManualComponents(Guid deviceId, CancellationToken ct)
    {
        if (!await DeviceInScopeAsync(deviceId, ct)) return NotFound();
        var items = await db.ManualComponents
            .Where(m => m.DeviceId == deviceId)
            .OrderBy(m => m.Category)
            .ThenBy(m => m.Name)
            .ToListAsync(ct);
        return Ok(items);
    }

    [HttpPost("devices/{deviceId:guid}/manual-components")]
    [RequirePermission(Security.Permissions.InventoryManualManage)]
    public async Task<IActionResult> AddManualComponent(Guid deviceId, [FromBody] CreateManualComponentRequest request, CancellationToken ct)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var device = await db.Devices.FirstOrDefaultAsync(
                d => d.Id == deviceId && (!scopedCompanyId.HasValue || d.CompanyId == scopedCompanyId.Value),
                ct)
            ?? throw new DomainException("DEVICE_NOT_FOUND", "Equipamento não encontrado.", StatusCodes.Status404NotFound);

        var item = new ManualComponent
        {
            TenantId = device.TenantId,
            DeviceId = device.Id,
            Category = request.Category,
            Name = request.Name.Trim(),
            Manufacturer = request.Manufacturer?.Trim(),
            Model = request.Model?.Trim(),
            SerialNumber = request.SerialNumber?.Trim(),
            AssetTag = request.AssetTag?.Trim(),
            Specifications = request.Specifications?.Trim(),
            InstalledAtUtc = request.InstalledAtUtc,
            PurchaseCost = request.PurchaseCost,
            Notes = request.Notes?.Trim(),
            CreatedByUserId = tenantContext.UserId
        };

        db.ManualComponents.Add(item);
        await db.SaveChangesAsync(ct);
        await auditService.RecordAsync("MANUAL_COMPONENT_ADDED", nameof(ManualComponent), item.Id.ToString(), new { device.Id, item.Name }, ct: ct);
        return Created(string.Empty, item);
    }

    [HttpDelete("devices/{deviceId:guid}/manual-components/{componentId:guid}")]
    [RequirePermission(Security.Permissions.InventoryManualManage)]
    public async Task<IActionResult> DeleteManualComponent(Guid deviceId, Guid componentId, CancellationToken ct)
    {
        if (!await DeviceInScopeAsync(deviceId, ct)) return NotFound();
        var item = await db.ManualComponents.FirstOrDefaultAsync(m => m.Id == componentId && m.DeviceId == deviceId, ct);
        if (item is null) return NotFound();
        db.ManualComponents.Remove(item);
        await db.SaveChangesAsync(ct);
        await auditService.RecordAsync("MANUAL_COMPONENT_DELETED", nameof(ManualComponent), componentId.ToString(), new { deviceId, item.Name }, ct: ct);
        return NoContent();
    }

    [HttpGet("devices/{deviceId:guid}/software")]
    [RequirePermission(Security.Permissions.InventoryRead)]
    public async Task<IActionResult> GetSoftware(Guid deviceId, [FromQuery] bool includeSystem = false, CancellationToken ct = default)
    {
        if (!await DeviceInScopeAsync(deviceId, ct)) return NotFound();
        var snapshot = await db.SoftwareSnapshots
            .Where(s => s.DeviceId == deviceId)
            .OrderByDescending(s => s.CollectedAtUtc)
            .FirstOrDefaultAsync(ct);

        if (snapshot is null)
            return Ok(new { CollectedAtUtc = (DateTimeOffset?)null, Items = Array.Empty<object>() });

        var query = db.SoftwareInventoryItems.Where(i => i.SoftwareSnapshotId == snapshot.Id);
        if (!includeSystem)
            query = query.Where(i => !i.IsSystemComponent);

        var items = await query.OrderBy(i => i.Name).ToListAsync(ct);
        return Ok(new { snapshot.CollectedAtUtc, Count = items.Count, Items = items });
    }
}
