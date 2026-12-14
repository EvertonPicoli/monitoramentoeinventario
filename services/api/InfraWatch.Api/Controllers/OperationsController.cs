using System.Text.Json;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using InfraWatch.Contracts.Enums;
using InfraWatch.Contracts.Storage;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1")]
[Authorize]
public sealed class OperationsController(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    AuditService auditService) : ControllerBase
{
    [HttpGet("events")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> ListEvents(
        [FromQuery] Guid? companyId,
        [FromQuery] Guid? deviceId,
        [FromQuery] AlertSeverity? severity,
        [FromQuery] int take = 100,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.DeviceEvents.Include(e => e.Device).AsQueryable();

        if (scopedCompanyId.HasValue) query = query.Where(e => e.Device != null && e.Device.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue) query = query.Where(e => e.Device != null && e.Device.CompanyId == companyId.Value);
        if (deviceId.HasValue) query = query.Where(e => e.DeviceId == deviceId.Value);
        if (severity.HasValue) query = query.Where(e => e.Severity == severity.Value);

        var items = await query
            .OrderByDescending(e => e.OccurredAtUtc)
            .Take(Math.Clamp(take, 1, 500))
            .Select(e => new
            {
                e.Id,
                e.DeviceId,
                DeviceHostname = e.Device != null ? e.Device.Hostname : null,
                e.Source,
                e.Channel,
                e.EventCode,
                e.Severity,
                e.Category,
                e.Title,
                e.Message,
                e.OccurredAtUtc
            })
            .ToListAsync(ct);

        return Ok(items);
    }

    [HttpGet("diagnostics")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> ListDiagnostics(
        [FromQuery] Guid? companyId,
        [FromQuery] Guid? deviceId,
        [FromQuery] AlertSeverity? severity,
        [FromQuery] bool activeOnly = true,
        [FromQuery] int take = 100,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.DiagnosticFindings.Include(f => f.Device).AsQueryable();

        if (scopedCompanyId.HasValue) query = query.Where(f => f.Device != null && f.Device.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue) query = query.Where(f => f.Device != null && f.Device.CompanyId == companyId.Value);
        if (deviceId.HasValue) query = query.Where(f => f.DeviceId == deviceId.Value);
        if (severity.HasValue) query = query.Where(f => f.Severity == severity.Value);
        if (activeOnly) query = query.Where(f => f.IsActive);

        var items = await query
            .OrderByDescending(f => f.Severity)
            .ThenByDescending(f => f.DetectedAtUtc)
            .Take(Math.Clamp(take, 1, 500))
            .Select(f => new
            {
                f.Id,
                f.DeviceId,
                DeviceHostname = f.Device != null ? f.Device.Hostname : null,
                f.Category,
                f.RuleCode,
                f.Severity,
                f.Title,
                f.Hypothesis,
                f.EvidencesJson,
                f.ConfidenceScore,
                f.RecommendationsJson,
                f.Limitations,
                f.Source,
                f.IsActive,
                f.DetectedAtUtc
            })
            .ToListAsync(ct);

        return Ok(items);
    }

    [HttpGet("software")]
    [RequirePermission(Security.Permissions.InventoryRead)]
    public async Task<IActionResult> ListSoftware(
        [FromQuery] Guid? companyId,
        [FromQuery] Guid? deviceId,
        [FromQuery] string? search,
        [FromQuery] bool includeSystem = false,
        [FromQuery] int take = 500,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var snapQuery = db.SoftwareSnapshots.Include(s => s.Device).AsQueryable();

        if (scopedCompanyId.HasValue) snapQuery = snapQuery.Where(s => s.Device != null && s.Device.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue) snapQuery = snapQuery.Where(s => s.Device != null && s.Device.CompanyId == companyId.Value);
        if (deviceId.HasValue) snapQuery = snapQuery.Where(s => s.DeviceId == deviceId.Value);

        var snapshots = await snapQuery
            .OrderByDescending(s => s.CollectedAtUtc)
            .ToListAsync(ct);

        var latestSnapshots = snapshots.GroupBy(s => s.DeviceId).Select(g => g.First()).ToList();
        var latestIds = latestSnapshots.Select(s => s.Id).ToHashSet();
        if (latestIds.Count == 0)
            return Ok(Array.Empty<object>());

        var hostMap = latestSnapshots.ToDictionary(s => s.DeviceId, s => s.Device?.Hostname);

        var itemQuery = db.SoftwareInventoryItems
            .Where(i => latestIds.Contains(i.SoftwareSnapshotId));

        if (!includeSystem)
            itemQuery = itemQuery.Where(i => !i.IsSystemComponent);

        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLower();
            itemQuery = itemQuery.Where(i =>
                i.Name.ToLower().Contains(term) ||
                (i.Publisher != null && i.Publisher.ToLower().Contains(term)));
        }

        var items = await itemQuery
            .OrderBy(i => i.Name)
            .Take(Math.Clamp(take, 1, 2000))
            .ToListAsync(ct);

        return Ok(items.Select(i => new
        {
            i.Id,
            i.DeviceId,
            DeviceHostname = hostMap.TryGetValue(i.DeviceId, out var h) ? h : null,
            i.Name,
            i.Version,
            i.Publisher,
            i.Architecture,
            i.EstimatedSizeKb,
            i.InstallLocation,
            i.InstalledAtUtc,
            i.IsSystemComponent
        }));
    }

    [HttpGet("maintenances")]
    [RequirePermission(Security.Permissions.MaintenanceRead)]
    public async Task<IActionResult> ListMaintenances(
        [FromQuery] Guid? companyId,
        [FromQuery] Guid? deviceId,
        [FromQuery] int take = 100,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.MaintenanceRecords.Include(m => m.Device).AsQueryable();

        if (scopedCompanyId.HasValue) query = query.Where(m => m.Device != null && m.Device.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue) query = query.Where(m => m.Device != null && m.Device.CompanyId == companyId.Value);
        if (deviceId.HasValue) query = query.Where(m => m.DeviceId == deviceId.Value);

        var records = await query
            .OrderByDescending(m => m.PerformedAtUtc)
            .Take(Math.Clamp(take, 1, 500))
            .Select(m => new
            {
                m.Id,
                m.DeviceId,
                DeviceHostname = m.Device != null ? m.Device.Hostname : null,
                m.MaintenanceType,
                m.Title,
                m.Description,
                m.PerformedBy,
                m.PerformedAtUtc,
                m.Cost,
                m.TicketReference
            })
            .ToListAsync(ct);

        return Ok(records);
    }

    [HttpPost("maintenances")]
    [RequirePermission(Security.Permissions.MaintenanceManage)]
    public async Task<IActionResult> CreateMaintenance([FromBody] CreateGlobalMaintenanceRequest request, CancellationToken ct)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var device = await db.Devices.FirstOrDefaultAsync(
                d => d.Id == request.DeviceId && (!scopedCompanyId.HasValue || d.CompanyId == scopedCompanyId.Value),
                ct)
            ?? throw new DomainException("DEVICE_NOT_FOUND", "Equipamento não encontrado no escopo.", StatusCodes.Status404NotFound);

        var rec = new MaintenanceRecord
        {
            TenantId = device.TenantId,
            DeviceId = device.Id,
            MaintenanceType = request.MaintenanceType.Trim(),
            Title = request.Title.Trim(),
            Description = request.Description?.Trim(),
            PerformedBy = request.PerformedBy?.Trim() ?? tenantContext.UserName,
            PerformedAtUtc = request.PerformedAtUtc ?? DateTimeOffset.UtcNow,
            Cost = request.Cost,
            TicketReference = request.TicketReference?.Trim(),
            CreatedByUserId = tenantContext.UserId
        };

        db.MaintenanceRecords.Add(rec);
        await db.SaveChangesAsync(ct);
        await auditService.RecordAsync("MAINTENANCE_RECORDED", nameof(MaintenanceRecord), rec.Id.ToString(), new { device.Id, rec.Title }, ct: ct);
        return Created(string.Empty, rec);
    }

