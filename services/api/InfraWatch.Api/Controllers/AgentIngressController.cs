using System.Text.Json;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Hubs;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;
using InfraWatch.Contracts.Processes;
using InfraWatch.Contracts.Rmm;
using InfraWatch.Contracts.Storage;
using InfraWatch.Contracts.Tickets;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1/agents")]
[EnableRateLimiting("AgentPolicy")]
public sealed class AgentIngressController(
    InfraWatchDbContext db,
    AgentAuthService agentAuthService,
    HardwareChangeDetectionService changeDetectionService,
    AlertEngineService alertEngine,
    DiagnosticAndHealthService diagnosticService,
    AuditService auditService,
    VictoriaMetricsService victoriaMetrics,
    IHubContext<TelemetryHub> hubContext,
    IWebHostEnvironment env) : ControllerBase
{
    private AuthenticatedAgentContext CurrentAgent =>
        (AuthenticatedAgentContext)(HttpContext.Items[AgentAuthenticationFilter.AgentContextItemKey]
            ?? throw new UnauthorizedAccessException("Agente não autenticado."));

    [HttpPost("enroll")]
    [AllowAnonymous]
    [EnableRateLimiting("AuthPolicy")]
    public async Task<ActionResult<AgentEnrollResponse>> Enroll([FromBody] AgentEnrollRequest request, CancellationToken ct)
        => Ok(await agentAuthService.EnrollAsync(request, ct));

    [HttpPost("heartbeat")]
    [AgentAuth]
    public async Task<ActionResult<AgentHeartbeatResponse>> Heartbeat([FromBody] AgentHeartbeatRequest request, CancellationToken ct)
    {
        var agent = CurrentAgent;
        var device = await db.Devices.FirstOrDefaultAsync(d => d.Id == agent.DeviceId, ct)
            ?? throw new DomainException("DEVICE_NOT_FOUND", "Dispositivo não encontrado.", StatusCodes.Status404NotFound);

        var now = DateTimeOffset.UtcNow;
        var wasOffline = device.Status == DeviceStatus.Offline;

        device.LastSeenAtUtc = now;
        device.UptimeSeconds = request.UptimeSeconds;
        device.PrimaryIpAddress = request.PrimaryIpAddress ?? device.PrimaryIpAddress;
        device.LoggedInUser = request.LoggedInUser;
        device.PendingReboot = request.PendingReboot;
        device.LastCpuUsagePercent = request.CpuUsagePercent ?? device.LastCpuUsagePercent;
        device.LastMemoryUsagePercent = request.MemoryUsagePercent ?? device.LastMemoryUsagePercent;
        device.LastHighestDiskUsagePercent = request.HighestDiskUsagePercent ?? device.LastHighestDiskUsagePercent;
        if (device.Status == DeviceStatus.Offline)
            device.Status = DeviceStatus.Online;

        var installation = await db.AgentInstallations.FirstOrDefaultAsync(a => a.DeviceId == device.Id, ct);
        var previousSyncUtc = installation?.LastSuccessfulSyncUtc;
        if (installation is not null)
        {
            installation.AgentVersion = string.IsNullOrWhiteSpace(request.AgentVersion) ? installation.AgentVersion : request.AgentVersion;
            if (!string.IsNullOrWhiteSpace(request.ConfigVersion))
                installation.ConfigVersion = request.ConfigVersion.Trim();
            installation.OfflineQueueDepth = request.OfflineQueueDepth;
            installation.LastSuccessfulSyncUtc = now;
        }

        db.DeviceHeartbeats.Add(new DeviceHeartbeat
        {
            TenantId = agent.TenantId,
            DeviceId = device.Id,
            ReceivedAtUtc = now,
            AgentVersion = request.AgentVersion,
            UptimeSeconds = request.UptimeSeconds,
            PendingReboot = request.PendingReboot,
            OfflineQueueDepth = request.OfflineQueueDepth,
            CpuUsagePercent = request.CpuUsagePercent,
            MemoryUsagePercent = request.MemoryUsagePercent,
            HighestDiskUsagePercent = request.HighestDiskUsagePercent
        });

        var reqInventory = device.RequestImmediateInventory;
        var reqDiagnostics = device.RequestDiagnostics;
        device.RequestImmediateInventory = false;
        device.RequestDiagnostics = false;

        await db.SaveChangesAsync(ct);

        if (wasOffline)
            await alertEngine.ResolveDeviceOfflineAlertAsync(device, ct);

        var cfgEntity = await agentAuthService.GetEffectiveConfigurationEntityAsync(device.TenantId, device.CompanyId, device.Id, ct);
        var config = await agentAuthService.BuildConfigurationAsync(device, ct);
        var versionMismatch = !string.Equals(request.ConfigVersion, config.ConfigVersion, StringComparison.Ordinal);
        var updatedAfterLastSync = cfgEntity is not null &&
            (!previousSyncUtc.HasValue || cfgEntity.UpdatedAtUtc > previousSyncUtc.Value);
        var configChanged = versionMismatch || updatedAfterLastSync;

        var heartbeatPayload = new
        {
            device.Id,
            device.Hostname,
            device.Status,
            device.LastCpuUsagePercent,
            device.LastMemoryUsagePercent,
            device.LastHighestDiskUsagePercent,
            device.LastSeenAtUtc
        };
        var targetGroups = TelemetryHub.GetTargetGroups(agent.TenantId, device.CompanyId);
        await hubContext.Clients.Groups(targetGroups).SendAsync("DeviceHeartbeat", heartbeatPayload, ct);
        await hubContext.Clients.Groups(targetGroups).SendAsync("DeviceStatusChanged", heartbeatPayload, ct);

        return Ok(new AgentHeartbeatResponse
        {
            ServerTimeUtc = now,
            ConfigurationChanged = configChanged,
            LatestConfigVersion = config.ConfigVersion,
            RequestImmediateInventory = reqInventory,
            RequestDiagnostics = reqDiagnostics,
            PendingUpdate = config.UpdateManifest is not null &&
                            !string.Equals(config.UpdateManifest.Version, request.AgentVersion, StringComparison.OrdinalIgnoreCase)
                ? config.UpdateManifest
                : null
        });
    }

    [HttpPost("telemetry")]
    [AgentAuth]
    public async Task<IActionResult> IngestTelemetry([FromBody] TelemetryBatchRequest request, CancellationToken ct)
    {
        if (request.BatchId == Guid.Empty)
            throw new DomainException("INVALID_BATCH_ID", "BatchId é obrigatório e não pode ser vazio.", StatusCodes.Status400BadRequest);

        var agent = CurrentAgent;
        if (!await agentAuthService.TryRegisterBatchAsync(agent.TenantId, agent.DeviceId, request.BatchId, "telemetry", ct))
            return Ok(new { accepted = true, deduplicated = true });

        var device = await db.Devices.FirstOrDefaultAsync(d => d.Id == agent.DeviceId, ct)
            ?? throw new DomainException("DEVICE_NOT_FOUND", "Dispositivo não encontrado.", StatusCodes.Status404NotFound);

        var existingSensors = await db.Sensors
            .Where(s => s.DeviceId == device.Id)
            .ToDictionaryAsync(s => s.SensorKey, StringComparer.OrdinalIgnoreCase, ct);

        foreach (var desc in request.Descriptors)
        {
            if (string.IsNullOrWhiteSpace(desc.SensorKey)) continue;
            if (!existingSensors.TryGetValue(desc.SensorKey, out var sensor))
            {
                sensor = new Sensor
                {
                    TenantId = agent.TenantId,
                    DeviceId = device.Id,
                    SensorKey = desc.SensorKey.Trim(),
                    Name = desc.Name.Trim(),
                    HardwarePath = desc.HardwarePath,
                    Category = desc.Category,
                    SensorType = desc.SensorType,
                    Unit = desc.Unit,
                    SourceProvider = desc.SourceProvider,
                    MinExpectedValue = desc.MinExpectedValue,
                    MaxExpectedValue = desc.MaxExpectedValue,
                    MetadataJson = desc.Metadata is null ? null : JsonSerializer.Serialize(desc.Metadata)
                };
                db.Sensors.Add(sensor);
                existingSensors[sensor.SensorKey] = sensor;
            }
            else
            {
                sensor.Name = desc.Name.Trim();
                sensor.Unit = desc.Unit ?? sensor.Unit;
                sensor.HardwarePath = desc.HardwarePath ?? sensor.HardwarePath;
            }
        }

        await db.SaveChangesAsync(ct);

        var alertBatch = new List<(Sensor Sensor, double? Value)>();
        var vmPoints = new List<(Guid SensorId, double Value, DateTimeOffset TimestampUtc)>();
        foreach (var reading in request.Readings)
        {
            if (string.IsNullOrWhiteSpace(reading.SensorKey)) continue;
            if (!existingSensors.TryGetValue(reading.SensorKey, out var sensor))
            {
                sensor = new Sensor
                {
                    TenantId = agent.TenantId,
                    DeviceId = device.Id,
                    SensorKey = reading.SensorKey.Trim(),
                    Name = reading.SensorKey.Trim(),
                    Category = SensorCategory.Custom,
                    SensorType = SensorType.Other
                };
                db.Sensors.Add(sensor);
                await db.SaveChangesAsync(ct);
                existingSensors[sensor.SensorKey] = sensor;
            }

            var numericValue = reading.NumericValue;
            var availabilityState = reading.AvailabilityState;
            var quality = reading.Quality;
            var statusMessage = reading.StatusMessage;

            // Filtra valores sentinela de hardware (ex.: 255°C / 0xFF em sensores NVAPI ou pinos Super I/O desconectados)
            if (sensor.SensorType == SensorType.Temperature &&
                numericValue.HasValue &&
                (numericValue.Value <= -40d || numericValue.Value >= 150d))
            {
                numericValue = null;
                availabilityState = SensorAvailabilityState.InvalidReading;
                quality = SensorQuality.Bad;
                statusMessage = $"Leitura térmica fora da faixa física plausível ({reading.NumericValue:F1} °C).";
            }

            db.SensorReadings.Add(new SensorReading
            {
                TenantId = agent.TenantId,
                DeviceId = device.Id,
                SensorId = sensor.Id,
                CollectedAtUtc = reading.CollectedAtUtc,
                NumericValue = numericValue,
                TextValue = reading.TextValue,
                AvailabilityState = availabilityState,
                Quality = quality,
                StatusMessage = statusMessage
            });

            if (!sensor.LastCollectedAtUtc.HasValue || reading.CollectedAtUtc >= sensor.LastCollectedAtUtc.Value)
            {
                sensor.LastNumericValue = numericValue;
                sensor.LastTextValue = reading.TextValue;
                sensor.LastAvailabilityState = availabilityState;
                sensor.LastQuality = quality;
                sensor.LastCollectedAtUtc = reading.CollectedAtUtc;
            }

            alertBatch.Add((sensor, numericValue));
            if (numericValue.HasValue)
            {
                vmPoints.Add((sensor.Id, numericValue.Value, reading.CollectedAtUtc));
            }
        }

        var storagePercentValues = existingSensors.Values
            .Where(s => s.Category == SensorCategory.Storage &&
                        s.LastAvailabilityState == SensorAvailabilityState.Available &&
                        s.LastNumericValue.HasValue &&
                        (s.SensorType == SensorType.Percentage || s.Unit == "%") &&
                        (s.Name.Contains("Used", StringComparison.OrdinalIgnoreCase) ||
                         s.Name.Contains("Space", StringComparison.OrdinalIgnoreCase) ||
                         s.Name.Contains("Load", StringComparison.OrdinalIgnoreCase)))
            .Select(s => s.LastNumericValue!.Value)
            .ToList();
        if (storagePercentValues.Count > 0)
        {
            device.LastHighestDiskUsagePercent = Math.Round(storagePercentValues.Max(), 1);
        }

        device.LastSeenAtUtc = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync(ct);

        if (vmPoints.Count > 0)
        {
            // VictoriaMetrics desativado — usando exclusivamente o banco relacional (SQLite / PostgreSQL).
            _ = victoriaMetrics;
        }

        await alertEngine.EvaluateSensorReadingsAsync(device, alertBatch, ct);

        var lastHealthCalc = await db.HealthScoreRecords
            .Where(h => h.DeviceId == device.Id)
            .OrderByDescending(h => h.CalculatedAtUtc)
            .Select(h => (DateTimeOffset?)h.CalculatedAtUtc)
            .FirstOrDefaultAsync(ct);

        if (!device.LastHealthScore.HasValue ||
            !device.LastComplianceScore.HasValue ||
            !lastHealthCalc.HasValue ||
            (DateTimeOffset.UtcNow - lastHealthCalc.Value).TotalMinutes >= 2)
        {
            try
            {
                await diagnosticService.EvaluateDeviceAsync(device, ct);
            }
            catch
            {
                // Diagnóstico periódico não deve falhar a ingestão de telemetria
            }
        }

        var telemetryPayload = new
        {
            DeviceId = device.Id,
            ReadingsCount = request.Readings.Count,
            ReceivedAtUtc = DateTimeOffset.UtcNow
        };
        var deviceGroup = TelemetryHub.GetDeviceGroupName(agent.TenantId, device.Id);
        await hubContext.Clients.Group(deviceGroup).SendAsync("TelemetryBatchReceived", telemetryPayload, ct);
        await hubContext.Clients.Group(deviceGroup).SendAsync("TelemetryReceived", telemetryPayload, ct);
        await hubContext.Clients.Groups(TelemetryHub.GetTargetGroups(agent.TenantId, device.CompanyId))
            .SendAsync("TelemetryReceived", telemetryPayload, ct);

        return Ok(new { accepted = true, readingsIngested = request.Readings.Count });
    }

    [HttpPost("inventory")]
    [AgentAuth]
    public async Task<IActionResult> IngestInventory([FromBody] InventorySnapshotRequest request, CancellationToken ct)
    {
        if (request.SnapshotId == Guid.Empty)
            throw new DomainException("INVALID_BATCH_ID", "SnapshotId é obrigatório e não pode ser vazio.", StatusCodes.Status400BadRequest);

        var agent = CurrentAgent;
        if (!await agentAuthService.TryRegisterBatchAsync(agent.TenantId, agent.DeviceId, request.SnapshotId, "inventory", ct))
            return Ok(new { accepted = true, deduplicated = true });

        var device = await db.Devices.FirstOrDefaultAsync(d => d.Id == agent.DeviceId, ct)
            ?? throw new DomainException("DEVICE_NOT_FOUND", "Dispositivo não encontrado.", StatusCodes.Status404NotFound);

        // Atualiza metadados do dispositivo
        if (!string.IsNullOrWhiteSpace(request.Hostname)) device.Hostname = request.Hostname.Trim();
        if (!string.IsNullOrWhiteSpace(request.DomainOrWorkgroup)) device.DomainOrWorkgroup = request.DomainOrWorkgroup.Trim();
        if (!string.IsNullOrWhiteSpace(request.OperatingSystem)) device.OperatingSystem = request.OperatingSystem.Trim();
        if (!string.IsNullOrWhiteSpace(request.OsVersion)) device.OsVersion = request.OsVersion;
        if (!string.IsNullOrWhiteSpace(request.OsBuild)) device.OsBuild = request.OsBuild;
        if (!string.IsNullOrWhiteSpace(request.Manufacturer)) device.Manufacturer = request.Manufacturer;
        if (!string.IsNullOrWhiteSpace(request.Model)) device.Model = request.Model;
        if (!string.IsNullOrWhiteSpace(request.SerialNumber)) device.SerialNumber = request.SerialNumber;
        if (!string.IsNullOrWhiteSpace(request.BiosVersion)) device.BiosVersion = request.BiosVersion;
        if (!string.IsNullOrWhiteSpace(request.PrimaryIpAddress)) device.PrimaryIpAddress = request.PrimaryIpAddress;
        if (!string.IsNullOrWhiteSpace(request.PrimaryMacAddress)) device.PrimaryMacAddress = request.PrimaryMacAddress;
        device.LastSeenAtUtc = DateTimeOffset.UtcNow;

        // 1. Hardware Snapshot
        var isPartial = string.Equals(request.CollectionReason, "partial", StringComparison.OrdinalIgnoreCase);
        var hwSnapshot = new HardwareSnapshot
        {
            TenantId = agent.TenantId,
            DeviceId = device.Id,
            SnapshotId = request.SnapshotId,
            CollectedAtUtc = request.CollectedAtUtc,
            CollectionReason = request.CollectionReason,
            IsPartial = isPartial,
            ComponentCount = request.HardwareComponents.Count,
            ContentHash = PasswordHasher.ComputeSha256Hex(JsonSerializer.Serialize(request.HardwareComponents))
        };

        foreach (var comp in request.HardwareComponents)
        {
            hwSnapshot.Items.Add(new HardwareSnapshotItem
            {
                TenantId = agent.TenantId,
                DeviceId = device.Id,
                Category = comp.Category,
                ComponentKey = comp.ComponentKey,
                Name = comp.Name,
                Manufacturer = comp.Manufacturer,
                Model = comp.Model,
                SerialNumber = comp.SerialNumber,
                NormalizedSerial = HardwareChangeDetectionService.NormalizeSerial(comp.SerialNumber),
                PartNumber = comp.PartNumber,
                SlotOrLocation = comp.SlotOrLocation,
                FirmwareVersion = comp.FirmwareVersion,
                CapacityBytes = comp.CapacityBytes,
                SpeedMhz = comp.SpeedMhz,
                InterfaceType = comp.InterfaceType,
                Status = comp.Status,
                AttributesJson = comp.Attributes is null ? null : JsonSerializer.Serialize(comp.Attributes)
            });
        }
        db.HardwareSnapshots.Add(hwSnapshot);

        // 2. Software Snapshot
        if (request.SoftwareItems.Count > 0)
        {
            var swSnapshot = new SoftwareSnapshot
            {
                TenantId = agent.TenantId,
                DeviceId = device.Id,
                SnapshotId = request.SnapshotId,
                CollectedAtUtc = request.CollectedAtUtc,
                SoftwareCount = request.SoftwareItems.Count
            };

            foreach (var sw in request.SoftwareItems)
            {
                swSnapshot.Items.Add(new SoftwareInventoryItem
                {
                    TenantId = agent.TenantId,
                    DeviceId = device.Id,
                    Name = sw.Name,
                    Version = sw.Version,
                    Publisher = sw.Publisher,
                    InstalledAtUtc = sw.InstalledAtUtc,
                    InstallLocation = sw.InstallLocation,
                    Architecture = sw.Architecture,
                    EstimatedSizeKb = sw.EstimatedSizeKb,
                    IsSystemComponent = sw.IsSystemComponent
                });
            }
            db.SoftwareSnapshots.Add(swSnapshot);
        }

        // 3. Postura de Segurança
        SecurityPostureRecord? postureRecord = null;
        if (request.SecurityPosture is not null)
        {
            var sp = request.SecurityPosture;
            postureRecord = new SecurityPostureRecord
            {
                TenantId = agent.TenantId,
                DeviceId = device.Id,
                CollectedAtUtc = sp.CollectedAtUtc,
                BitLockerEnabled = sp.BitLockerEnabled,
                BitLockerProtectionStatus = sp.BitLockerProtectionStatus,
                AntivirusEnabled = sp.AntivirusEnabled,
                AntivirusProduct = sp.AntivirusProduct,
                AntivirusUpToDate = sp.AntivirusUpToDate,
                FirewallDomainEnabled = sp.FirewallDomainEnabled,
                FirewallPrivateEnabled = sp.FirewallPrivateEnabled,
                FirewallPublicEnabled = sp.FirewallPublicEnabled,
                SecureBootEnabled = sp.SecureBootEnabled,
                TpmPresent = sp.TpmPresent,
                TpmVersion = sp.TpmVersion,
                UacEnabled = sp.UacEnabled,
                RdpEnabled = sp.RdpEnabled,
                PendingWindowsUpdatesCount = sp.PendingWindowsUpdatesCount,
                LastWindowsUpdateUtc = sp.LastWindowsUpdateUtc,
                LocalAdministratorsCount = sp.LocalAdministratorsCount,
                AdditionalChecksJson = sp.AdditionalChecks is null ? null : JsonSerializer.Serialize(sp.AdditionalChecks)
            };
            db.SecurityPostureRecords.Add(postureRecord);
        }

        // 4. Papéis de Servidor
        if (request.ServerRoles.Count > 0)
        {
            var existingRoles = await db.ServerRoleRecords.Where(r => r.DeviceId == device.Id).ToListAsync(ct);
            db.ServerRoleRecords.RemoveRange(existingRoles);
            foreach (var role in request.ServerRoles)
            {
                db.ServerRoleRecords.Add(new ServerRoleRecord
                {
                    TenantId = agent.TenantId,
                    DeviceId = device.Id,
                    RoleName = role.RoleName,
                    DisplayName = role.DisplayName,
                    IsInstalled = role.IsInstalled,
                    Status = role.Status,
                    HealthSummary = role.HealthSummary,
                    CheckedAtUtc = role.CheckedAtUtc,
                    MetricsJson = role.Metrics is null ? null : JsonSerializer.Serialize(role.Metrics)
                });
            }
        }

        // 5. Backups
        var backupRecords = new List<BackupJobRecord>();
        if (request.BackupJobs.Count > 0)
        {
            var existingBackups = await db.BackupJobRecords.Where(b => b.DeviceId == device.Id).ToListAsync(ct);
            db.BackupJobRecords.RemoveRange(existingBackups);
            foreach (var job in request.BackupJobs)
            {
                var rec = new BackupJobRecord
                {
                    TenantId = agent.TenantId,
                    DeviceId = device.Id,
                    Provider = job.Provider,
                    JobName = job.JobName,
                    Status = job.Status,
                    LastRunUtc = job.LastRunUtc,
                    LastSuccessUtc = job.LastSuccessUtc,
                    NextRunUtc = job.NextRunUtc,
                    BackupSizeBytes = job.BackupSizeBytes,
                    DurationSeconds = job.DurationSeconds,
                    Message = job.Message
                };
                backupRecords.Add(rec);
                db.BackupJobRecords.Add(rec);
            }
        }

        await db.SaveChangesAsync(ct);

        // Detecção de alterações contra o OfficialInventory
        var detectedChange = await changeDetectionService.DetectChangesAsync(device, hwSnapshot, request.HardwareComponents, ct);
        await alertEngine.EvaluateSecurityAndBackupAsync(device, postureRecord, backupRecords, ct);

        var targetGroups = TelemetryHub.GetTargetGroups(agent.TenantId, device.CompanyId);
        await hubContext.Clients.Groups(targetGroups).SendAsync("InventoryUpdated", new
        {
            DeviceId = device.Id,
            device.Hostname,
            HardwareSnapshotId = hwSnapshot.Id,
            ComponentCount = hwSnapshot.ComponentCount,
            CollectedAtUtc = hwSnapshot.CollectedAtUtc
        }, ct);

        if (detectedChange is not null)
        {
            await hubContext.Clients.Groups(targetGroups).SendAsync("HardwareChangeDetected", new
            {
                ChangeId = detectedChange.Id,
                DeviceId = device.Id,
                device.Hostname,
                detectedChange.Summary,
                detectedChange.Status,
                detectedChange.ConfidenceScore,
                detectedChange.DetectedAtUtc
            }, ct);
        }

        return Ok(new
        {
            accepted = true,
            hardwareSnapshotId = hwSnapshot.Id,
            hardwareChangeDetected = detectedChange is not null,
            changeId = detectedChange?.Id
        });
    }

    [HttpPost("events")]
    [AgentAuth]
    public async Task<IActionResult> IngestEvents([FromBody] EventsBatchRequest request, CancellationToken ct)
    {
        if (request.BatchId == Guid.Empty)
            throw new DomainException("INVALID_BATCH_ID", "BatchId é obrigatório e não pode ser vazio.", StatusCodes.Status400BadRequest);

        var agent = CurrentAgent;
        if (!await agentAuthService.TryRegisterBatchAsync(agent.TenantId, agent.DeviceId, request.BatchId, "events", ct))
            return Ok(new { accepted = true, deduplicated = true });

        foreach (var ev in request.Events)
        {
            db.DeviceEvents.Add(new DeviceEvent
            {
                TenantId = agent.TenantId,
                DeviceId = agent.DeviceId,
                Source = ev.Source,
                Channel = ev.Channel,
                EventCode = ev.EventCode,
                Severity = ev.Severity,
                Category = ev.Category,
                Title = ev.Title,
                Message = ev.Message,
                OccurredAtUtc = ev.OccurredAtUtc,
                MetadataJson = ev.Metadata is null ? null : JsonSerializer.Serialize(ev.Metadata)
            });
        }

        await db.SaveChangesAsync(ct);
        return Ok(new { accepted = true, eventsIngested = request.Events.Count });
    }

    [HttpPost("disk-health")]
    [AgentAuth]
    public async Task<IActionResult> IngestDiskHealth([FromBody] DiskHealthBatchRequest request, CancellationToken ct)
    {
        if (request.BatchId == Guid.Empty)
            throw new DomainException("INVALID_BATCH_ID", "BatchId é obrigatório e não pode ser vazio.", StatusCodes.Status400BadRequest);

        var agent = CurrentAgent;
        if (!await agentAuthService.TryRegisterBatchAsync(agent.TenantId, agent.DeviceId, request.BatchId, "disk-health", ct))
            return Ok(new { accepted = true, deduplicated = true });

        var device = await db.Devices.FirstOrDefaultAsync(d => d.Id == agent.DeviceId, ct)
            ?? throw new DomainException("DEVICE_NOT_FOUND", "Dispositivo não encontrado.", StatusCodes.Status404NotFound);

        var existingDisks = await db.DiskHealthRecords
            .Where(d => d.DeviceId == device.Id)
            .ToListAsync(ct);

        var processedDisks = new List<DiskHealthRecord>();

        foreach (var dto in request.Disks)
        {
            var normalizedSerial = string.IsNullOrWhiteSpace(dto.SerialNumber) ? null : dto.SerialNumber.Trim();

            DiskHealthRecord? record = null;
            if (!string.IsNullOrEmpty(normalizedSerial))
            {
                record = existingDisks.FirstOrDefault(x =>
                    !string.IsNullOrWhiteSpace(x.SerialNumber) &&
                    string.Equals(x.SerialNumber.Trim(), normalizedSerial, StringComparison.OrdinalIgnoreCase));
            }

            record ??= existingDisks.FirstOrDefault(x => x.DiskIndex == dto.DiskIndex);

            if (record is null)
            {
                record = new DiskHealthRecord
                {
                    TenantId = agent.TenantId,
                    DeviceId = device.Id,
                    CompanyId = device.CompanyId,
                    DiskIndex = dto.DiskIndex
                };
                db.DiskHealthRecords.Add(record);
                existingDisks.Add(record);
            }

            record.CompanyId = device.CompanyId;
            record.DiskIndex = dto.DiskIndex;
            record.DevicePath = Truncate(dto.DevicePath, 200) ?? string.Empty;
            record.Model = Truncate(dto.Model, 240) ?? string.Empty;
            record.SerialNumber = Truncate(normalizedSerial, 160);
            record.FirmwareVersion = Truncate(dto.FirmwareVersion, 100);
            record.InterfaceType = Truncate(dto.InterfaceType, 64) ?? "Unknown";
            record.MediaType = Truncate(dto.MediaType, 64) ?? "Unknown";
            record.CapacityBytes = dto.CapacityBytes;

            record.HealthScore = Math.Clamp(dto.HealthScore, 0, 100);
            record.RiskLevel = dto.RiskLevel;
            record.PredictFailure = dto.PredictFailure;
            record.EstimatedRemainingLifePercent = dto.EstimatedRemainingLifePercent;
            record.EstimatedFailureSummary = Truncate(dto.EstimatedFailureSummary, 500) ?? string.Empty;

            record.ReallocatedSectorCount = dto.ReallocatedSectorCount;
            record.CurrentPendingSectorCount = dto.CurrentPendingSectorCount;
            record.OfflineUncorrectableCount = dto.OfflineUncorrectableCount;
            record.ReallocatedEventCount = dto.ReallocatedEventCount;
            record.MediaAndDataIntegrityErrors = dto.MediaAndDataIntegrityErrors;

            record.ReadErrorRateRaw = dto.ReadErrorRateRaw;
            record.ReadErrorsTotal = dto.ReadErrorsTotal;
            record.ReadErrorsUncorrected = dto.ReadErrorsUncorrected;
            record.WriteErrorsTotal = dto.WriteErrorsTotal;
            record.WriteErrorsUncorrected = dto.WriteErrorsUncorrected;
            record.CrcErrorCount = dto.CrcErrorCount;
            record.ReadLatencyMaxMs = dto.ReadLatencyMaxMs;
            record.WriteLatencyMaxMs = dto.WriteLatencyMaxMs;

            record.TemperatureC = dto.TemperatureC;
            record.PowerOnHours = dto.PowerOnHours;
            record.PowerCycleCount = dto.PowerCycleCount;
            record.WearPercentage = dto.WearPercentage;
            record.AvailableSparePercent = dto.AvailableSparePercent;
            record.AvailableSpareThresholdPercent = dto.AvailableSpareThresholdPercent;
            record.NvmeCriticalWarning = dto.NvmeCriticalWarning;
            record.UnsafeShutdowns = dto.UnsafeShutdowns;
            record.TotalBytesRead = dto.TotalBytesRead;
            record.TotalBytesWritten = dto.TotalBytesWritten;

            record.BitLockerStatus = Truncate(dto.BitLockerStatus, 64) ?? "Unknown";
            record.EncryptionMethod = Truncate(dto.EncryptionMethod, 120);
            record.SmartSupported = dto.SmartSupported;
            record.SmartAccessLimitation = Truncate(dto.SmartAccessLimitation, 500);
            record.DataSource = Truncate(dto.DataSource, 120);
            record.RawSmartAttributesJson = dto.RawSmartAttributes.Count > 0
                ? JsonSerializer.Serialize(dto.RawSmartAttributes)
                : null;
            record.CollectedAtUtc = dto.CollectedAtUtc == default ? request.CollectedAtUtc : dto.CollectedAtUtc;

            processedDisks.Add(record);
        }

        device.LastSeenAtUtc = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync(ct);

        await alertEngine.EvaluateDiskHealthAsync(device, processedDisks, ct);

        var payload = new
        {
            DeviceId = device.Id,
            Type = "disk-health",
            DisksCount = processedDisks.Count,
            ReceivedAtUtc = DateTimeOffset.UtcNow
        };
        var deviceGroup = TelemetryHub.GetDeviceGroupName(agent.TenantId, device.Id);
        await hubContext.Clients.Group(deviceGroup).SendAsync("TelemetryReceived", payload, ct);
        await hubContext.Clients.Groups(TelemetryHub.GetTargetGroups(agent.TenantId, device.CompanyId))
            .SendAsync("TelemetryReceived", payload, ct);

        return Ok(new { accepted = true, disksIngested = processedDisks.Count });
    }

    [HttpPost("processes")]
    [AgentAuth]
    public async Task<IActionResult> IngestProcesses([FromBody] ProcessSnapshotBatchRequest request, CancellationToken ct)
    {
        if (request.BatchId == Guid.Empty)
            throw new DomainException("INVALID_BATCH_ID", "BatchId é obrigatório e não pode ser vazio.", StatusCodes.Status400BadRequest);

        var agent = CurrentAgent;
        if (!await agentAuthService.TryRegisterBatchAsync(agent.TenantId, agent.DeviceId, request.BatchId, "processes", ct))
            return Ok(new { accepted = true, deduplicated = true });

        var device = await db.Devices.FirstOrDefaultAsync(d => d.Id == agent.DeviceId, ct)
            ?? throw new DomainException("DEVICE_NOT_FOUND", "Dispositivo não encontrado.", StatusCodes.Status404NotFound);

        var boundedProcesses = (request.Processes ?? []).Take(150).ToList();
        var boundedConnections = (request.Connections ?? []).Take(500).ToList();
        var collectedAt = request.CollectedAtUtc == default ? DateTimeOffset.UtcNow : request.CollectedAtUtc;

        var snapshot = await db.DeviceProcessSnapshots
            .FirstOrDefaultAsync(s => s.DeviceId == device.Id, ct);

        if (snapshot is null)
        {
            snapshot = new DeviceProcessSnapshot
            {
                TenantId = agent.TenantId,
                DeviceId = device.Id,
                CompanyId = device.CompanyId
            };
            db.DeviceProcessSnapshots.Add(snapshot);
        }

        snapshot.CompanyId = device.CompanyId;
        snapshot.TotalProcessCount = Math.Max(request.TotalProcessCount, boundedProcesses.Count);
        snapshot.TotalCpuPercent = Math.Round(Math.Max(0d, request.TotalCpuPercent), 2);
        snapshot.TotalMemoryBytes = Math.Max(0L, request.TotalMemoryBytes);
        snapshot.ProcessesJson = JsonSerializer.Serialize(boundedProcesses);
        snapshot.ConnectionsJson = JsonSerializer.Serialize(boundedConnections);
        snapshot.CollectedAtUtc = collectedAt;

        device.LastSeenAtUtc = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync(ct);

        var payload = new
        {
            DeviceId = device.Id,
            Type = "processes",
            TotalProcessCount = snapshot.TotalProcessCount,
            ProcessesCount = boundedProcesses.Count,
            ConnectionsCount = boundedConnections.Count,
            ReceivedAtUtc = DateTimeOffset.UtcNow
        };
        var deviceGroup = TelemetryHub.GetDeviceGroupName(agent.TenantId, device.Id);
        await hubContext.Clients.Group(deviceGroup).SendAsync("TelemetryReceived", payload, ct);
        await hubContext.Clients.Groups(TelemetryHub.GetTargetGroups(agent.TenantId, device.CompanyId))
            .SendAsync("TelemetryReceived", payload, ct);

        return Ok(new { accepted = true, processesIngested = boundedProcesses.Count, connectionsIngested = boundedConnections.Count });
    }

    private static string? Truncate(string? value, int maxLength)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var trimmed = value.Trim();
        return trimmed.Length > maxLength ? trimmed[..maxLength] : trimmed;
    }

    [HttpGet("configuration")]
    [AgentAuth]
    public async Task<IActionResult> GetConfiguration(CancellationToken ct)
    {
        var agent = CurrentAgent;
        var device = await db.Devices.FirstOrDefaultAsync(d => d.Id == agent.DeviceId, ct)
            ?? throw new DomainException("DEVICE_NOT_FOUND", "Dispositivo não encontrado.", StatusCodes.Status404NotFound);

        var config = await agentAuthService.BuildConfigurationAsync(device, ct);
        var company = await db.Companies.AsNoTracking().FirstOrDefaultAsync(c => c.Id == device.CompanyId, ct);

        var installation = await db.AgentInstallations.FirstOrDefaultAsync(a => a.DeviceId == device.Id, ct);
        if (installation is not null)
        {
            installation.ConfigVersion = config.ConfigVersion;
            installation.LastSuccessfulSyncUtc = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync(ct);
        }

        var jsonNode = JsonSerializer.SerializeToNode(config, new JsonSerializerOptions(JsonSerializerDefaults.Web))?.AsObject()
            ?? new System.Text.Json.Nodes.JsonObject();
        jsonNode["usbStorageBlocked"] = company?.UsbStorageBlocked ?? false;
        jsonNode["usbUnlockDurationMinutes"] = company?.UsbUnlockDurationMinutes ?? 30;
        jsonNode["hasUsbPassword"] = !string.IsNullOrEmpty(company?.UsbUnlockPasswordHash);
        jsonNode["usbPolicyUpdatedAtUtc"] = company?.UsbPolicyUpdatedAtUtc;

        return Ok(jsonNode);
    }

    [HttpPost("usb/verify-password")]
    [AgentAuth]
    public async Task<IActionResult> VerifyUsbPassword([FromBody] VerifyUsbPasswordRequest request, CancellationToken ct)
    {
        var agent = CurrentAgent;
        var device = await db.Devices.AsNoTracking().FirstOrDefaultAsync(d => d.Id == agent.DeviceId, ct)
            ?? throw new DomainException("DEVICE_NOT_FOUND", "Dispositivo não encontrado.", StatusCodes.Status404NotFound);

        var company = await db.Companies.AsNoTracking().FirstOrDefaultAsync(c => c.Id == device.CompanyId, ct)
            ?? throw new DomainException("COMPANY_NOT_FOUND", "Empresa não encontrada.", StatusCodes.Status404NotFound);

        var isValid = !string.IsNullOrEmpty(company.UsbUnlockPasswordHash)
            && !string.IsNullOrEmpty(request.Password)
            && UsbPasswordHasher.VerifyUsbPassword(request.Password, company.UsbUnlockPasswordHash);

        var action = isValid ? "USB_STORAGE_UNLOCKED" : "USB_STORAGE_UNLOCK_FAILED";
        await auditService.RecordAsync(
            action,
            nameof(Device),
            device.Id.ToString(),
            new
            {
                device.Hostname,
                device.CompanyId,
                company.UsbUnlockDurationMinutes
            },
            agent.TenantId,
            ct);

        return Ok(new
        {
            valid = isValid,
            durationMinutes = company.UsbUnlockDurationMinutes,
            message = isValid
                ? $"Pendrive liberado temporariamente por {company.UsbUnlockDurationMinutes} minutos."
                : "Senha incorreta para liberação de pendrive."
        });
    }

    [HttpPost("diagnostics")]
    [AgentAuth]
    public async Task<IActionResult> ReportDiagnostics([FromBody] AgentDiagnosticsRequest request, CancellationToken ct)
    {
        var agent = CurrentAgent;
        var installation = await db.AgentInstallations.FirstOrDefaultAsync(a => a.DeviceId == agent.DeviceId, ct);
        if (installation is null)
        {
            installation = new AgentInstallation
            {
                TenantId = agent.TenantId,
                DeviceId = agent.DeviceId
            };
            db.AgentInstallations.Add(installation);
        }

        installation.AgentVersion = request.AgentVersion;
        installation.AgentUptimeSeconds = request.AgentUptimeSeconds;
        installation.ProcessCpuPercent = request.ProcessCpuPercent;
        installation.ProcessMemoryMb = request.ProcessMemoryMb;
        installation.OfflineQueueDepth = request.PendingTelemetryItems + request.PendingEventItems + request.PendingInventorySnapshots;
        installation.OfflineDatabaseSizeKb = request.OfflineDatabaseSizeKb;
        installation.ConsecutiveSyncFailures = request.ConsecutiveSyncFailures;
        installation.LastSuccessfulSyncUtc = request.LastSuccessfulSyncUtc;
        installation.LastDiagnosticsAtUtc = request.CollectedAtUtc;
        installation.CollectorHealthJson = request.CollectorHealth is null ? null : JsonSerializer.Serialize(request.CollectorHealth);
        installation.RecentErrorsJson = request.RecentErrors.Count == 0 ? null : JsonSerializer.Serialize(request.RecentErrors);

        await db.SaveChangesAsync(ct);
        return Ok(new { accepted = true });
    }

    [HttpPost("update-status")]
    [AgentAuth]
    public async Task<IActionResult> ReportUpdateStatus([FromBody] AgentUpdateStatusRequest request, CancellationToken ct)
    {
        var agent = CurrentAgent;
        var installation = await db.AgentInstallations.FirstOrDefaultAsync(a => a.DeviceId == agent.DeviceId, ct);
        if (installation is not null)
        {
            installation.AgentVersion = request.CurrentVersion;
            installation.TargetUpdateVersion = request.TargetVersion;
            installation.UpdateStatus = request.Status;
            installation.UpdateMessage = request.Message;
            await db.SaveChangesAsync(ct);
        }

        return Ok(new { accepted = true });
    }

    // ─── Chamados e Bate-Papo de Suporte em Tempo Real (Agente Windows) ──────────────

    [HttpPost("tickets/open")]
    [AgentAuth]
    public async Task<ActionResult<SupportTicketDetailDto>> OpenSupportTicket(
        [FromBody] OpenSupportTicketRequest request,
        CancellationToken ct)
    {
        var agent = CurrentAgent;
        var device = await db.Devices
            .Include(d => d.Company)
            .FirstOrDefaultAsync(d => d.Id == agent.DeviceId, ct)
            ?? throw new DomainException("DEVICE_NOT_FOUND", "Dispositivo não encontrado.", StatusCodes.Status404NotFound);

        var now = DateTimeOffset.UtcNow;
        var targetGroups = TelemetryHub.GetTargetGroups(agent.TenantId, device.CompanyId);

        if (!request.ForceNew)
        {
            var existingTicket = await db.SupportTickets
                .Where(t => t.DeviceId == device.Id &&
                            (t.Status == SupportTicketStatus.Open ||
                             t.Status == SupportTicketStatus.InProgress ||
                             t.Status == SupportTicketStatus.WaitingUser))
                .OrderByDescending(t => t.LastMessageAtUtc)
                .FirstOrDefaultAsync(ct);

            if (existingTicket is not null)
            {
                SupportTicketMessage? appendedMessage = null;
                if (!string.IsNullOrWhiteSpace(request.InitialMessage))
                {
                    var body = Truncate(request.InitialMessage, 4000)!;
                    var senderName = Truncate(request.RequesterName, 160) ?? existingTicket.RequesterName;
                    appendedMessage = new SupportTicketMessage
                    {
                        TenantId = agent.TenantId,
                        TicketId = existingTicket.Id,
                        SenderType = TicketMessageSenderType.EndUser,
                        SenderName = senderName,
                        Body = body,
                        SentAtUtc = now
                    };
                    db.SupportTicketMessages.Add(appendedMessage);

                    existingTicket.LastMessageAtUtc = now;
                    existingTicket.LastMessagePreview = Truncate(body, 280);
                    existingTicket.UnreadForTechCount++;
                    if (existingTicket.Status == SupportTicketStatus.WaitingUser)
                        existingTicket.Status = SupportTicketStatus.Open;

                    await db.SaveChangesAsync(ct);

                    await hubContext.Clients.Groups(targetGroups)
                        .SendAsync("SupportTicketMessage", ToMessageDto(appendedMessage), ct);
                }

                var existingMessages = await db.SupportTicketMessages
                    .AsNoTracking()
                    .Where(m => m.TicketId == existingTicket.Id)
                    .OrderBy(m => m.SentAtUtc)
                    .ToListAsync(ct);

                return Ok(new SupportTicketDetailDto
                {
                    Ticket = ToSummaryDto(existingTicket, ResolveDeviceLabel(device), device.Company?.Name),
                    Messages = existingMessages.Select(ToMessageDto).ToList()
                });
            }
        }

        var existingNumbers = await db.SupportTickets
            .AsNoTracking()
            .Where(t => t.TenantId == agent.TenantId)
            .Select(t => t.TicketNumber)
            .ToListAsync(ct);

        var maxSequence = 0;
        foreach (var number in existingNumbers)
        {
            if (number.StartsWith("CH-", StringComparison.OrdinalIgnoreCase) &&
                int.TryParse(number[3..], out var parsed) &&
                parsed > maxSequence)
            {
                maxSequence = parsed;
            }
        }

        var ticketNumber = $"CH-{maxSequence + 1:D4}";
        var requesterName = Truncate(request.RequesterName, 160)
                            ?? Truncate(device.LoggedInUser, 160)
                            ?? "Usuário da Estação";
        var subject = Truncate(request.Subject, 240) ?? "Solicitação de Suporte";

        var ticket = new SupportTicket
        {
            TenantId = agent.TenantId,
            TicketNumber = ticketNumber,
            DeviceId = device.Id,
            CompanyId = device.CompanyId,
            RequesterName = requesterName,
            Subject = subject,
            Status = SupportTicketStatus.Open,
            Priority = Enum.IsDefined(request.Priority) ? request.Priority : SupportTicketPriority.Normal,
            UnreadForTechCount = 1,
            UnreadForUserCount = 0,
            OpenedAtUtc = now,
            LastMessageAtUtc = now
        };

        var systemMessage = new SupportTicketMessage
        {
            TenantId = agent.TenantId,
            Ticket = ticket,
            SenderType = TicketMessageSenderType.System,
            SenderName = "InfraWatch Suporte",
            Body = "Chamado aberto pelo usuário via área de trabalho. Um técnico foi notificado no painel InfraWatch.",
            SentAtUtc = now
        };
        ticket.Messages.Add(systemMessage);
        ticket.LastMessagePreview = Truncate(systemMessage.Body, 280);

        var createdMessages = new List<SupportTicketMessage> { systemMessage };

        if (!string.IsNullOrWhiteSpace(request.InitialMessage))
        {
            var initialBody = Truncate(request.InitialMessage, 4000)!;
            var userMessage = new SupportTicketMessage
            {
                TenantId = agent.TenantId,
                Ticket = ticket,
                SenderType = TicketMessageSenderType.EndUser,
                SenderName = requesterName,
                Body = initialBody,
                SentAtUtc = now.AddMilliseconds(1)
            };
            ticket.Messages.Add(userMessage);
            ticket.LastMessageAtUtc = userMessage.SentAtUtc;
            ticket.LastMessagePreview = Truncate(initialBody, 280);
            createdMessages.Add(userMessage);
        }

        db.SupportTickets.Add(ticket);
        db.AuditLogs.Add(new AuditLog
        {
            TenantId = agent.TenantId,
            ActorName = requesterName,
            Action = "SUPPORT_TICKET_OPENED",
            EntityType = nameof(SupportTicket),
            EntityId = ticket.Id.ToString(),
            IpAddress = HttpContext.Connection.RemoteIpAddress?.ToString(),
            CorrelationId = HttpContext.TraceIdentifier,
            DetailsJson = JsonSerializer.Serialize(new
            {
                ticket.TicketNumber,
                ticket.DeviceId,
                device.Hostname,
                ticket.RequesterName,
                ticket.Subject,
                ticket.Priority
            }),
            OccurredAtUtc = now
        });

        await db.SaveChangesAsync(ct);

        var summaryDto = ToSummaryDto(ticket, ResolveDeviceLabel(device), device.Company?.Name);
        await hubContext.Clients.Groups(targetGroups).SendAsync("SupportTicketOpened", summaryDto, ct);

        return Ok(new SupportTicketDetailDto
        {
            Ticket = summaryDto,
            Messages = createdMessages.OrderBy(m => m.SentAtUtc).Select(ToMessageDto).ToList()
        });
    }

    [HttpGet("tickets/active")]
    [AgentAuth]
    public async Task<ActionResult<SupportTicketDetailDto>> GetActiveSupportTicket(CancellationToken ct)
    {
        var agent = CurrentAgent;
        var ticket = await db.SupportTickets
            .AsNoTracking()
            .Include(t => t.Device)
            .Include(t => t.Company)
            .Where(t => t.DeviceId == agent.DeviceId &&
                        (t.Status == SupportTicketStatus.Open ||
                         t.Status == SupportTicketStatus.InProgress ||
                         t.Status == SupportTicketStatus.WaitingUser))
            .OrderByDescending(t => t.LastMessageAtUtc)
            .FirstOrDefaultAsync(ct);

        if (ticket is null)
            return NoContent();

        var messages = await db.SupportTicketMessages
            .AsNoTracking()
            .Where(m => m.TicketId == ticket.Id)
            .OrderBy(m => m.SentAtUtc)
            .ToListAsync(ct);

        return Ok(new SupportTicketDetailDto
        {
            Ticket = ToSummaryDto(ticket, ResolveDeviceLabel(ticket.Device), ticket.Company?.Name),
            Messages = messages.Select(ToMessageDto).ToList()
        });
    }

    [HttpGet("tickets/{ticketId:guid}/messages")]
    [AgentAuth]
    public async Task<ActionResult<SupportTicketDetailDto>> GetSupportTicketMessages(
        Guid ticketId,
        [FromQuery] DateTimeOffset? afterUtc,
        CancellationToken ct)
    {
        var agent = CurrentAgent;
        var ticket = await db.SupportTickets
            .Include(t => t.Device)
            .Include(t => t.Company)
            .FirstOrDefaultAsync(t => t.Id == ticketId && t.DeviceId == agent.DeviceId, ct)
            ?? throw new DomainException("TICKET_NOT_FOUND", "Chamado de suporte não encontrado para este equipamento.", StatusCodes.Status404NotFound);

        if (ticket.UnreadForUserCount > 0)
        {
            ticket.UnreadForUserCount = 0;
            await db.SaveChangesAsync(ct);
        }

        var query = db.SupportTicketMessages
            .AsNoTracking()
            .Where(m => m.TicketId == ticket.Id);

        if (afterUtc.HasValue)
            query = query.Where(m => m.SentAtUtc > afterUtc.Value);

        var messages = await query
            .OrderBy(m => m.SentAtUtc)
            .ToListAsync(ct);

        return Ok(new SupportTicketDetailDto
        {
            Ticket = ToSummaryDto(ticket, ResolveDeviceLabel(ticket.Device), ticket.Company?.Name),
            Messages = messages.Select(ToMessageDto).ToList()
        });
    }

    [HttpPost("tickets/{ticketId:guid}/messages")]
    [AgentAuth]
    public async Task<ActionResult<SupportTicketMessageDto>> SendAgentSupportTicketMessage(
        Guid ticketId,
        [FromBody] SendTicketMessageRequest request,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.Body))
            throw new DomainException("INVALID_MESSAGE", "A mensagem não pode estar vazia.", StatusCodes.Status400BadRequest);

        var agent = CurrentAgent;
        var ticket = await db.SupportTickets
            .FirstOrDefaultAsync(t => t.Id == ticketId && t.DeviceId == agent.DeviceId, ct)
            ?? throw new DomainException("TICKET_NOT_FOUND", "Chamado de suporte não encontrado para este equipamento.", StatusCodes.Status404NotFound);

        if (ticket.Status == SupportTicketStatus.Closed)
            throw new DomainException("TICKET_CLOSED", "Este chamado já foi encerrado. Abra um novo chamado para continuar.", StatusCodes.Status400BadRequest);

        var now = DateTimeOffset.UtcNow;
        var body = Truncate(request.Body, 4000)!;
        var senderName = Truncate(request.SenderName, 160) ?? ticket.RequesterName;

        var message = new SupportTicketMessage
        {
            TenantId = agent.TenantId,
            TicketId = ticket.Id,
            SenderType = TicketMessageSenderType.EndUser,
            SenderName = senderName,
            Body = body,
            SentAtUtc = now
        };

        db.SupportTicketMessages.Add(message);

        ticket.LastMessageAtUtc = now;
        ticket.LastMessagePreview = Truncate(body, 280);
        ticket.UnreadForTechCount++;
        if (ticket.Status == SupportTicketStatus.WaitingUser || ticket.Status == SupportTicketStatus.Resolved)
        {
            ticket.Status = SupportTicketStatus.Open;
            ticket.ClosedAtUtc = null;
        }

        await db.SaveChangesAsync(ct);

        var messageDto = ToMessageDto(message);
        await hubContext.Clients.Groups(TelemetryHub.GetTargetGroups(agent.TenantId, ticket.CompanyId))
            .SendAsync("SupportTicketMessage", messageDto, ct);

        return Ok(messageDto);
    }

    private static string ResolveDeviceLabel(Device? device) =>
        !string.IsNullOrWhiteSpace(device?.DisplayName)
            ? device.DisplayName
            : (device?.Hostname ?? string.Empty);

    private static SupportTicketSummaryDto ToSummaryDto(SupportTicket ticket, string deviceHostname, string? companyName) => new()
    {
        Id = ticket.Id,
        TicketNumber = ticket.TicketNumber,
        DeviceId = ticket.DeviceId,
        DeviceHostname = deviceHostname,
        CompanyId = ticket.CompanyId,
        CompanyName = companyName,
        RequesterName = ticket.RequesterName,
        Subject = ticket.Subject,
        Status = ticket.Status,
        Priority = ticket.Priority,
        AssignedToUserName = ticket.AssignedToUserName,
        UnreadForTechCount = ticket.UnreadForTechCount,
        UnreadForUserCount = ticket.UnreadForUserCount,
        OpenedAtUtc = ticket.OpenedAtUtc,
        LastMessageAtUtc = ticket.LastMessageAtUtc,
        ClosedAtUtc = ticket.ClosedAtUtc,
        LastMessagePreview = ticket.LastMessagePreview
    };

    private static SupportTicketMessageDto ToMessageDto(SupportTicketMessage message) => new()
    {
        Id = message.Id,
        TicketId = message.TicketId,
        SenderType = message.SenderType,
        SenderName = message.SenderName,
        Body = message.Body,
        SentAtUtc = message.SentAtUtc
    };

    [HttpGet("commands/pending")]
    [AgentAuth]
    public async Task<ActionResult<List<RemoteCommandDispatchDto>>> GetPendingCommands(CancellationToken ct)
    {
        var agent = CurrentAgent;
        var now = DateTimeOffset.UtcNow;

        var pending = await db.RemoteCommands
            .Where(c => c.DeviceId == agent.DeviceId && c.Status == RemoteCommandStatus.Pending)
            .OrderBy(c => c.CreatedAtUtc)
            .Take(5)
            .ToListAsync(ct);

        if (pending.Count == 0)
            return Ok(new List<RemoteCommandDispatchDto>());

        foreach (var cmd in pending)
        {
            cmd.Status = RemoteCommandStatus.Running;
            cmd.DispatchedAtUtc = now;
        }

        await db.SaveChangesAsync(ct);

        var result = pending.Select(c => new RemoteCommandDispatchDto(
            c.Id,
            c.DeviceId,
            c.CommandType,
            c.Payload,
            c.TimeoutSeconds,
            c.CreatedAtUtc
        )).ToList();

        return Ok(result);
    }

    [HttpPost("commands/{commandId:guid}/result")]
    [AgentAuth]
    public async Task<IActionResult> SubmitCommandResult(
        Guid commandId,
        [FromBody] RemoteCommandResultDto request,
        CancellationToken ct)
    {
        var agent = CurrentAgent;
        var cmd = await db.RemoteCommands
            .FirstOrDefaultAsync(c => c.Id == commandId && c.DeviceId == agent.DeviceId, ct)
            ?? throw new DomainException("COMMAND_NOT_FOUND", "Comando remoto não encontrado.", StatusCodes.Status404NotFound);

        var now = DateTimeOffset.UtcNow;
        cmd.Status = request.Status;
        cmd.ExitCode = request.ExitCode;
        cmd.StdOut = request.StdOut;
        cmd.StdErr = request.StdErr;
        cmd.CompletedAtUtc = request.CompletedAtUtc == default ? now : request.CompletedAtUtc;

        if (cmd.CommandType == RemoteCommandType.NetworkDiscovery &&
            request.Status == RemoteCommandStatus.Succeeded &&
            !string.IsNullOrWhiteSpace(request.StdOut))
        {
            var device = await db.Devices.AsNoTracking().FirstOrDefaultAsync(d => d.Id == agent.DeviceId, ct);
            if (device is not null)
            {
                try
                {
                    var assets = JsonSerializer.Deserialize<List<DiscoveredNetworkAssetDto>>(
                        request.StdOut,
                        new JsonSerializerOptions { PropertyNameCaseInsensitive = true });

                    if (assets is not null)
                    {
                        var existing = await db.DiscoveredNetworkAssets
                            .Where(a => a.DeviceId == device.Id && a.CompanyId == device.CompanyId)
                            .ToListAsync(ct);
                        db.DiscoveredNetworkAssets.RemoveRange(existing);

                        foreach (var a in assets)
                        {
                            if (string.IsNullOrWhiteSpace(a.IpAddress)) continue;
                            db.DiscoveredNetworkAssets.Add(new DiscoveredNetworkAsset
                            {
                                TenantId = agent.TenantId,
                                DeviceId = device.Id,
                                CompanyId = device.CompanyId,
                                IpAddress = Truncate(a.IpAddress, 64) ?? string.Empty,
                                Hostname = Truncate(a.Hostname, 200),
                                MacAddress = Truncate(a.MacAddress, 64),
                                AssetType = Truncate(a.AssetType, 80) ?? "Estação",
                                OpenPorts = Truncate(a.OpenPorts, 500) ?? string.Empty,
                                IsOnline = a.IsOnline,
                                LatencyMs = a.LatencyMs,
                                DiscoveredAtUtc = cmd.CompletedAtUtc.Value
                            });
                        }
                    }
                }
                catch (JsonException)
                {
                    // Se o StdOut não for um JSON válido de ativos descobertos, mantém apenas o resultado bruto no comando.
                }
            }
        }

        await db.SaveChangesAsync(ct);
        return Ok(new { accepted = true, commandId = cmd.Id, status = cmd.Status });
    }

    [HttpGet("updates/{id:guid}/download")]
    [AgentAuth]
    public async Task<IActionResult> DownloadAgentUpdate(Guid id, CancellationToken ct)
    {
        var agent = CurrentAgent;
        var release = await db.AgentUpdateReleases
            .AsNoTracking()
            .FirstOrDefaultAsync(r => r.Id == id && r.TenantId == agent.TenantId, ct);

        if (release is null)
            return NotFound(new { code = "RELEASE_NOT_FOUND", message = "Versão de atualização não encontrada." });

        var baseDir = Path.GetFullPath(Path.Combine(env.ContentRootPath, "App_Data", "agent-updates"));
        var safeFileName = Path.GetFileName(release.StorageFileName);
        var fullPath = Path.GetFullPath(Path.Combine(baseDir, safeFileName));
        if (!fullPath.StartsWith(baseDir + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            return BadRequest(new { code = "INVALID_FILE_PATH", message = "Caminho de arquivo inválido." });

        if (!System.IO.File.Exists(fullPath))
            return NotFound(new { code = "FILE_NOT_FOUND", message = "Arquivo MSI não encontrado no armazenamento." });

        Response.Headers["X-InfraWatch-Sha256"] = release.Sha256;
        var stream = new FileStream(fullPath, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, useAsync: true);
        return File(stream, "application/octet-stream", Path.GetFileName(release.FileName));
    }

    [HttpPost("local-users")]
    [AgentAuth]
    public async Task<IActionResult> ReportLocalUsers([FromBody] ReportLocalUsersRequest request, CancellationToken ct)
    {
        var agent = CurrentAgent;
        var device = await db.Devices.FirstOrDefaultAsync(d => d.Id == agent.DeviceId, ct)
            ?? throw new DomainException("DEVICE_NOT_FOUND", "Dispositivo não encontrado.", StatusCodes.Status404NotFound);

        var now = DateTimeOffset.UtcNow;
        var incoming = (request.Users ?? [])
            .Where(u => !string.IsNullOrWhiteSpace(u.Username))
            .GroupBy(u => u.Username.Trim(), StringComparer.OrdinalIgnoreCase)
            .Select(g => g.First())
            .ToList();

        var existingAll = await db.DeviceLocalUsers
            .Where(u => u.DeviceId == agent.DeviceId)
            .ToListAsync(ct);

        var hadPreviousSnapshot = existingAll.Count > 0;
        var activeByUsername = existingAll
            .Where(u => !u.IsRemoved)
            .ToDictionary(u => u.Username, StringComparer.OrdinalIgnoreCase);

        var allByUsername = existingAll
            .ToDictionary(u => u.Username, StringComparer.OrdinalIgnoreCase);

        var incomingUsernames = incoming
            .Select(u => u.Username.Trim())
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        var addedCount = 0;
        var removedCount = 0;

        foreach (var item in incoming)
        {
            var username = Truncate(item.Username.Trim(), 128) ?? item.Username.Trim();
            var isNewActive = !activeByUsername.ContainsKey(username);

            if (allByUsername.TryGetValue(username, out var existing))
            {
                existing.FullName = Truncate(item.FullName, 256);
                existing.Sid = Truncate(item.Sid, 128);
                existing.IsEnabled = item.IsEnabled;
                existing.IsAdmin = item.IsAdmin;
                existing.PasswordRequired = item.PasswordRequired;
                existing.Description = Truncate(item.Description, 512);
                existing.LastSeenAtUtc = now;
                existing.IsRemoved = false;
                existing.RemovedAtUtc = null;
            }
            else
            {
                var entity = new DeviceLocalUser
                {
                    TenantId = agent.TenantId,
                    DeviceId = agent.DeviceId,
                    Username = username,
                    FullName = Truncate(item.FullName, 256),
                    Sid = Truncate(item.Sid, 128),
                    IsEnabled = item.IsEnabled,
                    IsAdmin = item.IsAdmin,
                    PasswordRequired = item.PasswordRequired,
                    Description = Truncate(item.Description, 512),
                    LastSeenAtUtc = now,
                    IsRemoved = false,
                    RemovedAtUtc = null
                };
                db.DeviceLocalUsers.Add(entity);
                allByUsername[username] = entity;
            }

            if (hadPreviousSnapshot && isNewActive)
            {
                addedCount++;
                var perfil = item.IsAdmin ? "Administrador" : "Usuário padrão";
                db.AlertInstances.Add(new AlertInstance
                {
                    TenantId = agent.TenantId,
                    DeviceId = device.Id,
                    DeduplicationKey = $"local-user-added:{device.Id}:{username.ToLowerInvariant()}",
                    Category = "Security",
                    Severity = item.IsAdmin ? AlertSeverity.Critical : AlertSeverity.Warning,
                    Status = AlertStatus.Open,
                    Title = $"Novo usuário local criado: {username}",
                    Message = $"O usuário local '{username}' ({perfil}) foi adicionado em {device.Hostname}.",
                    OpenedAtUtc = now,
                    LastTriggeredAtUtc = now
                });

                await auditService.RecordAsync(
                    "LOCAL_USER_ADDED",
                    nameof(DeviceLocalUser),
                    device.Id.ToString(),
                    new { deviceId = device.Id, device.Hostname, username, item.IsAdmin, item.IsEnabled, item.Sid },
                    tenantIdOverride: agent.TenantId,
                    ct: ct);
            }
        }

        if (hadPreviousSnapshot)
        {
            foreach (var removed in activeByUsername.Values.Where(u => !incomingUsernames.Contains(u.Username)))
            {
                removed.IsRemoved = true;
                removed.RemovedAtUtc = now;
                removedCount++;

                db.AlertInstances.Add(new AlertInstance
                {
                    TenantId = agent.TenantId,
                    DeviceId = device.Id,
                    DeduplicationKey = $"local-user-removed:{device.Id}:{removed.Username.ToLowerInvariant()}",
                    Category = "Security",
                    Severity = AlertSeverity.Warning,
                    Status = AlertStatus.Open,
                    Title = $"Usuário local excluído: {removed.Username}",
                    Message = $"O usuário local '{removed.Username}' foi excluído de {device.Hostname}.",
                    OpenedAtUtc = now,
                    LastTriggeredAtUtc = now
                });

                await auditService.RecordAsync(
                    "LOCAL_USER_REMOVED",
                    nameof(DeviceLocalUser),
                    device.Id.ToString(),
                    new { deviceId = device.Id, device.Hostname, username = removed.Username, removed.IsAdmin, removed.Sid },
                    tenantIdOverride: agent.TenantId,
                    ct: ct);
            }
        }

        await db.SaveChangesAsync(ct);
        return Ok(new { accepted = true, received = incoming.Count, added = addedCount, removed = removedCount, baseline = !hadPreviousSnapshot });
    }
}

public sealed record VerifyUsbPasswordRequest(string Password);

public sealed record ReportLocalUsersRequest(IReadOnlyList<LocalUserIngressItem> Users);

public sealed record LocalUserIngressItem(
    string Username,
    string? FullName,
    string? Sid,
    bool IsEnabled,
    bool IsAdmin,
    bool PasswordRequired,
    string? Description);
