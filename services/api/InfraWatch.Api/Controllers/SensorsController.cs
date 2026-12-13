using InfraWatch.Api.Data;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Security;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1/sensors")]
[Authorize]
public sealed class SensorsController(InfraWatchDbContext db, ITenantContext tenantContext) : ControllerBase
{
    [HttpGet("tree")]
    [RequirePermission(Security.Permissions.SensorsRead)]
    public async Task<IActionResult> GetTree(
        [FromQuery] Guid? deviceId,
        [FromQuery] Guid? companyId,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.Sensors.AsQueryable();
        if (scopedCompanyId.HasValue)
            query = query.Where(s => s.Device != null && s.Device.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue)
            query = query.Where(s => s.Device != null && s.Device.CompanyId == companyId.Value);
        if (deviceId.HasValue)
            query = query.Where(s => s.DeviceId == deviceId.Value);

        var sensors = await query
            .OrderBy(s => s.Category)
            .ThenBy(s => s.Name)
            .ToListAsync(ct);

        var tree = sensors
            .GroupBy(s => s.Category)
            .Select(g => new
            {
                Category = g.Key.ToString(),
                Count = g.Count(),
                Sensors = g.Select(s => new
                {
                    s.Id,
                    s.DeviceId,
                    s.SensorKey,
                    s.Name,
                    s.HardwarePath,
                    s.SensorType,
                    s.Unit,
                    s.SourceProvider,
                    s.WarningThreshold,
                    s.CriticalThreshold,
                    s.IsFavorite,
                    s.IsEnabled,
                    s.LastNumericValue,
                    s.LastTextValue,
                    s.LastAvailabilityState,
                    s.LastQuality,
                    s.LastCollectedAtUtc
                }).ToList()
            });

        return Ok(tree);
    }

    [HttpGet("{id:guid}/readings")]
    [RequirePermission(Security.Permissions.SensorsRead)]
    public async Task<IActionResult> GetReadings(
        Guid id,
        [FromQuery] string period = "24h",
        [FromQuery] int maxPoints = 500,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var sensorExists = await db.Sensors.AnyAsync(
            s => s.Id == id && (!scopedCompanyId.HasValue || (s.Device != null && s.Device.CompanyId == scopedCompanyId.Value)),
            ct);
        if (!sensorExists) return NotFound();

        var now = DateTimeOffset.UtcNow;
        var fromUtc = period.ToLowerInvariant() switch
        {
            "15m" => now.AddMinutes(-15),
            "1h" => now.AddHours(-1),
            "6h" => now.AddHours(-6),
            "24h" => now.AddHours(-24),
            "7d" => now.AddDays(-7),
            "30d" => now.AddDays(-30),
            "90d" => now.AddDays(-90),
            _ => now.AddHours(-24)
        };

        var readings = await db.SensorReadings
            .Where(r => r.SensorId == id && r.CollectedAtUtc >= fromUtc)
            .OrderBy(r => r.CollectedAtUtc)
            .Take(Math.Clamp(maxPoints, 10, 5000))
            .Select(r => new
            {
                r.CollectedAtUtc,
                r.NumericValue,
                r.TextValue,
                r.AvailabilityState,
                r.Quality,
                r.StatusMessage
            })
            .ToListAsync(ct);

        return Ok(readings);
    }

    [HttpPatch("{id:guid}")]
    [RequirePermission(Security.Permissions.SensorsManage)]
    public async Task<IActionResult> UpdateThresholdsAndFavorite(
        Guid id,
        [FromBody] UpdateSensorThresholdsRequest request,
        CancellationToken ct)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var sensor = await db.Sensors
            .FirstOrDefaultAsync(
                s => s.Id == id && (!scopedCompanyId.HasValue || (s.Device != null && s.Device.CompanyId == scopedCompanyId.Value)),
                ct);
        if (sensor is null) return NotFound();

        if (request.WarningThreshold.HasValue) sensor.WarningThreshold = request.WarningThreshold;
        if (request.CriticalThreshold.HasValue) sensor.CriticalThreshold = request.CriticalThreshold;
        if (request.IsFavorite.HasValue) sensor.IsFavorite = request.IsFavorite.Value;
        if (request.IsEnabled.HasValue) sensor.IsEnabled = request.IsEnabled.Value;

        await db.SaveChangesAsync(ct);
        return Ok(sensor);
    }
}