    [HttpGet("warranties")]
    [RequirePermission(Security.Permissions.InventoryRead)]
    public async Task<IActionResult> ListWarranties(
        [FromQuery] Guid? companyId,
        [FromQuery] Guid? deviceId,
        [FromQuery] int? expiringInDays,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.WarrantyRecords.Include(w => w.Device).AsQueryable();

        if (scopedCompanyId.HasValue) query = query.Where(w => w.Device != null && w.Device.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue) query = query.Where(w => w.Device != null && w.Device.CompanyId == companyId.Value);
        if (deviceId.HasValue) query = query.Where(w => w.DeviceId == deviceId.Value);

        if (expiringInDays.HasValue)
        {
            var now = DateTimeOffset.UtcNow;
            var limit = now.AddDays(Math.Max(1, expiringInDays.Value));
            query = query.Where(w => w.EndDateUtc >= now && w.EndDateUtc <= limit);
        }

        var items = await query
            .OrderBy(w => w.EndDateUtc)
            .Select(w => new
            {
                w.Id,
                w.DeviceId,
                DeviceHostname = w.Device != null ? w.Device.Hostname : null,
                w.Provider,
                w.ContractNumber,
                w.InvoiceNumber,
                w.StartDateUtc,
                w.EndDateUtc,
                w.CoverageDetails
            })
            .ToListAsync(ct);

        return Ok(items);
    }

