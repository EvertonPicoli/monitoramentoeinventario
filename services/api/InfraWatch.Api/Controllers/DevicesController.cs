using System.Text.Json;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using InfraWatch.Contracts.Api;
using InfraWatch.Contracts.Enums;
using InfraWatch.Contracts.Processes;
using InfraWatch.Contracts.Storage;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1/devices")]
[Authorize]
public sealed class DevicesController(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    DiagnosticAndHealthService diagnosticService,
    AgentAuthService agentAuthService,
    AuditService auditService,
    VirusTotalScanService virusTotalScanService,
    VictoriaMetricsService victoriaMetrics) : ControllerBase
{
    private IQueryable<Device> ScopedDevices()
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var q = db.Devices.AsQueryable();
        if (scopedCompanyId.HasValue)
            q = q.Where(d => d.CompanyId == scopedCompanyId.Value);
        return q;
    }

    private Task<bool> DeviceInScopeAsync(Guid deviceId, CancellationToken ct)
        => ScopedDevices().AnyAsync(d => d.Id == deviceId, ct);

    [HttpGet]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> List(
        [FromQuery] Guid? companyId,
        [FromQuery] Guid? siteId,
        [FromQuery] DeviceStatus? status,
        [FromQuery] bool? isServer,
        [FromQuery] string? search,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 25,
        CancellationToken ct = default)
    {
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, 200);

        var offlineThreshold = DateTimeOffset.UtcNow.AddSeconds(-90);
        var staleDevices = await ScopedDevices()
            .Where(d => d.Status != DeviceStatus.Offline && (!d.LastSeenAtUtc.HasValue || d.LastSeenAtUtc.Value < offlineThreshold))
            .ToListAsync(ct);
        if (staleDevices.Count > 0)
        {
            foreach (var sd in staleDevices)
                sd.Status = DeviceStatus.Offline;
            await db.SaveChangesAsync(ct);
        }

        var query = ScopedDevices();
        if (companyId.HasValue) query = query.Where(d => d.CompanyId == companyId.Value);
        if (siteId.HasValue) query = query.Where(d => d.SiteId == siteId.Value);
        if (status.HasValue) query = query.Where(d => d.Status == status.Value);
        if (isServer.HasValue) query = query.Where(d => d.IsServer == isServer.Value);
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLower();
            query = query.Where(d =>
                d.Hostname.ToLower().Contains(term) ||
                (d.DisplayName != null && d.DisplayName.ToLower().Contains(term)) ||
                (d.AssetTag != null && d.AssetTag.ToLower().Contains(term)) ||
                (d.PrimaryIpAddress != null && d.PrimaryIpAddress.ToLower().Contains(term)) ||
                (d.SerialNumber != null && d.SerialNumber.ToLower().Contains(term)));
        }

        var totalCount = await query.CountAsync(ct);
        var items = await query
            .OrderBy(d => d.DisplayName != null && d.DisplayName != "" ? d.DisplayName : d.Hostname)
            .ThenBy(d => d.Hostname)
            .ThenBy(d => d.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(d => new
            {
                d.Id,
                d.CompanyId,
                d.SiteId,
                d.DepartmentId,
                d.Hostname,
                d.DisplayName,
                d.Fqdn,
                d.AssetTag,
                d.OperatingSystem,
                d.Manufacturer,
                d.Model,
                d.SerialNumber,
                d.IsServer,
                d.Status,
                d.MonitoringProfile,
                d.PrimaryIpAddress,
                d.LoggedInUser,
                d.AssignedUser,
                d.PendingReboot,
                d.LastCpuUsagePercent,
                d.LastMemoryUsagePercent,
                LastHighestDiskUsagePercent = d.LastHighestDiskUsagePercent ?? db.Sensors
                    .Where(s => s.DeviceId == d.Id &&
                                s.Category == SensorCategory.Storage &&
                                s.LastAvailabilityState == SensorAvailabilityState.Available &&
                                s.LastNumericValue != null &&
                                (s.SensorType == SensorType.Percentage || s.Unit == "%") &&
                                (s.Name.Contains("Used") || s.Name.Contains("Usado") || s.Name.Contains("Space") || s.Name.Contains("Load")))
                    .Max(s => s.LastNumericValue),
                MaxTemperatureC = db.Sensors
                    .Where(s => s.DeviceId == d.Id &&
                                s.SensorType == SensorType.Temperature &&
                                s.LastAvailabilityState == SensorAvailabilityState.Available &&
                                s.LastNumericValue != null &&
                                s.LastNumericValue > 0 &&
                                s.LastNumericValue < 105 &&
                                !(s.Name.Contains("Temperature #") &&
                                  (s.Name.Contains("ITE") || s.Name.Contains("NCT") || s.Name.Contains("F718") || s.Name.Contains("IT8"))))
                    .Max(s => s.LastNumericValue),
                d.LastHealthScore,
                d.LastComplianceScore,
                d.LastSeenAtUtc,
                OpenAlertsCount = db.AlertInstances.Count(a => a.DeviceId == d.Id && a.Status != AlertStatus.Resolved),
                PendingChangesCount = db.InventoryChanges.Count(c =>
                    c.DeviceId == d.Id &&
                    (c.Status == HardwareChangeStatus.Detected ||
                     c.Status == HardwareChangeStatus.AwaitingConfirmation ||
                     c.Status == HardwareChangeStatus.AwaitingAnalysis ||
                     c.Status == HardwareChangeStatus.Investigating))
            })
            .ToListAsync(ct);

        return Ok(new PagedResult<object>
        {
            Items = items.Cast<object>().ToList(),
            Page = page,
            PageSize = pageSize,
            TotalCount = totalCount
        });
    }

    [HttpGet("{id:guid}")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> GetDetail(Guid id, CancellationToken ct)
    {
        var device = await ScopedDevices()
            .Include(d => d.Company)
            .Include(d => d.Site)
            .Include(d => d.Department)
            .FirstOrDefaultAsync(d => d.Id == id, ct);

        if (device is null) return NotFound();

        var agent = await db.AgentInstallations.FirstOrDefaultAsync(a => a.DeviceId == id, ct);
        var hasOfficial = await db.OfficialInventories.AnyAsync(o => o.DeviceId == id, ct);
        var openAlerts = await db.AlertInstances.CountAsync(a => a.DeviceId == id && a.Status != AlertStatus.Resolved, ct);
        var latestPosture = await db.SecurityPostureRecords
            .Where(s => s.DeviceId == id)
            .OrderByDescending(s => s.CollectedAtUtc)
            .FirstOrDefaultAsync(ct);
        var latestHealth = await db.HealthScoreRecords
            .Where(h => h.DeviceId == id)
            .OrderByDescending(h => h.CalculatedAtUtc)
            .FirstOrDefaultAsync(ct);

        return Ok(new
        {
            Device = device,
            Agent = agent,
            HasOfficialInventory = hasOfficial,
            OpenAlertsCount = openAlerts,
            LatestSecurityPosture = latestPosture,
            LatestHealth = latestHealth
        });
    }

    [HttpPatch("{id:guid}")]
    [RequirePermission(Security.Permissions.DevicesManage)]
    public async Task<IActionResult> Update(Guid id, [FromBody] UpdateDeviceRequest request, CancellationToken ct)
    {
        var device = await ScopedDevices().FirstOrDefaultAsync(d => d.Id == id, ct)
            ?? throw new DomainException("DEVICE_NOT_FOUND", "Equipamento não encontrado.", StatusCodes.Status404NotFound);

        if (request.SiteId.HasValue)
        {
            var validSite = await db.Sites.AnyAsync(s => s.Id == request.SiteId.Value && s.CompanyId == device.CompanyId, ct);
            if (!validSite)
                throw new DomainException("INVALID_SITE", "Unidade informada não pertence à empresa do equipamento.", StatusCodes.Status400BadRequest);
            device.SiteId = request.SiteId;
        }
        if (request.DepartmentId.HasValue)
        {
            var validDept = await db.Departments.AnyAsync(d => d.Id == request.DepartmentId.Value && d.CompanyId == device.CompanyId, ct);
            if (!validDept)
                throw new DomainException("INVALID_DEPARTMENT", "Departamento informado não pertence à empresa do equipamento.", StatusCodes.Status400BadRequest);
            device.DepartmentId = request.DepartmentId;
        }
        if (request.DeviceGroupId.HasValue)
        {
            var validGroup = await db.DeviceGroups.AnyAsync(g => g.Id == request.DeviceGroupId.Value && g.CompanyId == device.CompanyId, ct);
            if (!validGroup)
                throw new DomainException("INVALID_DEVICE_GROUP", "Grupo informado não pertence à empresa do equipamento.", StatusCodes.Status400BadRequest);
            device.DeviceGroupId = request.DeviceGroupId;
        }
        if (request.DisplayName is not null)
            device.DisplayName = string.IsNullOrWhiteSpace(request.DisplayName) ? null : request.DisplayName.Trim();
        if (request.AssetTag is not null) device.AssetTag = request.AssetTag.Trim();
        if (request.AssignedUser is not null) device.AssignedUser = request.AssignedUser.Trim();
        if (request.MonitoringProfile.HasValue) device.MonitoringProfile = request.MonitoringProfile.Value;
        if (request.Notes is not null) device.Notes = request.Notes.Trim();
        if (request.RequestImmediateInventory.HasValue) device.RequestImmediateInventory = request.RequestImmediateInventory.Value;
        if (request.RequestDiagnostics.HasValue) device.RequestDiagnostics = request.RequestDiagnostics.Value;

        await db.SaveChangesAsync(ct);
        await auditService.RecordAsync("DEVICE_UPDATED", nameof(Device), device.Id.ToString(), request, ct: ct);
        return Ok(device);
    }

    [HttpPost("{id:guid}/revoke-agent")]
    [RequirePermission(Security.Permissions.AgentsManage)]
    public async Task<IActionResult> RevokeAgent(Guid id, [FromBody] AlertActionRequest? request, CancellationToken ct)
    {
        if (!await DeviceInScopeAsync(id, ct)) return NotFound();
        await agentAuthService.RevokeDeviceCredentialsAsync(id, request?.Note ?? "Revogação administrativa", ct);
        return Ok(new { message = "Credenciais do agente revogadas com sucesso." });
    }

    [HttpGet("{id:guid}/sensors")]
    [RequirePermission(Security.Permissions.SensorsRead)]
    public async Task<IActionResult> GetSensors(Guid id, CancellationToken ct)
    {
        if (!await DeviceInScopeAsync(id, ct)) return NotFound();
        var sensors = await db.Sensors
            .Where(s => s.DeviceId == id)
            .OrderBy(s => s.Category)
            .ThenBy(s => s.Name)
            .ToListAsync(ct);
        return Ok(sensors);
    }

    [HttpGet("{id:guid}/timeseries")]
    [RequirePermission(Security.Permissions.SensorsRead)]
    public async Task<IActionResult> GetTimeSeries(
        Guid id,
        [FromQuery] Guid? sensorId,
        [FromQuery] string period = "24h",
        CancellationToken ct = default)
    {
        if (!await DeviceInScopeAsync(id, ct)) return NotFound();
        var now = DateTimeOffset.UtcNow;
        var (fromUtc, source, step) = period.ToLowerInvariant() switch
        {
            "15m" => (now.AddMinutes(-15), "raw", "15s"),
            "1h" => (now.AddHours(-1), "raw", "30s"),
            "6h" => (now.AddHours(-6), "raw", "60s"),
            "24h" => (now.AddHours(-24), "raw", "30s"),
            "7d" => (now.AddDays(-7), "5m", "15m"),
            "30d" => (now.AddDays(-30), "1h", "1h"),
            "90d" => (now.AddDays(-90), "1h", "1h"),
            _ => (now.AddHours(-24), "raw", "5m")
        };

        var targetSensorId = sensorId ?? await db.Sensors
            .Where(s => s.DeviceId == id)
            .OrderByDescending(s => s.IsFavorite)
            .Select(s => (Guid?)s.Id)
            .FirstOrDefaultAsync(ct);

        if (!targetSensorId.HasValue)
            return Ok(Array.Empty<TimeSeriesPointDto>());

        // Leitura direta do banco relacional (SQLite / PostgreSQL).
        _ = (step, victoriaMetrics);

        if (source is "5m" or "1h")
        {
            var aggs = await db.SensorAggregates
                .Where(a => a.DeviceId == id && a.SensorId == targetSensorId.Value && a.Granularity == source && a.BucketStartUtc >= fromUtc)
                .OrderBy(a => a.BucketStartUtc)
                .Select(a => new TimeSeriesPointDto(a.BucketStartUtc, a.AvgValue, a.MinValue, a.MaxValue, a.SampleCount))
                .ToListAsync(ct);

            if (aggs.Count > 0 && (now - aggs[^1].TimestampUtc).TotalMinutes <= 10)
                return Ok(aggs);
        }

        // Fallback para leituras brutas quando agregados ainda não foram materializados.
        // Busca as 300 leituras MAIS RECENTES e reordena cronologicamente para o gráfico.
        var raw = await db.SensorReadings
            .Where(r => r.DeviceId == id && r.SensorId == targetSensorId.Value && r.CollectedAtUtc >= fromUtc && r.NumericValue != null)
            .OrderByDescending(r => r.CollectedAtUtc)
            .Take(300)
            .Select(r => new TimeSeriesPointDto(r.CollectedAtUtc, r.NumericValue, r.NumericValue, r.NumericValue, 1))
            .ToListAsync(ct);

        raw.Reverse();
        return Ok(raw);
    }

    [HttpGet("{id:guid}/events")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> GetEvents(Guid id, [FromQuery] int take = 100, CancellationToken ct = default)
    {
        if (!await DeviceInScopeAsync(id, ct)) return NotFound();
        var events = await db.DeviceEvents
            .Where(e => e.DeviceId == id)
            .OrderByDescending(e => e.OccurredAtUtc)
            .Take(Math.Clamp(take, 1, 500))
            .ToListAsync(ct);
        return Ok(events);
    }

    [HttpGet("{id:guid}/security")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> GetSecurity(Guid id, CancellationToken ct)
    {
        if (!await DeviceInScopeAsync(id, ct)) return NotFound();
        var history = await db.SecurityPostureRecords
            .Where(s => s.DeviceId == id)
            .OrderByDescending(s => s.CollectedAtUtc)
            .Take(10)
            .ToListAsync(ct);
        return Ok(new { Latest = history.FirstOrDefault(), History = history });
    }

    [HttpGet("{id:guid}/server-roles")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> GetServerRoles(Guid id, CancellationToken ct)
    {
        if (!await DeviceInScopeAsync(id, ct)) return NotFound();
        var roles = await db.ServerRoleRecords.Where(r => r.DeviceId == id).OrderBy(r => r.RoleName).ToListAsync(ct);
        return Ok(roles);
    }

    [HttpGet("{id:guid}/backups")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> GetBackups(Guid id, CancellationToken ct)
    {
        if (!await DeviceInScopeAsync(id, ct)) return NotFound();
        var backups = await db.BackupJobRecords.Where(b => b.DeviceId == id).OrderByDescending(b => b.LastRunUtc).ToListAsync(ct);
        return Ok(backups);
    }

    [HttpGet("{id:guid}/disk-health")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> GetDiskHealth(Guid id, CancellationToken ct)
    {
        if (!await DeviceInScopeAsync(id, ct)) return NotFound();

        var records = await db.DiskHealthRecords
            .Where(d => d.DeviceId == id)
            .OrderBy(d => d.DiskIndex)
            .ToListAsync(ct);

        var result = records.Select(d => new
        {
            d.Id,
            d.DeviceId,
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
        });

        return Ok(result);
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

    [HttpGet("{id:guid}/processes")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<ActionResult<DeviceProcessSnapshotDto>> GetProcesses(Guid id, CancellationToken ct)
    {
        var device = await ScopedDevices()
            .AsNoTracking()
            .Select(d => new { d.Id, d.Hostname, d.DisplayName })
            .FirstOrDefaultAsync(d => d.Id == id, ct);

        if (device is null) return NotFound();

        var snapshot = await db.DeviceProcessSnapshots
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.DeviceId == id, ct);

        if (snapshot is null)
        {
            return Ok(new DeviceProcessSnapshotDto
            {
                DeviceId = device.Id,
                DeviceHostname = device.Hostname,
                DeviceDisplayName = device.DisplayName,
                CollectedAtUtc = default,
                TotalProcessCount = 0,
                TotalCpuPercent = 0,
                TotalMemoryBytes = 0,
                Processes = [],
                Connections = []
            });
        }

        return Ok(new DeviceProcessSnapshotDto
        {
            DeviceId = device.Id,
            DeviceHostname = device.Hostname,
            DeviceDisplayName = device.DisplayName,
            CollectedAtUtc = snapshot.CollectedAtUtc,
            TotalProcessCount = snapshot.TotalProcessCount,
            TotalCpuPercent = snapshot.TotalCpuPercent,
            TotalMemoryBytes = snapshot.TotalMemoryBytes,
            Processes = DeserializeProcesses(snapshot.ProcessesJson),
            Connections = DeserializeConnections(snapshot.ConnectionsJson)
        });
    }

    private static List<RunningProcessDto> DeserializeProcesses(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try
        {
            return JsonSerializer.Deserialize<List<RunningProcessDto>>(json) ?? [];
        }
        catch
        {
            return [];
        }
    }

    private static List<NetworkConnectionDto> DeserializeConnections(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try
        {
            return JsonSerializer.Deserialize<List<NetworkConnectionDto>>(json) ?? [];
        }
        catch
        {
            return [];
        }
    }

    [HttpGet("{id:guid}/diagnostics")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> GetDiagnostics(Guid id, CancellationToken ct)
    {
        if (!await DeviceInScopeAsync(id, ct)) return NotFound();
        var findings = await db.DiagnosticFindings
            .Where(f => f.DeviceId == id && f.IsActive)
            .OrderByDescending(f => f.Severity)
            .ThenByDescending(f => f.DetectedAtUtc)
            .ToListAsync(ct);
        return Ok(findings);
    }

    [HttpPost("{id:guid}/diagnostics/run")]
    [RequirePermission(Security.Permissions.DevicesManage)]
    public async Task<IActionResult> RunDiagnostics(Guid id, CancellationToken ct)
    {
        var device = await ScopedDevices().FirstOrDefaultAsync(d => d.Id == id, ct)
            ?? throw new DomainException("DEVICE_NOT_FOUND", "Equipamento não encontrado.", StatusCodes.Status404NotFound);
        var (health, findings) = await diagnosticService.EvaluateDeviceAsync(device, ct);
        return Ok(new { Health = health, Findings = findings });
    }

    [HttpGet("{id:guid}/health")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> GetHealth(Guid id, CancellationToken ct)
    {
        if (!await DeviceInScopeAsync(id, ct)) return NotFound();
        var history = await db.HealthScoreRecords
            .Where(h => h.DeviceId == id)
            .OrderByDescending(h => h.CalculatedAtUtc)
            .Take(30)
            .ToListAsync(ct);
        return Ok(new { Latest = history.FirstOrDefault(), History = history });
    }

    [HttpGet("{id:guid}/maintenance")]
    [RequirePermission(Security.Permissions.MaintenanceRead)]
    public async Task<IActionResult> GetMaintenance(Guid id, CancellationToken ct)
    {
        if (!await DeviceInScopeAsync(id, ct)) return NotFound();
        var records = await db.MaintenanceRecords.Where(m => m.DeviceId == id).OrderByDescending(m => m.PerformedAtUtc).ToListAsync(ct);
        var schedules = await db.MaintenanceSchedules.Where(s => s.DeviceId == id).OrderBy(s => s.NextDueAtUtc).ToListAsync(ct);
        return Ok(new { Records = records, Schedules = schedules });
    }

    [HttpPost("{id:guid}/maintenance")]
    [RequirePermission(Security.Permissions.MaintenanceManage)]
    public async Task<IActionResult> AddMaintenance(Guid id, [FromBody] CreateMaintenanceRequest request, CancellationToken ct)
    {
        var device = await ScopedDevices().FirstOrDefaultAsync(d => d.Id == id, ct)
            ?? throw new DomainException("DEVICE_NOT_FOUND", "Equipamento não encontrado.", StatusCodes.Status404NotFound);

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

    [HttpGet("{id:guid}/warranties")]
    [RequirePermission(Security.Permissions.InventoryRead)]
    public async Task<IActionResult> GetWarranties(Guid id, CancellationToken ct)
    {
        if (!await DeviceInScopeAsync(id, ct)) return NotFound();
        var warranties = await db.WarrantyRecords.Where(w => w.DeviceId == id).OrderByDescending(w => w.EndDateUtc).ToListAsync(ct);
        return Ok(warranties);
    }

    [HttpPost("{id:guid}/warranties")]
    [RequirePermission(Security.Permissions.InventoryManualManage)]
    public async Task<IActionResult> AddWarranty(Guid id, [FromBody] CreateWarrantyRequest request, CancellationToken ct)
    {
        var device = await ScopedDevices().FirstOrDefaultAsync(d => d.Id == id, ct)
            ?? throw new DomainException("DEVICE_NOT_FOUND", "Equipamento não encontrado.", StatusCodes.Status404NotFound);

        var rec = new WarrantyRecord
        {
            TenantId = device.TenantId,
            DeviceId = device.Id,
            Provider = request.Provider.Trim(),
            ContractNumber = request.ContractNumber?.Trim(),
            InvoiceNumber = request.InvoiceNumber?.Trim(),
            StartDateUtc = request.StartDateUtc,
            EndDateUtc = request.EndDateUtc,
            CoverageDetails = request.CoverageDetails?.Trim()
        };

        db.WarrantyRecords.Add(rec);
        await db.SaveChangesAsync(ct);
        return Created(string.Empty, rec);
    }

    [HttpPost("{id:guid}/processes/scan-virustotal")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<ActionResult<DeviceVirusScanResultDto>> ScanProcessesVirusTotal(
        Guid id,
        [FromQuery] int maxLiveLookups = 4,
        CancellationToken ct = default)
    {
        var device = await ScopedDevices().FirstOrDefaultAsync(d => d.Id == id, ct);
        if (device is null)
            return NotFound();

        var result = await virusTotalScanService.ScanDeviceProcessesAsync(device, maxLiveLookups, ct);
        return Ok(result);
    }

    [HttpGet("{id:guid}/local-users")]
    [RequirePermission(Security.Permissions.DevicesRead)]
    public async Task<IActionResult> GetLocalUsers(Guid id, CancellationToken ct)
    {
        if (!await DeviceInScopeAsync(id, ct))
            return NotFound();

        var users = await db.DeviceLocalUsers
            .AsNoTracking()
            .Where(u => u.DeviceId == id)
            .OrderBy(u => u.IsRemoved)
            .ThenByDescending(u => u.IsAdmin)
            .ThenBy(u => u.Username)
            .Select(u => new
            {
                u.Id,
                u.DeviceId,
                u.Username,
                u.FullName,
                u.Sid,
                u.IsEnabled,
                u.IsAdmin,
                u.PasswordRequired,
                u.Description,
                u.LastSeenAtUtc,
                u.IsRemoved,
                u.RemovedAtUtc
            })
            .ToListAsync(ct);

        return Ok(users);
    }
}
