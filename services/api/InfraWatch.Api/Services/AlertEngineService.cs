using System.Text.Json;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Hubs;
using InfraWatch.Api.Security;
using InfraWatch.Contracts.Enums;
using InfraWatch.Contracts.Storage;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Services;

public sealed class AlertEngineService(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    NotificationService notificationService,
    IHubContext<TelemetryHub> hubContext)
{
    public async Task EvaluateSensorReadingsAsync(
        Device device,
        IReadOnlyList<(Sensor Sensor, double? Value)> readings,
        CancellationToken ct = default)
    {
        if (readings.Count == 0) return;

        var rules = await db.AlertRules
            .Where(r => r.IsEnabled &&
                        (r.RuleType == "ThresholdUpper" || r.RuleType == "ThresholdLower" || r.RuleType == "SmartCritical") &&
                        (r.DeviceId == null || r.DeviceId == device.Id) &&
                        (r.CompanyId == null || r.CompanyId == device.CompanyId))
            .ToListAsync(ct);

        foreach (var (sensor, value) in readings)
        {
            if (!value.HasValue) continue;

            // 1. Limites configurados diretamente no sensor
            if (sensor.CriticalThreshold.HasValue && value.Value >= sensor.CriticalThreshold.Value)
            {
                await OpenOrUpdateAlertAsync(device, sensor.Id, null, $"sensor:{sensor.Id}:critical",
                    $"Limite crítico excedido em {sensor.Name}",
                    $"{device.Hostname}: {sensor.Name} atingiu {value.Value:0.##} {sensor.Unit} (limite crítico: {sensor.CriticalThreshold.Value:0.##}).",
                    sensor.Category.ToString(), AlertSeverity.Critical, value.Value, sensor.CriticalThreshold.Value, 15, ct);
            }
            else if (sensor.WarningThreshold.HasValue && value.Value >= sensor.WarningThreshold.Value)
            {
                await OpenOrUpdateAlertAsync(device, sensor.Id, null, $"sensor:{sensor.Id}:warning",
                    $"Limite de atenção excedido em {sensor.Name}",
                    $"{device.Hostname}: {sensor.Name} atingiu {value.Value:0.##} {sensor.Unit} (limite: {sensor.WarningThreshold.Value:0.##}).",
                    sensor.Category.ToString(), AlertSeverity.Warning, value.Value, sensor.WarningThreshold.Value, 15, ct);
            }

            // 2. Regras declarativas
            foreach (var rule in rules)
            {
                if (rule.SensorCategory.HasValue && rule.SensorCategory.Value != sensor.Category) continue;
                if (rule.SensorType.HasValue && rule.SensorType.Value != sensor.SensorType) continue;
                if (!string.IsNullOrWhiteSpace(rule.SensorKeyPattern) &&
                    !sensor.SensorKey.Contains(rule.SensorKeyPattern, StringComparison.OrdinalIgnoreCase)) continue;
                if (!rule.ThresholdValue.HasValue) continue;

                var dedupKey = $"rule:{rule.Id}:sensor:{sensor.Id}";
                var triggered = rule.RuleType switch
                {
                    "ThresholdUpper" or "SmartCritical" => value.Value >= rule.ThresholdValue.Value,
                    "ThresholdLower" => value.Value <= rule.ThresholdValue.Value,
                    _ => false
                };

                if (triggered)
                {
                    await OpenOrUpdateAlertAsync(device, sensor.Id, rule.Id, dedupKey,
                        $"{rule.Name} — {device.Hostname}",
                        $"{device.Hostname}: {sensor.Name} registrou {value.Value:0.##} {sensor.Unit} (limite: {rule.ThresholdValue.Value:0.##}).",
                        sensor.Category.ToString(), rule.Severity, value.Value, rule.ThresholdValue.Value, rule.CooldownMinutes, ct);
                }
                else
                {
                    var hysteresis = rule.HysteresisValue ?? 0;
                    var recovered = rule.RuleType switch
                    {
                        "ThresholdUpper" or "SmartCritical" => value.Value <= (rule.ThresholdValue.Value - hysteresis),
                        "ThresholdLower" => value.Value >= (rule.ThresholdValue.Value + hysteresis),
                        _ => false
                    };

                    if (recovered)
                    {
                        await AutoResolveAlertAsync(device.Id, dedupKey,
                            $"Sensor {sensor.Name} retornou ao patamar normal ({value.Value:0.##} {sensor.Unit}).", ct);
                    }
                }
            }
        }
    }

    public async Task TriggerHardwareChangeAlertAsync(Device device, InventoryChange change, CancellationToken ct = default)
    {
        await OpenOrUpdateAlertAsync(
            device,
            null,
            null,
            $"hwchange:{change.Id}",
            $"Alteração de hardware detectada — {device.Hostname}",
            change.Summary,
            "Inventory",
            AlertSeverity.Warning,
            null,
            null,
            5,
            ct);
    }

    public async Task TriggerDeviceOfflineAlertAsync(Device device, TimeSpan offlineDuration, CancellationToken ct = default)
    {
        await OpenOrUpdateAlertAsync(
            device,
            null,
            null,
            $"offline:{device.Id}",
            $"Equipamento offline — {device.Hostname}",
            $"O equipamento {device.Hostname} está sem comunicação há {(int)offlineDuration.TotalMinutes} minutos.",
            "Availability",
            AlertSeverity.Critical,
            offlineDuration.TotalMinutes,
            null,
            30,
            ct);
    }

    public async Task ResolveDeviceOfflineAlertAsync(Device device, CancellationToken ct = default)
    {
        await AutoResolveAlertAsync(device.Id, $"offline:{device.Id}",
            $"Equipamento {device.Hostname} restabeleceu comunicação com o servidor.", ct);
    }

    public async Task EvaluateSecurityAndBackupAsync(
        Device device,
        SecurityPostureRecord? posture,
        IReadOnlyList<BackupJobRecord> backups,
        CancellationToken ct = default)
    {
        if (posture is not null)
        {
            if (posture.AntivirusEnabled == false)
            {
                await OpenOrUpdateAlertAsync(device, null, null, $"sec:av:{device.Id}",
                    $"Antivírus desativado — {device.Hostname}",
                    $"O antivírus ({posture.AntivirusProduct ?? "não identificado"}) foi reportado como desativado em {device.Hostname}.",
                    "Security", AlertSeverity.Critical, null, null, 60, ct);
            }
            else if (posture.AntivirusEnabled == true)
            {
                await AutoResolveAlertAsync(device.Id, $"sec:av:{device.Id}", "Antivírus ativo novamente.", ct);
            }
        }

        foreach (var job in backups)
        {
            var isFailed = job.Status.Contains("fail", StringComparison.OrdinalIgnoreCase) ||
                           job.Status.Contains("error", StringComparison.OrdinalIgnoreCase);
            var key = $"backup:{device.Id}:{job.Provider}:{job.JobName}";
            if (isFailed)
            {
                await OpenOrUpdateAlertAsync(device, null, null, key,
                    $"Falha de backup ({job.JobName}) — {device.Hostname}",
                    $"Job {job.JobName} ({job.Provider}) reportou status '{job.Status}'. {job.Message}",
                    "Backup", AlertSeverity.Critical, null, null, 60, ct);
            }
            else if (job.Status.Contains("success", StringComparison.OrdinalIgnoreCase) ||
                     job.Status.Contains("ok", StringComparison.OrdinalIgnoreCase))
            {
                await AutoResolveAlertAsync(device.Id, key, $"Backup {job.JobName} concluído com sucesso.", ct);
            }
        }
    }

    public async Task EvaluateDiskHealthAsync(
        Device device,
        IReadOnlyList<DiskHealthRecord> disks,
        CancellationToken ct = default)
    {
        if (disks.Count == 0) return;

        var now = DateTimeOffset.UtcNow;
        var existingFindings = await db.DiagnosticFindings
            .Where(f => f.DeviceId == device.Id && f.Category == "Storage" && f.RuleCode.StartsWith("DISK_HEALTH_RISK_") && f.IsActive)
            .ToListAsync(ct);

        var findingsChanged = false;

        foreach (var disk in disks)
        {
            var hasCriticalCounters =
                disk.PredictFailure ||
                (disk.CurrentPendingSectorCount ?? 0) > 0 ||
                (disk.OfflineUncorrectableCount ?? 0) > 0 ||
                (disk.MediaAndDataIntegrityErrors ?? 0) > 0 ||
                (disk.ReadErrorsUncorrected ?? 0) > 0 ||
                (disk.WriteErrorsUncorrected ?? 0) > 0;

            var isCritical = hasCriticalCounters || disk.RiskLevel == DiskHealthRiskLevel.Critical;
            var isWarning = !isCritical && disk.RiskLevel == DiskHealthRiskLevel.Warning;

            var criticalKey = $"diskhealth:{device.Id}:{disk.DiskIndex}:critical";
            var warningKey = $"diskhealth:{device.Id}:{disk.DiskIndex}:warning";
            var ruleCode = $"DISK_HEALTH_RISK_{disk.DiskIndex}";
            var diskLabel = string.IsNullOrWhiteSpace(disk.Model) ? $"Disco #{disk.DiskIndex}" : $"{disk.Model} (Disco #{disk.DiskIndex})";

            if (isCritical || isWarning)
            {
                var severity = isCritical ? AlertSeverity.Critical : AlertSeverity.Warning;
                var dedupKey = isCritical ? criticalKey : warningKey;
                var oppositeKey = isCritical ? warningKey : criticalKey;

                var evidences = new List<string>
                {
                    $"Disco: {diskLabel} ({disk.MediaType} / {disk.InterfaceType})",
                    $"Score de saúde: {disk.HealthScore}/100 (Risco: {disk.RiskLevel})"
                };

                if (disk.PredictFailure)
                    evidences.Add("SMART PredictFailure = ATIVO (falha iminente prevista pelo firmware).");
                if ((disk.CurrentPendingSectorCount ?? 0) > 0)
                    evidences.Add($"Setores pendentes (Bad Blocks): {disk.CurrentPendingSectorCount}");
                if ((disk.OfflineUncorrectableCount ?? 0) > 0)
                    evidences.Add($"Setores incorrigíveis offline: {disk.OfflineUncorrectableCount}");
                if ((disk.ReallocatedSectorCount ?? 0) > 0)
                    evidences.Add($"Setores realocados: {disk.ReallocatedSectorCount}");
                if ((disk.MediaAndDataIntegrityErrors ?? 0) > 0)
                    evidences.Add($"Erros de mídia/integridade NVMe: {disk.MediaAndDataIntegrityErrors}");
                if ((disk.ReadErrorsUncorrected ?? 0) > 0)
                    evidences.Add($"Erros de leitura não corrigidos: {disk.ReadErrorsUncorrected}");
                if ((disk.WriteErrorsUncorrected ?? 0) > 0)
                    evidences.Add($"Erros de gravação não corrigidos: {disk.WriteErrorsUncorrected}");
                if (disk.WearPercentage.HasValue && disk.WearPercentage.Value >= 80)
                    evidences.Add($"Desgaste de mídia (Wear): {disk.WearPercentage.Value:0.#}%");
                if (disk.TemperatureC.HasValue && disk.TemperatureC.Value >= 55)
                    evidences.Add($"Temperatura elevada: {disk.TemperatureC.Value:0.#} °C");

                var title = isCritical
                    ? $"Risco crítico de falha de disco ({diskLabel}) — {device.Hostname}"
                    : $"Atenção na saúde do disco ({diskLabel}) — {device.Hostname}";

                var summaryText = !string.IsNullOrWhiteSpace(disk.EstimatedFailureSummary)
                    ? disk.EstimatedFailureSummary
                    : string.Join(" | ", evidences.Skip(1));

                var message = $"{device.Hostname}: {diskLabel} — {summaryText}";

                await OpenOrUpdateAlertAsync(
                    device,
                    null,
                    null,
                    dedupKey,
                    title,
                    message,
                    "Storage",
                    severity,
                    disk.HealthScore,
                    isCritical ? 50 : 75,
                    15,
                    ct);

                await AutoResolveAlertAsync(
                    device.Id,
                    oppositeKey,
                    $"Severidade do disco #{disk.DiskIndex} alterada para {severity}.",
                    ct);

                var recommendations = isCritical
                    ? new[]
                    {
                        "Realizar backup imediato de todos os dados críticos armazenados nesta unidade.",
                        "Agendar substituição urgente do disco físico antes de falha irreversível.",
                        "Verificar logs de eventos do sistema (Disk / Ntfs / WHEA) e integridade do cabo/porta."
                    }
                    : new[]
                    {
                        "Validar rotina de backup do equipamento e acompanhar evolução dos contadores SMART.",
                        "Planejar substituição preventiva da unidade caso o desgaste ou erros avancem."
                    };

                var hypothesis = isCritical
                    ? $"Hipótese de degradação severa ou falha física iminente na unidade {diskLabel} com risco de perda de dados."
                    : $"Hipótese de degradação progressiva ou desgaste elevado na unidade {diskLabel}.";

                var existingFinding = existingFindings.FirstOrDefault(f => f.RuleCode == ruleCode);
                if (existingFinding is not null)
                {
                    existingFinding.Severity = severity;
                    existingFinding.Title = title.Length > 200 ? title[..200] : title;
                    existingFinding.Hypothesis = hypothesis.Length > 1500 ? hypothesis[..1500] : hypothesis;
                    existingFinding.EvidencesJson = JsonSerializer.Serialize(evidences);
                    existingFinding.ConfidenceScore = isCritical ? 0.94 : 0.82;
                    existingFinding.RecommendationsJson = JsonSerializer.Serialize(recommendations);
                    existingFinding.DetectedAtUtc = now;
                    findingsChanged = true;
                }
                else
                {
                    db.DiagnosticFindings.Add(new DiagnosticFinding
                    {
                        TenantId = device.TenantId,
                        DeviceId = device.Id,
                        Category = "Storage",
                        RuleCode = ruleCode,
                        Severity = severity,
                        Title = title.Length > 200 ? title[..200] : title,
                        Hypothesis = hypothesis.Length > 1500 ? hypothesis[..1500] : hypothesis,
                        EvidencesJson = JsonSerializer.Serialize(evidences),
                        ConfidenceScore = isCritical ? 0.94 : 0.82,
                        RecommendationsJson = JsonSerializer.Serialize(recommendations),
                        Limitations = "Hipótese baseada em atributos SMART/NVMe e contadores de erro coletados pelo agente.",
                        Source = "DiskHealthMonitor",
                        IsActive = true,
                        DetectedAtUtc = now
                    });
                    findingsChanged = true;
                }
            }
            else
            {
                await AutoResolveAlertAsync(device.Id, criticalKey, $"Disco #{disk.DiskIndex} retornou a estado saudável (score {disk.HealthScore}).", ct);
                await AutoResolveAlertAsync(device.Id, warningKey, $"Disco #{disk.DiskIndex} retornou a estado saudável (score {disk.HealthScore}).", ct);

                foreach (var oldFinding in existingFindings.Where(f => f.RuleCode == ruleCode))
                {
                    oldFinding.IsActive = false;
                    findingsChanged = true;
                }
            }
        }

        if (findingsChanged)
            await db.SaveChangesAsync(ct);
    }

    public async Task<AlertInstance> TransitionAlertAsync(
        Guid alertId,
        AlertStatus newStatus,
        string? note,
        DateTimeOffset? silencedUntilUtc = null,
        CancellationToken ct = default)
    {
        var alert = await db.AlertInstances
            .Include(a => a.Device)
            .FirstOrDefaultAsync(a => a.Id == alertId, ct)
            ?? throw new DomainException("ALERT_NOT_FOUND", "Alerta não encontrado.", StatusCodes.Status404NotFound);

        if (alert.Device is not null && !tenantContext.IsCompanyAllowed(alert.Device.CompanyId))
            throw new DomainException("ALERT_NOT_FOUND", "Alerta não encontrado.", StatusCodes.Status404NotFound);

        var previous = alert.Status;
        var now = DateTimeOffset.UtcNow;

        alert.Status = newStatus;
        if (newStatus == AlertStatus.Acknowledged)
        {
            alert.AcknowledgedAtUtc = now;
            alert.AcknowledgedByUserId = tenantContext.UserId;
        }
        else if (newStatus == AlertStatus.Resolved)
        {
            alert.ResolvedAtUtc = now;
            alert.ResolvedByUserId = tenantContext.UserId;
            alert.ResolutionNotes = note;
        }
        else if (newStatus == AlertStatus.Silenced)
        {
            alert.SilencedUntilUtc = silencedUntilUtc ?? now.AddHours(1);
        }

        db.AlertTransitions.Add(new AlertTransition
        {
            TenantId = alert.TenantId,
            AlertInstanceId = alert.Id,
            FromStatus = previous,
            ToStatus = newStatus,
            ActorUserId = tenantContext.UserId,
            ActorName = tenantContext.UserName ?? "Usuário",
            Note = note,
            TransitionedAtUtc = now
        });

        await db.SaveChangesAsync(ct);
        return alert;
    }

    private async Task OpenOrUpdateAlertAsync(
        Device device,
        Guid? sensorId,
        Guid? ruleId,
        string deduplicationKey,
        string title,
        string message,
        string category,
        AlertSeverity severity,
        double? currentValue,
        double? thresholdValue,
        int cooldownMinutes,
        CancellationToken ct)
    {
        var now = DateTimeOffset.UtcNow;
        var existing = await db.AlertInstances.FirstOrDefaultAsync(a =>
            a.DeviceId == device.Id &&
            a.DeduplicationKey == deduplicationKey &&
            a.Status != AlertStatus.Resolved, ct);

        if (existing is not null)
        {
            if (existing.Status == AlertStatus.Silenced && existing.SilencedUntilUtc > now)
                return;

            if ((now - existing.LastTriggeredAtUtc).TotalMinutes < cooldownMinutes)
                return;

            existing.CurrentValue = currentValue;
            existing.LastTriggeredAtUtc = now;
            existing.TriggerCount += 1;
            existing.Message = message;
            await db.SaveChangesAsync(ct);
            return;
        }

        var alert = new AlertInstance
        {
            TenantId = device.TenantId,
            DeviceId = device.Id,
            SensorId = sensorId,
            AlertRuleId = ruleId,
            DeduplicationKey = deduplicationKey,
            Title = title.Length > 240 ? title[..240] : title,
            Message = message.Length > 1000 ? message[..1000] : message,
            Category = category,
            Severity = severity,
            Status = AlertStatus.Open,
            CurrentValue = currentValue,
            ThresholdValue = thresholdValue,
            OpenedAtUtc = now,
            LastTriggeredAtUtc = now
        };

        db.AlertInstances.Add(alert);
        db.AlertTransitions.Add(new AlertTransition
        {
            TenantId = device.TenantId,
            AlertInstanceId = alert.Id,
            FromStatus = AlertStatus.Open,
            ToStatus = AlertStatus.Open,
            ActorName = "Motor de Alertas",
            Note = "Alerta aberto automaticamente.",
            TransitionedAtUtc = now
        });

        await db.SaveChangesAsync(ct);

        await notificationService.EnqueueAlertNotificationsAsync(alert, ct);

        var alertPayload = new
        {
            alert.Id,
            alert.DeviceId,
            device.Hostname,
            alert.Title,
            alert.Severity,
            alert.Category,
            alert.OpenedAtUtc
        };
        var targetGroups = TelemetryHub.GetTargetGroups(device.TenantId, device.CompanyId);
        await hubContext.Clients.Groups(targetGroups).SendAsync("AlertOpened", alertPayload, ct);
        await hubContext.Clients.Groups(targetGroups).SendAsync("AlertCreated", alertPayload, ct);
    }

    private async Task AutoResolveAlertAsync(Guid deviceId, string deduplicationKey, string note, CancellationToken ct)
    {
        var openAlerts = await db.AlertInstances
            .Where(a => a.DeviceId == deviceId && a.DeduplicationKey == deduplicationKey && a.Status != AlertStatus.Resolved)
            .ToListAsync(ct);

        if (openAlerts.Count == 0) return;

        var now = DateTimeOffset.UtcNow;
        foreach (var alert in openAlerts)
        {
            var prev = alert.Status;
            alert.Status = AlertStatus.Resolved;
            alert.ResolvedAtUtc = now;
            alert.ResolutionNotes = note;

            db.AlertTransitions.Add(new AlertTransition
            {
                TenantId = alert.TenantId,
                AlertInstanceId = alert.Id,
                FromStatus = prev,
                ToStatus = AlertStatus.Resolved,
                ActorName = "Motor de Alertas",
                Note = note,
                TransitionedAtUtc = now
            });
        }

        await db.SaveChangesAsync(ct);
    }
}