    [HttpGet("services")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> ListServices(
        [FromQuery] Guid? companyId,
        [FromQuery] Guid? deviceId,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.ServerRoleRecords.Include(r => r.Device).AsQueryable();

        if (scopedCompanyId.HasValue) query = query.Where(r => r.Device != null && r.Device.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue) query = query.Where(r => r.Device != null && r.Device.CompanyId == companyId.Value);
        if (deviceId.HasValue) query = query.Where(r => r.DeviceId == deviceId.Value);

        var items = await query
            .OrderBy(r => r.RoleName)
            .Select(r => new
            {
                r.Id,
                r.DeviceId,
                DeviceHostname = r.Device != null ? r.Device.Hostname : null,
                r.RoleName,
                r.DisplayName,
                r.IsInstalled,
                r.Status,
                r.HealthSummary,
                r.CheckedAtUtc
            })
            .ToListAsync(ct);

        return Ok(items);
    }

    [HttpGet("backups")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> ListBackups(
        [FromQuery] Guid? companyId,
        [FromQuery] Guid? deviceId,
        [FromQuery] string? status,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.BackupJobRecords.Include(b => b.Device).AsQueryable();

        if (scopedCompanyId.HasValue) query = query.Where(b => b.Device != null && b.Device.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue) query = query.Where(b => b.Device != null && b.Device.CompanyId == companyId.Value);
        if (deviceId.HasValue) query = query.Where(b => b.DeviceId == deviceId.Value);
        if (!string.IsNullOrWhiteSpace(status))
        {
            var s = status.Trim().ToLower();
            query = query.Where(b => b.Status.ToLower().Contains(s));
        }

        var items = await query
            .OrderByDescending(b => b.LastRunUtc)
            .Select(b => new
            {
                b.Id,
                b.DeviceId,
                DeviceHostname = b.Device != null ? b.Device.Hostname : null,
                b.Provider,
                b.JobName,
                b.Status,
                b.LastRunUtc,
                b.LastSuccessUtc,
                b.NextRunUtc,
                b.BackupSizeBytes,
                b.DurationSeconds,
                b.Message
            })
            .ToListAsync(ct);

        return Ok(items);
    }

    [HttpGet("agents")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> ListAgents(
        [FromQuery] Guid? companyId,
        [FromQuery] DeviceStatus? status,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.AgentInstallations.Include(a => a.Device).AsQueryable();

        if (scopedCompanyId.HasValue) query = query.Where(a => a.Device != null && a.Device.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue) query = query.Where(a => a.Device != null && a.Device.CompanyId == companyId.Value);
        if (status.HasValue) query = query.Where(a => a.Device != null && a.Device.Status == status.Value);

        var items = await query
            .OrderByDescending(a => a.LastSuccessfulSyncUtc)
            .Select(a => new
            {
                a.Id,
                a.DeviceId,
                DeviceHostname = a.Device != null ? a.Device.Hostname : null,
                CompanyId = a.Device != null ? a.Device.CompanyId : (Guid?)null,
                DeviceStatus = a.Device != null ? a.Device.Status : (DeviceStatus?)null,
                a.AgentVersion,
                a.ConfigVersion,
                a.TargetUpdateVersion,
                a.UpdateStatus,
                a.UpdateMessage,
                a.AgentUptimeSeconds,
                a.ProcessCpuPercent,
                a.ProcessMemoryMb,
                a.OfflineQueueDepth,
                a.OfflineDatabaseSizeKb,
                a.ConsecutiveSyncFailures,
                a.LastSuccessfulSyncUtc,
                a.LastDiagnosticsAtUtc
            })
            .ToListAsync(ct);

        return Ok(items);
    }

    [HttpGet("disks/health")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> ListDiskHealth(
        [FromQuery] Guid? companyId,
        [FromQuery] DiskHealthRiskLevel? riskLevel,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.DiskHealthRecords.Include(d => d.Device).AsQueryable();

        if (scopedCompanyId.HasValue)
            query = query.Where(d => d.CompanyId == scopedCompanyId.Value && (d.Device == null || d.Device.CompanyId == scopedCompanyId.Value));
        if (companyId.HasValue)
            query = query.Where(d => d.CompanyId == companyId.Value && (d.Device == null || d.Device.CompanyId == companyId.Value));
        if (riskLevel.HasValue)
            query = query.Where(d => d.RiskLevel == riskLevel.Value);

        var records = await query
            .OrderByDescending(d => d.RiskLevel)
            .ThenBy(d => d.HealthScore)
            .ThenBy(d => d.DiskIndex)
            .ToListAsync(ct);

        var protectedBitLockerCount = records.Count(d => DiskHealthRecord.IsBitLockerProtected(d.BitLockerStatus));
        var unprotectedBitLockerCount = records.Count - protectedBitLockerCount;

        var disks = records.Select(d => new
        {
            d.Id,
            d.DeviceId,
            DeviceHostname = d.Device?.Hostname,
            d.CompanyId,
            d.DiskIndex,
            d.DevicePath,
            d.Model,
            d.SerialNumber,
            d.FirmwareVersion,
            d.InterfaceType,
            d.MediaType,
            d.CapacityBytes,
            d.HealthScore,
            d.RiskLevel,
            d.PredictFailure,
            d.EstimatedRemainingLifePercent,
            d.EstimatedFailureSummary,
            d.ReallocatedSectorCount,
            d.CurrentPendingSectorCount,
            d.OfflineUncorrectableCount,
            d.ReallocatedEventCount,
            d.MediaAndDataIntegrityErrors,
            d.ReadErrorRateRaw,
            d.ReadErrorsTotal,
            d.ReadErrorsUncorrected,
            d.WriteErrorsTotal,
            d.WriteErrorsUncorrected,
            d.CrcErrorCount,
            d.ReadLatencyMaxMs,
            d.WriteLatencyMaxMs,
            d.TemperatureC,
            d.PowerOnHours,
            d.PowerCycleCount,
            d.WearPercentage,
            d.AvailableSparePercent,
            d.AvailableSpareThresholdPercent,
            d.NvmeCriticalWarning,
            d.UnsafeShutdowns,
            d.TotalBytesRead,
            d.TotalBytesWritten,
            d.BitLockerStatus,
            d.EncryptionMethod,
            d.SmartSupported,
            d.SmartAccessLimitation,
            d.DataSource,
            RawSmartAttributes = DeserializeSmartAttributes(d.RawSmartAttributesJson),
            d.CollectedAtUtc
        }).ToList();

        return Ok(new
        {
            TotalDisks = records.Count,
            HealthyCount = records.Count(d => d.RiskLevel == DiskHealthRiskLevel.Healthy),
            AttentionCount = records.Count(d => d.RiskLevel == DiskHealthRiskLevel.Attention),
            WarningCount = records.Count(d => d.RiskLevel == DiskHealthRiskLevel.Warning),
            CriticalCount = records.Count(d => d.RiskLevel == DiskHealthRiskLevel.Critical),
            UnknownCount = records.Count(d => d.RiskLevel == DiskHealthRiskLevel.Unknown),
            TotalBadBlocks = records.Sum(d => d.TotalBadBlocks()),
            TotalReadWriteErrors = records.Sum(d => d.TotalReadWriteErrors()),
            ProtectedBitLockerCount = protectedBitLockerCount,
            UnprotectedBitLockerCount = unprotectedBitLockerCount,
            Disks = disks
        });
    }

    private static List<DiskSmartAttributeDto> DeserializeSmartAttributes(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try
        {
            return JsonSerializer.Deserialize<List<DiskSmartAttributeDto>>(json) ?? [];
        }
        catch
        {
            return [];
        }
    }
}
