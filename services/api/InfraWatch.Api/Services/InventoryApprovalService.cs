using System.Text.Json;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Hubs;
using InfraWatch.Api.Security;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Services;

public sealed class InventoryApprovalService(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    AuditService auditService,
    IHubContext<TelemetryHub> hubContext)
{
    public async Task<OfficialInventory> ApproveInitialInventoryAsync(
        Guid deviceId,
        ApproveInitialInventoryRequest request,
        CancellationToken ct = default)
    {
        var device = await db.Devices.FirstOrDefaultAsync(d => d.Id == deviceId, ct)
            ?? throw new DomainException("DEVICE_NOT_FOUND", "Equipamento não encontrado.", StatusCodes.Status404NotFound);

        if (!tenantContext.IsCompanyAllowed(device.CompanyId))
            throw new DomainException("DEVICE_NOT_FOUND", "Equipamento não encontrado.", StatusCodes.Status404NotFound);

        var latestSnapshot = await db.HardwareSnapshots
            .Include(s => s.Items)
            .Where(s => s.DeviceId == deviceId)
            .OrderByDescending(s => s.CollectedAtUtc)
            .FirstOrDefaultAsync(ct)
            ?? throw new DomainException("NO_SNAPSHOT", "Nenhum snapshot de hardware detectado para aprovação inicial.");

        var components = latestSnapshot.Items.Select(MapToDto).ToList();
        var json = JsonSerializer.Serialize(components);
        var now = DateTimeOffset.UtcNow;

        var existing = await db.OfficialInventories.FirstOrDefaultAsync(o => o.DeviceId == deviceId, ct);
        if (existing is not null)
            throw new DomainException("OFFICIAL_ALREADY_EXISTS",
                "Este equipamento já possui inventário oficial aprovado. Utilize o fluxo de aprovação de alterações.",
                StatusCodes.Status409Conflict);

        var official = new OfficialInventory
        {
            TenantId = device.TenantId,
            DeviceId = device.Id,
            CurrentVersion = 1,
            ApprovedByUserId = tenantContext.UserId,
            ApprovedByName = tenantContext.UserName ?? "Administrador",
            ApprovedAtUtc = now,
            ApprovalNotes = request.Notes ?? "Inventário oficial inicial aprovado.",
            ComponentsJson = json
        };
        db.OfficialInventories.Add(official);

        db.OfficialInventoryVersions.Add(new OfficialInventoryVersion
        {
            TenantId = device.TenantId,
            OfficialInventoryId = official.Id,
            DeviceId = device.Id,
            VersionNumber = 1,
            ApprovedByUserId = tenantContext.UserId,
            ApprovedByName = tenantContext.UserName ?? "Administrador",
            ApprovedAtUtc = now,
            ChangeReason = "Inventário inicial aprovado",
            Justification = request.Notes,
            ComponentsJson = json
        });

        if (device.Status == DeviceStatus.PendingApproval)
            device.Status = DeviceStatus.Online;

        await db.SaveChangesAsync(ct);

        await auditService.RecordAsync("OFFICIAL_INVENTORY_APPROVED", nameof(OfficialInventory), official.Id.ToString(),
            new { device.Id, device.Hostname, ComponentCount = components.Count }, device.TenantId, ct);

        await hubContext.Clients.Groups(TelemetryHub.GetTargetGroups(device.TenantId, device.CompanyId))
            .SendAsync("InventoryUpdated", new { DeviceId = device.Id, device.Hostname, Version = official.CurrentVersion, UpdatedAtUtc = now }, ct);

        return official;
    }

    public async Task<InventoryChange> ApproveChangeAsync(
        Guid changeId,
        ChangeDecisionRequest request,
        CancellationToken ct = default)
    {
        var change = await LoadChangeWithValidationAsync(changeId, request.ExpectedVersion, ct);
        var now = DateTimeOffset.UtcNow;

        change.Status = HardwareChangeStatus.Approved;
        change.Reason = request.Reason;
        change.Justification = request.Justification.Trim();
        change.ResponsiblePerson = request.ResponsiblePerson.Trim();
        change.ReviewedByUserId = tenantContext.UserId;
        change.ReviewedByName = tenantContext.UserName ?? "Aprovador";
        change.ReviewedAtUtc = now;
        change.Version += 1;

        db.InventoryApprovals.Add(new InventoryApproval
        {
            TenantId = change.TenantId,
            InventoryChangeId = change.Id,
            DeviceId = change.DeviceId,
            Decision = "Approved",
            Reason = request.Reason,
            Justification = request.Justification.Trim(),
            ResponsiblePerson = request.ResponsiblePerson.Trim(),
            ApprovedByUserId = tenantContext.UserId ?? Guid.Empty,
            ApprovedByName = tenantContext.UserName ?? "Aprovador",
            DecidedAtUtc = now
        });

        // Atualiza OfficialInventory somente quando aprovado, preservando histórico completo em OfficialInventoryVersion
        var official = await db.OfficialInventories.FirstOrDefaultAsync(o => o.DeviceId == change.DeviceId, ct);
        var snapshotItems = change.HardwareSnapshotId.HasValue
            ? await db.HardwareSnapshotItems.Where(i => i.HardwareSnapshotId == change.HardwareSnapshotId.Value).ToListAsync(ct)
            : new List<HardwareSnapshotItem>();

        if (official is not null && snapshotItems.Count > 0)
        {
            var updatedJson = JsonSerializer.Serialize(snapshotItems.Select(MapToDto).ToList());
            official.CurrentVersion += 1;
            official.ComponentsJson = updatedJson;
            official.ApprovedByUserId = tenantContext.UserId;
            official.ApprovedByName = tenantContext.UserName ?? "Aprovador";
            official.ApprovedAtUtc = now;
            official.ApprovalNotes = $"Alteração aprovada ({request.Reason}): {request.Justification.Trim()}";

            db.OfficialInventoryVersions.Add(new OfficialInventoryVersion
            {
                TenantId = change.TenantId,
                OfficialInventoryId = official.Id,
                DeviceId = change.DeviceId,
                VersionNumber = official.CurrentVersion,
                ApprovedByUserId = tenantContext.UserId,
                ApprovedByName = tenantContext.UserName ?? "Aprovador",
                ApprovedAtUtc = now,
                RelatedChangeId = change.Id,
                ChangeReason = request.Reason.ToString(),
                Justification = request.Justification.Trim(),
                ComponentsJson = updatedJson
            });
        }

        await db.SaveChangesAsync(ct);

        await auditService.RecordAsync("INVENTORY_CHANGE_APPROVED", nameof(InventoryChange), change.Id.ToString(),
            new { change.DeviceId, request.Reason, request.ResponsiblePerson, NewOfficialVersion = official?.CurrentVersion },
            change.TenantId, ct);

        await hubContext.Clients.Groups(TelemetryHub.GetTargetGroups(change.TenantId, change.Device?.CompanyId))
            .SendAsync("InventoryUpdated", new { change.DeviceId, Version = official?.CurrentVersion, ChangeId = change.Id, UpdatedAtUtc = now }, ct);

        return change;
    }

    public async Task<InventoryChange> ContestChangeAsync(
        Guid changeId,
        ChangeDecisionRequest request,
        CancellationToken ct = default)
    {
        var change = await LoadChangeWithValidationAsync(changeId, request.ExpectedVersion, ct);
        var now = DateTimeOffset.UtcNow;

        change.Status = HardwareChangeStatus.Contested;
        change.Reason = request.Reason;
        change.Justification = request.Justification.Trim();
        change.ResponsiblePerson = request.ResponsiblePerson.Trim();
        change.ReviewedByUserId = tenantContext.UserId;
        change.ReviewedByName = tenantContext.UserName ?? "Aprovador";
        change.ReviewedAtUtc = now;
        change.Version += 1;

        db.InventoryApprovals.Add(new InventoryApproval
        {
            TenantId = change.TenantId,
            InventoryChangeId = change.Id,
            DeviceId = change.DeviceId,
            Decision = "Contested",
            Reason = request.Reason,
            Justification = request.Justification.Trim(),
            ResponsiblePerson = request.ResponsiblePerson.Trim(),
            ApprovedByUserId = tenantContext.UserId ?? Guid.Empty,
            ApprovedByName = tenantContext.UserName ?? "Aprovador",
            DecidedAtUtc = now
        });

        await db.SaveChangesAsync(ct);

        await auditService.RecordAsync("INVENTORY_CHANGE_CONTESTED", nameof(InventoryChange), change.Id.ToString(),
            new { change.DeviceId, request.Reason, request.ResponsiblePerson }, change.TenantId, ct);

        return change;
    }

    public async Task<InventoryChange> MarkInvestigatingAsync(
        Guid changeId,
        InvestigateChangeRequest request,
        CancellationToken ct = default)
    {
        var change = await db.InventoryChanges
            .Include(c => c.Device)
            .Include(c => c.Items)
            .FirstOrDefaultAsync(c => c.Id == changeId, ct)
            ?? throw new DomainException("CHANGE_NOT_FOUND", "Alteração de inventário não encontrada.", StatusCodes.Status404NotFound);

        if (change.Device is not null && !tenantContext.IsCompanyAllowed(change.Device.CompanyId))
            throw new DomainException("CHANGE_NOT_FOUND", "Alteração de inventário não encontrada.", StatusCodes.Status404NotFound);

        if (change.Status is HardwareChangeStatus.Approved or HardwareChangeStatus.Cancelled)
            throw new DomainException("INVALID_STATUS", "Não é possível investigar uma alteração já encerrada.", StatusCodes.Status409Conflict);

        change.Status = HardwareChangeStatus.Investigating;
        if (!string.IsNullOrWhiteSpace(request.ResponsiblePerson))
            change.ResponsiblePerson = request.ResponsiblePerson.Trim();
        if (!string.IsNullOrWhiteSpace(request.Notes))
            change.Justification = request.Notes.Trim();
        change.Version += 1;

        await db.SaveChangesAsync(ct);

        await auditService.RecordAsync("INVENTORY_CHANGE_INVESTIGATING", nameof(InventoryChange), change.Id.ToString(),
            new { change.DeviceId, request.ResponsiblePerson }, change.TenantId, ct);

        return change;
    }

    private async Task<InventoryChange> LoadChangeWithValidationAsync(Guid changeId, int expectedVersion, CancellationToken ct)
    {
        var change = await db.InventoryChanges
            .Include(c => c.Device)
            .Include(c => c.Items)
            .FirstOrDefaultAsync(c => c.Id == changeId, ct)
            ?? throw new DomainException("CHANGE_NOT_FOUND", "Alteração de inventário não encontrada.", StatusCodes.Status404NotFound);

        if (change.Device is not null && !tenantContext.IsCompanyAllowed(change.Device.CompanyId))
            throw new DomainException("CHANGE_NOT_FOUND", "Alteração de inventário não encontrada.", StatusCodes.Status404NotFound);

        if (change.Version != expectedVersion)
        {
            throw new DomainException("CONCURRENCY_CONFLICT",
                $"Versão divergente (esperada: {expectedVersion}, atual: {change.Version}). Recarregue a alteração antes de decidir.",
                StatusCodes.Status409Conflict);
        }

        if (change.Status is HardwareChangeStatus.Approved or HardwareChangeStatus.Cancelled)
        {
            throw new DomainException("CHANGE_ALREADY_FINALIZED",
                "Esta alteração já foi finalizada anteriormente.", StatusCodes.Status409Conflict);
        }

        return change;
    }

    private static HardwareComponentDto MapToDto(HardwareSnapshotItem item) => new()
    {
        Category = item.Category,
        ComponentKey = item.ComponentKey,
        Name = item.Name,
        Manufacturer = item.Manufacturer,
        Model = item.Model,
        SerialNumber = item.SerialNumber,
        PartNumber = item.PartNumber,
        SlotOrLocation = item.SlotOrLocation,
        FirmwareVersion = item.FirmwareVersion,
        CapacityBytes = item.CapacityBytes,
        SpeedMhz = item.SpeedMhz,
        InterfaceType = item.InterfaceType,
        Status = item.Status,
        Attributes = string.IsNullOrWhiteSpace(item.AttributesJson)
            ? null
            : JsonSerializer.Deserialize<Dictionary<string, string>>(item.AttributesJson)
    };
}
