using InfraWatch.Api.Data;
using InfraWatch.Api.Security;
using InfraWatch.Contracts.Enums;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1/dashboard")]
[Authorize]
public sealed class DashboardController(InfraWatchDbContext db) : ControllerBase
{
    [HttpGet("summary")]
    [RequirePermission(Security.Permissions.DashboardView)]
    public async Task<IActionResult> GetSummary(
        [FromQuery] Guid? companyId,
        [FromQuery] Guid? siteId,
        CancellationToken ct = default)
    {
        var deviceQuery = db.Devices.AsQueryable();
        if (companyId.HasValue) deviceQuery = deviceQuery.Where(d => d.CompanyId == companyId.Value);
        if (siteId.HasValue) deviceQuery = deviceQuery.Where(d => d.SiteId == siteId.Value);

        var devices = await deviceQuery.ToListAsync(ct);
        var deviceIds = devices.Select(d => d.Id).ToHashSet();

        var totalDevices = devices.Count;
        var onlineDevices = devices.Count(d => d.Status == DeviceStatus.Online);
        var offlineDevices = devices.Count(d => d.Status == DeviceStatus.Offline);
        var warningDevices = devices.Count(d => d.Status == DeviceStatus.Warning);
        var criticalDevices = devices.Count(d => d.Status == DeviceStatus.Critical);
        var serversCount = devices.Count(d => d.IsServer);
        var pendingRebootCount = devices.Count(d => d.PendingReboot);

        var avgHealthScore = devices.Where(d => d.LastHealthScore.HasValue).Select(d => d.LastHealthScore!.Value).DefaultIfEmpty(100).Average();
        var avgComplianceScore = devices.Where(d => d.LastComplianceScore.HasValue).Select(d => d.LastComplianceScore!.Value).DefaultIfEmpty(100).Average();

        var openAlerts = await db.AlertInstances
            .Where(a => a.Status != AlertStatus.Resolved && deviceIds.Contains(a.DeviceId))
            .ToListAsync(ct);

        var pendingChanges = await db.InventoryChanges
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
            .ToListAsync(ct);

        var now = DateTimeOffset.UtcNow;
        var expiringWarranties = await db.WarrantyRecords
            .CountAsync(w => deviceIds.Contains(w.DeviceId) && w.EndDateUtc >= now && w.EndDateUtc <= now.AddDays(30), ct);

        var activeDiagnostics = await db.DiagnosticFindings
            .CountAsync(f => deviceIds.Contains(f.DeviceId) && f.IsActive && f.Severity >= AlertSeverity.Warning, ct);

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
                    d.Status,
                    d.LastHealthScore,
                    d.LastComplianceScore,
                    d.LastCpuUsagePercent,
                    d.LastMemoryUsagePercent,
                    d.LastHighestDiskUsagePercent
                })
        });
    }
}
