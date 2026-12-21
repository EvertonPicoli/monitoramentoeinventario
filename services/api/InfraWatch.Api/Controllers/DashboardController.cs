using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Security;
using InfraWatch.Contracts.Enums;
using InfraWatch.Contracts.Storage;
using InfraWatch.Contracts.Tickets;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1/dashboard")]
[Authorize]
public sealed class DashboardController(InfraWatchDbContext db, ITenantContext tenantContext) : ControllerBase
{
    [HttpGet("summary")]
    [RequirePermission(Security.Permissions.DashboardView)]
    public async Task<IActionResult> GetSummary(
        [FromQuery] Guid? companyId,
        [FromQuery] Guid? siteId,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var deviceQuery = db.Devices.AsQueryable();
        if (scopedCompanyId.HasValue) deviceQuery = deviceQuery.Where(d => d.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue) deviceQuery = deviceQuery.Where(d => d.CompanyId == companyId.Value);
        if (siteId.HasValue) deviceQuery = deviceQuery.Where(d => d.SiteId == siteId.Value);

        var devices = await deviceQuery.ToListAsync(ct);
        var deviceIds = devices.Select(d => d.Id).ToHashSet();
        var deviceHostMap = devices.ToDictionary(d => d.Id, d => d.Hostname);
        var deviceDisplayMap = devices.ToDictionary(d => d.Id, d => d.DisplayName);

        var now = DateTimeOffset.UtcNow;
        var offlineThreshold = now.AddSeconds(-90);
        var staleChanged = false;
        foreach (var d in devices)
        {
            if (d.Status != DeviceStatus.Offline && (!d.LastSeenAtUtc.HasValue || d.LastSeenAtUtc.Value < offlineThreshold))
            {
                d.Status = DeviceStatus.Offline;
                staleChanged = true;
            }
        }
        if (staleChanged)
        {
            await db.SaveChangesAsync(ct);
        }

        var totalDevices = devices.Count;
        var onlineDevices = devices.Count(d => d.Status == DeviceStatus.Online);
        var offlineDevices = devices.Count(d => d.Status == DeviceStatus.Offline);
        var warningDevices = devices.Count(d => d.Status == DeviceStatus.Warning);
        var criticalDevices = devices.Count(d => d.Status == DeviceStatus.Critical);
        var serversCount = devices.Count(d => d.IsServer);
        var pendingRebootCount = devices.Count(d => d.PendingReboot);

        var avgHealthScore = devices.Where(d => d.LastHealthScore.HasValue).Select(d => d.LastHealthScore!.Value).DefaultIfEmpty(100).Average();
        var avgComplianceScore = devices.Where(d => d.LastComplianceScore.HasValue).Select(d => d.LastComplianceScore!.Value).DefaultIfEmpty(100).Average();

        var openAlerts = deviceIds.Count == 0
            ? new List<Domain.Entities.AlertInstance>()
            : await db.AlertInstances
                .Where(a => a.Status != AlertStatus.Resolved && deviceIds.Contains(a.DeviceId))
                .OrderByDescending(a => a.OpenedAtUtc)
                .ToListAsync(ct);

        var pendingChanges = deviceIds.Count == 0
            ? new List<object>()
            : (await db.InventoryChanges
                .Where(c => deviceIds.Contains(c.DeviceId) &&
                            (c.Status == HardwareChangeStatus.Detected ||
                             c.Status == HardwareChangeStatus.AwaitingConfirmation ||
                             c.Status == HardwareChangeStatus.AwaitingAnalysis ||
                             c.Status == HardwareChangeStatus.Investigating))
                .OrderByDescending(c => c.DetectedAtUtc)
                .Take(10)
                .Select(c => new
                {
                    c.Id,
                    c.DeviceId,
                    c.Summary,
                    c.Status,
                    c.ConfidenceScore,
                    c.DetectedAtUtc
                })
                .ToListAsync(ct)).Cast<object>().ToList();

        var expiringWarranties = deviceIds.Count == 0
            ? 0
            : await db.WarrantyRecords
                .CountAsync(w => deviceIds.Contains(w.DeviceId) && w.EndDateUtc >= now && w.EndDateUtc <= now.AddDays(30), ct);

        var activeDiagnostics = deviceIds.Count == 0
            ? 0
            : await db.DiagnosticFindings
                .CountAsync(f => deviceIds.Contains(f.DeviceId) && f.IsActive && f.Severity >= AlertSeverity.Warning, ct);

        var osDistribution = devices
            .GroupBy(d => string.IsNullOrWhiteSpace(d.OperatingSystem) ? "Não identificado" : d.OperatingSystem.Trim())
            .Select(g => new { Name = g.Key, Count = g.Count() })
            .OrderByDescending(x => x.Count)
            .ToList();

        var trendStart = now.AddDays(-7);
        var healthHistory = deviceIds.Count == 0
            ? new List<Domain.Entities.HealthScoreRecord>()
            : await db.HealthScoreRecords
                .Where(h => deviceIds.Contains(h.DeviceId) && h.CalculatedAtUtc >= trendStart)
                .OrderBy(h => h.CalculatedAtUtc)
                .ToListAsync(ct);

        var healthTrend = healthHistory
            .GroupBy(h => h.CalculatedAtUtc.UtcDateTime.Date)
            .OrderBy(g => g.Key)
            .Select(g => new
            {
                Date = g.Key.ToString("yyyy-MM-dd"),
                AvgHealthScore = Math.Round(g.Average(x => x.OperationalScore), 1),
                AvgComplianceScore = Math.Round(g.Average(x => x.ComplianceScore), 1),
                SampleCount = g.Count()
            })
            .ToList();

        var recentIncidents = openAlerts
            .Take(10)
            .Select(a => new
            {
                a.Id,
                Type = "Alert",
                a.DeviceId,
                DeviceHostname = deviceHostMap.TryGetValue(a.DeviceId, out var h) ? h : null,
                DeviceDisplayName = deviceDisplayMap.TryGetValue(a.DeviceId, out var dn) ? dn : null,
                a.Title,
                a.Category,
                a.Severity,
                a.Status,
                OccurredAtUtc = a.OpenedAtUtc
            })
            .ToList();

        var diskRecords = deviceIds.Count == 0
            ? new List<DiskHealthRecord>()
            : await db.DiskHealthRecords
                .Where(d => deviceIds.Contains(d.DeviceId))
                .ToListAsync(ct);

        var protectedBitLockerDisks = diskRecords.Count(d => DiskHealthRecord.IsBitLockerProtected(d.BitLockerStatus));
        var worstDisks = diskRecords
            .OrderBy(d => d.HealthScore)
            .ThenByDescending(d => d.RiskLevel)
            .Take(6)
            .Select(d => new
            {
                d.Id,
                d.DeviceId,
                DeviceHostname = deviceHostMap.TryGetValue(d.DeviceId, out var h) ? h : null,
                DeviceDisplayName = deviceDisplayMap.TryGetValue(d.DeviceId, out var dn) ? dn : null,
                d.Model,
                d.MediaType,
                d.InterfaceType,
                d.HealthScore,
                d.RiskLevel,
                d.PredictFailure,
                d.EstimatedRemainingLifePercent,
                d.EstimatedFailureSummary,
                d.ReallocatedSectorCount,
                d.CurrentPendingSectorCount,
                d.OfflineUncorrectableCount,
                d.MediaAndDataIntegrityErrors,
                d.ReadErrorsUncorrected,
                d.WriteErrorsUncorrected,
                d.TemperatureC,
                d.WearPercentage,
                d.BitLockerStatus,
                d.CollectedAtUtc
            })
            .ToList();

        var activeTickets = deviceIds.Count == 0
            ? new List<SupportTicket>()
            : await db.SupportTickets
                .AsNoTracking()
                .Where(t => deviceIds.Contains(t.DeviceId) &&
                            (t.Status == SupportTicketStatus.Open ||
                             t.Status == SupportTicketStatus.InProgress ||
                             t.Status == SupportTicketStatus.WaitingUser))
                .ToListAsync(ct);

        var recentOpenTickets = activeTickets
            .OrderByDescending(t => t.LastMessageAtUtc)
            .Take(5)
            .Select(t => new
            {
                t.Id,
                t.TicketNumber,
                t.DeviceId,
                DeviceHostname = deviceHostMap.TryGetValue(t.DeviceId, out var h) ? h : string.Empty,
                DeviceDisplayName = deviceDisplayMap.TryGetValue(t.DeviceId, out var dn) ? dn : null,
                t.RequesterName,
                t.Subject,
                t.Status,
                t.Priority,
                t.UnreadForTechCount,
                t.OpenedAtUtc,
                t.LastMessageAtUtc,
                t.LastMessagePreview
            })
            .ToList();

        return Ok(new
        {
            GeneratedAtUtc = now,
            Fleet = new
            {
                TotalDevices = totalDevices,
                Online = onlineDevices,
                Offline = offlineDevices,
                Warning = warningDevices,
                Critical = criticalDevices,
                Servers = serversCount,
                Workstations = totalDevices - serversCount,
                PendingReboot = pendingRebootCount
            },
            Scores = new
            {
                AverageOperationalHealth = Math.Round(avgHealthScore, 1),
                AveragePatrimonialCompliance = Math.Round(avgComplianceScore, 1)
            },
            Alerts = new
            {
                TotalOpen = openAlerts.Count,
                Critical = openAlerts.Count(a => a.Severity == AlertSeverity.Critical),
                Warning = openAlerts.Count(a => a.Severity == AlertSeverity.Warning),
                Attention = openAlerts.Count(a => a.Severity == AlertSeverity.Attention),
                Info = openAlerts.Count(a => a.Severity == AlertSeverity.Info)
            },
            Inventory = new
            {
                PendingHardwareChangesCount = pendingChanges.Count,
                RecentPendingChanges = pendingChanges,
                ExpiringWarranties30Days = expiringWarranties
            },
            Diagnostics = new
            {
                ActiveHighSeverityFindings = activeDiagnostics
            },
            TopRiskDevices = devices
                .OrderBy(d => d.LastHealthScore ?? 100)
                .Take(5)
                .Select(d => new
                {
                    d.Id,
                    d.Hostname,
                    d.DisplayName,
                    d.Status,
                    d.LastHealthScore,
                    d.LastComplianceScore,
                    d.LastCpuUsagePercent,
                    d.LastMemoryUsagePercent,
                    d.LastHighestDiskUsagePercent
                }),
            OsDistribution = osDistribution,
            HealthTrend = healthTrend,
            RecentIncidents = recentIncidents,
            StorageHealth = new
            {
                TotalDisks = diskRecords.Count,
                HealthyDisks = diskRecords.Count(d => d.RiskLevel == DiskHealthRiskLevel.Healthy),
                AttentionDisks = diskRecords.Count(d => d.RiskLevel == DiskHealthRiskLevel.Attention),
                WarningDisks = diskRecords.Count(d => d.RiskLevel == DiskHealthRiskLevel.Warning),
                CriticalDisks = diskRecords.Count(d => d.RiskLevel == DiskHealthRiskLevel.Critical),
                TotalBadBlocks = diskRecords.Sum(d => d.TotalBadBlocks()),
                TotalReadWriteErrors = diskRecords.Sum(d => d.TotalReadWriteErrors()),
                ProtectedBitLockerDisks = protectedBitLockerDisks,
                UnprotectedBitLockerDisks = diskRecords.Count - protectedBitLockerDisks,
                WorstDisks = worstDisks
            },
            SupportTickets = new
            {
                OpenCount = activeTickets.Count(t => t.Status == SupportTicketStatus.Open),
                InProgressCount = activeTickets.Count(t => t.Status == SupportTicketStatus.InProgress),
                WaitingUserCount = activeTickets.Count(t => t.Status == SupportTicketStatus.WaitingUser),
                UnreadMessagesCount = activeTickets.Sum(t => t.UnreadForTechCount),
                RecentOpenTickets = recentOpenTickets
            }
        });
    }
}
