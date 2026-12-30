using System.Text.Json;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using InfraWatch.Contracts.Enums;
using InfraWatch.Contracts.Rmm;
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
    AuditService auditService,
    EventAiAnalysisService eventAiAnalysisService) : ControllerBase
{
    [HttpGet("events")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> ListEvents(
        [FromQuery] Guid? companyId,
        [FromQuery] Guid? deviceId,
        [FromQuery] string? channel = null,
        [FromQuery] string? severity = null,
        [FromQuery] string? level = null,
        [FromQuery] string? category = null,
        [FromQuery] string? period = null,
        [FromQuery] string? search = null,
        [FromQuery] int take = 200,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.DeviceEvents.Include(e => e.Device).AsNoTracking().AsQueryable();

        if (tenantContext.TenantId.HasValue && !tenantContext.BypassTenantFilter)
            query = query.Where(e => e.TenantId == tenantContext.TenantId.Value);
        if (scopedCompanyId.HasValue)
            query = query.Where(e => e.Device != null && e.Device.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue)
            query = query.Where(e => e.Device != null && e.Device.CompanyId == companyId.Value);
        if (deviceId.HasValue)
            query = query.Where(e => e.DeviceId == deviceId.Value);

        if (!string.IsNullOrWhiteSpace(channel) && !IsAllToken(channel))
        {
            var ch = channel.Trim().ToLower();
            query = query.Where(e => e.Channel != null && e.Channel.ToLower() == ch);
        }

        var severityInput = !string.IsNullOrWhiteSpace(severity) ? severity : level;
        if (!string.IsNullOrWhiteSpace(severityInput) && !IsAllToken(severityInput))
        {
            var resolvedSeverities = ResolveSeverityFilter(severityInput);
            if (resolvedSeverities.Length == 0)
                return Ok(Array.Empty<object>());

            query = query.Where(e => resolvedSeverities.Contains(e.Severity));
        }

        if (!string.IsNullOrWhiteSpace(category) && !IsAllToken(category))
        {
            var cat = category.Trim().ToLower();
            query = query.Where(e => e.Category.ToLower() == cat);
        }

        var sinceUtc = ResolvePeriodStartUtc(period, defaultPeriod: null);
        if (sinceUtc.HasValue)
            query = query.Where(e => e.OccurredAtUtc >= sinceUtc.Value);

        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLower();
            var hasNumericCode = int.TryParse(term.TrimStart('#'), out var numericCode);
            query = query.Where(e =>
                e.Source.ToLower().Contains(term) ||
                e.Title.ToLower().Contains(term) ||
                (e.Message != null && e.Message.ToLower().Contains(term)) ||
                (e.Device != null && e.Device.Hostname.ToLower().Contains(term)) ||
                (e.Device != null && e.Device.DisplayName != null && e.Device.DisplayName.ToLower().Contains(term)) ||
                (hasNumericCode && e.EventCode == numericCode));
        }

        var rawItems = await query
            .OrderByDescending(e => e.OccurredAtUtc)
            .Take(Math.Clamp(take, 1, 500))
            .Select(e => new
            {
                e.Id,
                e.DeviceId,
                DeviceHostname = e.Device != null ? (e.Device.DisplayName != null && e.Device.DisplayName != "" ? e.Device.DisplayName : e.Device.Hostname) : null,
                DeviceDisplayName = e.Device != null ? e.Device.DisplayName : null,
                e.Channel,
                e.Source,
                e.EventCode,
                e.Severity,
                e.Category,
                e.Title,
                e.Message,
                e.MetadataJson,
                e.OccurredAtUtc
            })
            .ToListAsync(ct);

        var items = rawItems.Select(e =>
        {
            var analysis = WindowsEventFailureCatalog.Analyze(e.Source, e.EventCode, e.Category, e.Severity);
            return new
            {
                e.Id,
                e.DeviceId,
                e.DeviceHostname,
                e.DeviceDisplayName,
                e.Channel,
                e.Source,
                e.EventCode,
                e.Severity,
                e.Category,
                e.Title,
                e.Message,
                OccurrenceCount = ExtractOccurrenceCount(e.MetadataJson),
                e.OccurredAtUtc,
                AnalysisTitle = analysis.Title,
                AnalysisExplanation = analysis.Explanation,
                RecommendedAction = analysis.RecommendedAction
            };
        }).ToList();

        return Ok(items);
    }

    [HttpPost("events/{id:guid}/analyze-ai")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> AnalyzeEventWithAi(Guid id, CancellationToken ct)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.DeviceEvents
            .Include(e => e.Device)
            .AsNoTracking()
            .Where(e => e.Id == id);

        if (tenantContext.TenantId.HasValue && !tenantContext.BypassTenantFilter)
            query = query.Where(e => e.TenantId == tenantContext.TenantId.Value);
        if (scopedCompanyId.HasValue)
            query = query.Where(e => e.Device != null && e.Device.CompanyId == scopedCompanyId.Value);

        var ev = await query.FirstOrDefaultAsync(ct);
        if (ev is null || ev.Device is null)
            return NotFound(new { error = "Evento não encontrado ou fora do escopo de acesso." });

        var analysis = await eventAiAnalysisService.AnalyzeEventAsync(ev, ev.Device, ct);
        return Ok(analysis);
    }

    [HttpGet("events/analysis")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> GetEventsAnalysis(
        [FromQuery] Guid? companyId,
        [FromQuery] Guid? deviceId,
        [FromQuery] string? period = "30d",
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.DeviceEvents.Include(e => e.Device).AsNoTracking().AsQueryable();

        if (tenantContext.TenantId.HasValue && !tenantContext.BypassTenantFilter)
            query = query.Where(e => e.TenantId == tenantContext.TenantId.Value);
        if (scopedCompanyId.HasValue)
            query = query.Where(e => e.Device != null && e.Device.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue)
            query = query.Where(e => e.Device != null && e.Device.CompanyId == companyId.Value);
        if (deviceId.HasValue)
            query = query.Where(e => e.DeviceId == deviceId.Value);

        var sinceUtc = ResolvePeriodStartUtc(period, defaultPeriod: "30d");
        if (sinceUtc.HasValue)
            query = query.Where(e => e.OccurredAtUtc >= sinceUtc.Value);

        var rows = await query
            .Select(e => new
            {
                e.DeviceId,
                e.Channel,
                e.Source,
                e.EventCode,
                e.Severity,
                e.Category,
                e.Message,
                e.MetadataJson,
                e.OccurredAtUtc
            })
            .ToListAsync(ct);

        var enriched = rows.Select(r => new
        {
            r.DeviceId,
            Channel = string.IsNullOrWhiteSpace(r.Channel) ? "Desconhecido" : r.Channel.Trim(),
            Source = string.IsNullOrWhiteSpace(r.Source) ? "Desconhecido" : r.Source.Trim(),
            r.EventCode,
            r.Severity,
            Category = string.IsNullOrWhiteSpace(r.Category) ? "System" : r.Category.Trim(),
            r.Message,
            OccurrenceCount = ExtractOccurrenceCount(r.MetadataJson),
            r.OccurredAtUtc
        }).ToList();

        var summary = new
        {
            TotalEvents = enriched.Sum(e => e.OccurrenceCount),
            CriticalCount = enriched.Where(e => e.Severity == AlertSeverity.Critical).Sum(e => e.OccurrenceCount),
            WarningCount = enriched.Where(e => e.Severity == AlertSeverity.Warning).Sum(e => e.OccurrenceCount),
            AttentionCount = enriched.Where(e => e.Severity == AlertSeverity.Attention).Sum(e => e.OccurrenceCount),
            InfoCount = enriched.Where(e => e.Severity == AlertSeverity.Info).Sum(e => e.OccurrenceCount),
            CrashCount = enriched.Where(e => WindowsEventFailureCatalog.IsCrashEvent(e.Source, e.EventCode, e.Category)).Sum(e => e.OccurrenceCount),
            HardwareErrorCount = enriched.Where(e => WindowsEventFailureCatalog.IsHardwareErrorEvent(e.Source, e.EventCode, e.Category)).Sum(e => e.OccurrenceCount),
            StorageErrorCount = enriched.Where(e => WindowsEventFailureCatalog.IsStorageErrorEvent(e.Source, e.EventCode, e.Category)).Sum(e => e.OccurrenceCount),
            ServiceFailureCount = enriched.Where(e => WindowsEventFailureCatalog.IsServiceFailureEvent(e.Source, e.EventCode, e.Category)).Sum(e => e.OccurrenceCount),
            AppCrashCount = enriched.Where(e => WindowsEventFailureCatalog.IsAppCrashEvent(e.Source, e.EventCode, e.Category)).Sum(e => e.OccurrenceCount),
            AffectedDevicesCount = enriched.Select(e => e.DeviceId).Distinct().Count()
        };

        var topFailurePatterns = enriched
            .GroupBy(e => new
            {
                SourceKey = e.Source.ToLowerInvariant(),
                e.EventCode,
                CategoryKey = e.Category.ToLowerInvariant()
            })
            .Select(g =>
            {
                var ordered = g.OrderByDescending(x => x.OccurredAtUtc).ToList();
                var latest = ordered[0];
                var maxSeverity = g.Max(x => x.Severity);
                var analysis = WindowsEventFailureCatalog.Analyze(latest.Source, latest.EventCode, latest.Category, maxSeverity);
                var sampleMessage = ordered.FirstOrDefault(x => !string.IsNullOrWhiteSpace(x.Message))?.Message;

                return new
                {
                    latest.Source,
                    latest.EventCode,
                    latest.Category,
                    MaxSeverity = maxSeverity,
                    Count = g.Sum(x => x.OccurrenceCount),
                    AffectedDevicesCount = g.Select(x => x.DeviceId).Distinct().Count(),
                    LastOccurredAtUtc = latest.OccurredAtUtc,
                    SampleMessage = sampleMessage,
                    AnalysisTitle = analysis.Title,
                    AnalysisExplanation = analysis.Explanation,
                    RecommendedAction = analysis.RecommendedAction
                };
            })
            .OrderByDescending(p => p.MaxSeverity)
            .ThenByDescending(p => p.Count)
            .ThenByDescending(p => p.LastOccurredAtUtc)
            .Take(12)
            .ToList();

        var byCategory = enriched
            .GroupBy(e => e.Category, StringComparer.OrdinalIgnoreCase)
            .Select(g => new
            {
                Category = g.First().Category,
                Count = g.Sum(x => x.OccurrenceCount)
            })
            .OrderByDescending(x => x.Count)
            .ThenBy(x => x.Category)
            .ToList();

        var byChannel = enriched
            .GroupBy(e => e.Channel, StringComparer.OrdinalIgnoreCase)
            .Select(g => new
            {
                Channel = g.First().Channel,
                Count = g.Sum(x => x.OccurrenceCount)
            })
            .OrderByDescending(x => x.Count)
            .ThenBy(x => x.Channel)
            .ToList();

        return Ok(new
        {
            Summary = summary,
            TopFailurePatterns = topFailurePatterns,
            ByCategory = byCategory,
            ByChannel = byChannel
        });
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
                DeviceHostname = f.Device != null ? (f.Device.DisplayName != null && f.Device.DisplayName != "" ? f.Device.DisplayName : f.Device.Hostname) : null,
                DeviceDisplayName = f.Device != null ? f.Device.DisplayName : null,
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
        var displayMap = latestSnapshots.ToDictionary(s => s.DeviceId, s => s.Device?.DisplayName);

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
            DeviceDisplayName = displayMap.TryGetValue(i.DeviceId, out var dn) ? dn : null,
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
                DeviceHostname = m.Device != null ? (m.Device.DisplayName != null && m.Device.DisplayName != "" ? m.Device.DisplayName : m.Device.Hostname) : null,
                DeviceDisplayName = m.Device != null ? m.Device.DisplayName : null,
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
                DeviceHostname = w.Device != null ? (w.Device.DisplayName != null && w.Device.DisplayName != "" ? w.Device.DisplayName : w.Device.Hostname) : null,
                DeviceDisplayName = w.Device != null ? w.Device.DisplayName : null,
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
                DeviceHostname = r.Device != null ? (r.Device.DisplayName != null && r.Device.DisplayName != "" ? r.Device.DisplayName : r.Device.Hostname) : null,
                DeviceDisplayName = r.Device != null ? r.Device.DisplayName : null,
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
                DeviceHostname = b.Device != null ? (b.Device.DisplayName != null && b.Device.DisplayName != "" ? b.Device.DisplayName : b.Device.Hostname) : null,
                DeviceDisplayName = b.Device != null ? b.Device.DisplayName : null,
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
        var query = db.AgentInstallations.Include(a => a.Device).ThenInclude(d => d!.Company).AsQueryable();

        if (scopedCompanyId.HasValue) query = query.Where(a => a.Device != null && a.Device.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue) query = query.Where(a => a.Device != null && a.Device.CompanyId == companyId.Value);
        if (status.HasValue) query = query.Where(a => a.Device != null && a.Device.Status == status.Value);

        var items = await query
            .OrderByDescending(a => a.LastSuccessfulSyncUtc)
            .Select(a => new
            {
                a.Id,
                a.DeviceId,
                DeviceHostname = a.Device != null ? (a.Device.DisplayName != null && a.Device.DisplayName != "" ? a.Device.DisplayName : a.Device.Hostname) : null,
                DeviceDisplayName = a.Device != null ? a.Device.DisplayName : null,
                CompanyId = a.Device != null ? a.Device.CompanyId : (Guid?)null,
                CompanyName = a.Device != null && a.Device.Company != null ? a.Device.Company.Name : null,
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

    [HttpDelete("agents/{id:guid}")]
    [RequirePermission(Security.Permissions.AgentsManage)]
    public async Task<IActionResult> DeleteAgent(Guid id, CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var agent = await db.AgentInstallations
            .Include(a => a.Device)
            .FirstOrDefaultAsync(a => a.Id == id || a.DeviceId == id, ct);

        if (agent is null)
            return NotFound(new { message = "Agente não encontrado." });

        if (scopedCompanyId.HasValue && agent.Device != null && agent.Device.CompanyId != scopedCompanyId.Value)
            return Forbid();

        var device = agent.Device;
        if (device is not null)
        {
            var deviceId = device.Id;

            // Remove métricas e dados dependentes diretamente no banco (evita travamento em cascata no SQLite).
            await db.SensorReadings.Where(x => x.DeviceId == deviceId).ExecuteDeleteAsync(ct);
            await db.DeviceEvents.Where(x => x.DeviceId == deviceId).ExecuteDeleteAsync(ct);
            await db.DeviceHeartbeats.Where(x => x.DeviceId == deviceId).ExecuteDeleteAsync(ct);
            await db.AlertInstances.Where(x => x.DeviceId == deviceId).ExecuteDeleteAsync(ct);
            await db.AgentInstallations.Where(x => x.DeviceId == deviceId).ExecuteDeleteAsync(ct);
            await db.Devices.Where(x => x.Id == deviceId).ExecuteDeleteAsync(ct);
        }
        else
        {
            await db.AgentInstallations.Where(x => x.Id == agent.Id).ExecuteDeleteAsync(ct);
        }

        return NoContent();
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
            DeviceHostname = d.Device != null ? (string.IsNullOrWhiteSpace(d.Device.DisplayName) ? d.Device.Hostname : d.Device.DisplayName) : null,
            DeviceDisplayName = d.Device?.DisplayName,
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

    [HttpGet("processes/summary")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> ListProcessesSummary(
        [FromQuery] Guid? companyId,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.DeviceProcessSnapshots
            .Include(p => p.Device)
            .AsNoTracking()
            .AsQueryable();

        if (tenantContext.TenantId.HasValue && !tenantContext.BypassTenantFilter)
            query = query.Where(p => p.TenantId == tenantContext.TenantId.Value);
        if (scopedCompanyId.HasValue)
            query = query.Where(p => p.CompanyId == scopedCompanyId.Value && (p.Device == null || p.Device.CompanyId == scopedCompanyId.Value));
        if (companyId.HasValue)
            query = query.Where(p => p.CompanyId == companyId.Value && (p.Device == null || p.Device.CompanyId == companyId.Value));

        var items = await query
            .OrderByDescending(p => p.TotalCpuPercent)
            .ThenByDescending(p => p.TotalMemoryBytes)
            .Select(p => new
            {
                p.DeviceId,
                p.CompanyId,
                DeviceHostname = p.Device != null ? (p.Device.DisplayName != null && p.Device.DisplayName != "" ? p.Device.DisplayName : p.Device.Hostname) : null,
                DeviceDisplayName = p.Device != null ? p.Device.DisplayName : null,
                p.TotalProcessCount,
                p.TotalCpuPercent,
                p.TotalMemoryBytes,
                p.CollectedAtUtc
            })
            .ToListAsync(ct);

        return Ok(items);
    }

    private static bool IsAllToken(string value)
    {
        var normalized = value.Trim();
        return normalized.Equals("all", StringComparison.OrdinalIgnoreCase)
            || normalized.Equals("todos", StringComparison.OrdinalIgnoreCase)
            || normalized.Equals("todas", StringComparison.OrdinalIgnoreCase);
    }

    private static AlertSeverity[] ResolveSeverityFilter(string raw)
    {
        var normalized = raw.Trim().ToLowerInvariant();
        return normalized switch
        {
            "critical" or "critico" or "crítico" => [AlertSeverity.Critical],
            "warning" or "aviso" or "alerta" => [AlertSeverity.Warning],
            "attention" or "atencao" or "atenção" => [AlertSeverity.Attention],
            "info" or "information" or "informacao" or "informação" => [AlertSeverity.Info],
            "error" or "erro" => [AlertSeverity.Warning, AlertSeverity.Critical],
            _ when Enum.TryParse<AlertSeverity>(raw.Trim(), ignoreCase: true, out var parsed) => [parsed],
            _ => []
        };
    }

    private static DateTimeOffset? ResolvePeriodStartUtc(string? period, string? defaultPeriod)
    {
        var effective = string.IsNullOrWhiteSpace(period) ? defaultPeriod : period.Trim();
        if (string.IsNullOrWhiteSpace(effective) || IsAllToken(effective))
            return null;

        var now = DateTimeOffset.UtcNow;
        return effective.ToLowerInvariant() switch
        {
            "24h" or "1d" => now.AddHours(-24),
            "7d" => now.AddDays(-7),
            "30d" => now.AddDays(-30),
            _ => defaultPeriod is not null && !IsAllToken(defaultPeriod)
                ? ResolvePeriodStartUtc(defaultPeriod, null)
                : null
        };
    }

    private static int ExtractOccurrenceCount(string? metadataJson)
    {
        if (string.IsNullOrWhiteSpace(metadataJson))
            return 1;

        try
        {
            using var doc = JsonDocument.Parse(metadataJson);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
                return 1;

            foreach (var prop in doc.RootElement.EnumerateObject())
            {
                if (!prop.Name.Equals("occurrenceCount", StringComparison.OrdinalIgnoreCase))
                    continue;

                if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetInt32(out var count) && count > 0)
                    return count;

                if (prop.Value.ValueKind == JsonValueKind.String && int.TryParse(prop.Value.GetString(), out var parsed) && parsed > 0)
                    return parsed;
            }
        }
        catch
        {
            // Ignora JSON malformado e assume ocorrência única
        }

        return 1;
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
