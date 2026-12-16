using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using InfraWatch.Contracts.Enums;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1/agent-configurations")]
[Authorize]
public sealed class AgentConfigurationsController(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    AuditService auditService) : ControllerBase
{
    [HttpGet]
    [RequirePermission(Permissions.DevicesRead)]
    public async Task<ActionResult<AgentIntervalConfigResponse>> Get(
        [FromQuery] Guid? companyId = null,
        [FromQuery] Guid? deviceId = null,
        CancellationToken ct = default)
    {
        if (!tenantContext.TenantId.HasValue)
            throw new DomainException("TENANT_REQUIRED", "Contexto de tenant obrigatório.");

        var scopedCompanyId = tenantContext.GetScopedCompanyId();

        if (deviceId.HasValue)
        {
            var device = await db.Devices.FirstOrDefaultAsync(d => d.Id == deviceId.Value, ct)
                ?? throw new DomainException("DEVICE_NOT_FOUND", "Equipamento não encontrado.", StatusCodes.Status404NotFound);

            if (!tenantContext.IsCompanyAllowed(device.CompanyId))
                return Forbid();

            if (companyId.HasValue && companyId.Value != device.CompanyId)
                throw new DomainException("INVALID_SCOPE", "O equipamento informado não pertence à empresa selecionada.", StatusCodes.Status400BadRequest);

            return Ok(await BuildDeviceResponseAsync(device, ct));
        }

        var effectiveCompanyId = companyId ?? scopedCompanyId;
        if (effectiveCompanyId.HasValue)
        {
            if (!tenantContext.IsCompanyAllowed(effectiveCompanyId.Value))
                return Forbid();

            var companyExists = await db.Companies.AnyAsync(c => c.Id == effectiveCompanyId.Value, ct);
            if (!companyExists)
                throw new DomainException("COMPANY_NOT_FOUND", "Empresa não encontrada.", StatusCodes.Status404NotFound);

            return Ok(await BuildCompanyResponseAsync(effectiveCompanyId.Value, ct));
        }

        return Ok(await BuildGlobalResponseAsync(ct));
    }

    [HttpPut]
    [RequirePermission(Permissions.SettingsManage)]
    public async Task<ActionResult<AgentIntervalConfigResponse>> Upsert(
        [FromBody] UpsertAgentIntervalConfigRequest request,
        CancellationToken ct = default)
    {
        if (!tenantContext.TenantId.HasValue)
            throw new DomainException("TENANT_REQUIRED", "Contexto de tenant obrigatório.");

        ValidateIntervalBounds(request);

        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        if (scopedCompanyId.HasValue)
        {
            if (!request.CompanyId.HasValue && !request.DeviceId.HasValue)
                return Forbid();

            if (request.CompanyId.HasValue && request.CompanyId.Value != scopedCompanyId.Value)
                return Forbid();
        }

        Guid? targetCompanyId = null;
        Guid? targetDeviceId = null;
        string scope;

        if (request.DeviceId.HasValue)
        {
            var device = await db.Devices.FirstOrDefaultAsync(d => d.Id == request.DeviceId.Value, ct)
                ?? throw new DomainException("DEVICE_NOT_FOUND", "Equipamento não encontrado.", StatusCodes.Status404NotFound);

            if (!tenantContext.IsCompanyAllowed(device.CompanyId))
                return Forbid();

            if (request.CompanyId.HasValue && request.CompanyId.Value != device.CompanyId)
                throw new DomainException("INVALID_SCOPE", "O equipamento informado não pertence à empresa selecionada.", StatusCodes.Status400BadRequest);

            targetCompanyId = device.CompanyId;
            targetDeviceId = device.Id;
            scope = "Device";
        }
        else if (request.CompanyId.HasValue)
        {
            if (!tenantContext.IsCompanyAllowed(request.CompanyId.Value))
                return Forbid();

            var companyExists = await db.Companies.AnyAsync(c => c.Id == request.CompanyId.Value, ct);
            if (!companyExists)
                throw new DomainException("COMPANY_NOT_FOUND", "Empresa não encontrada.", StatusCodes.Status404NotFound);

            targetCompanyId = request.CompanyId.Value;
            targetDeviceId = null;
            scope = "Company";
        }
        else
        {
            scope = "Global";
        }

        var existing = targetDeviceId.HasValue
            ? await db.AgentConfigurations.FirstOrDefaultAsync(c => c.DeviceId == targetDeviceId.Value, ct)
            : targetCompanyId.HasValue
                ? await db.AgentConfigurations.FirstOrDefaultAsync(c => c.DeviceId == null && c.CompanyId == targetCompanyId.Value, ct)
                : await db.AgentConfigurations.FirstOrDefaultAsync(c => c.DeviceId == null && c.CompanyId == null, ct);

        var intervalsJson = AgentIntervalPresets.SerializeStoredIntervals(request);
        var telemetryCollectSeconds = Math.Min(request.CriticalSensorsSeconds, request.PerformanceSeconds);
        var inventoryMinutes = request.HardwareInventoryHours * 60;
        var diagnosticsMinutes = Math.Max(1, (int)Math.Ceiling(request.SmartSeconds / 60.0));

        if (existing is null)
        {
            existing = new AgentConfiguration
            {
                TenantId = tenantContext.TenantId.Value,
                CompanyId = targetCompanyId,
                DeviceId = targetDeviceId,
                ConfigVersion = "1",
                Profile = request.Profile,
                HeartbeatSeconds = request.HeartbeatSeconds,
                TelemetryCollectSeconds = telemetryCollectSeconds,
                TelemetryFlushSeconds = request.BatchSendSeconds,
                InventoryMinutes = inventoryMinutes,
                EventsFlushSeconds = request.BatchSendSeconds,
                DiagnosticsMinutes = diagnosticsMinutes,
                IntervalsJson = intervalsJson
            };
            db.AgentConfigurations.Add(existing);
        }
        else
        {
            var nextVersion = int.TryParse(existing.ConfigVersion, out var currentVersion) && currentVersion > 0
                ? currentVersion + 1
                : 2;

            existing.CompanyId = targetCompanyId;
            existing.DeviceId = targetDeviceId;
            existing.ConfigVersion = nextVersion.ToString();
            existing.Profile = request.Profile;
            existing.HeartbeatSeconds = request.HeartbeatSeconds;
            existing.TelemetryCollectSeconds = telemetryCollectSeconds;
            existing.TelemetryFlushSeconds = request.BatchSendSeconds;
            existing.InventoryMinutes = inventoryMinutes;
            existing.EventsFlushSeconds = request.BatchSendSeconds;
            existing.DiagnosticsMinutes = diagnosticsMinutes;
            existing.IntervalsJson = intervalsJson;
        }

        await db.SaveChangesAsync(ct);

        await auditService.RecordAsync(
            "AGENT_INTERVALS_UPDATED",
            nameof(AgentConfiguration),
            existing.Id.ToString(),
            new
            {
                Scope = scope,
                existing.CompanyId,
                existing.DeviceId,
                existing.Profile,
                existing.ConfigVersion,
                request.CriticalSensorsSeconds,
                request.PerformanceSeconds,
                request.NetworkSeconds,
                request.HeartbeatSeconds,
                request.BatchSendSeconds,
                request.SmartSeconds,
                request.ServicesSeconds,
                request.SecuritySeconds,
                request.HardwareInventoryHours,
                request.SoftwareInventoryHours
            },
            ct: ct);

        var dto = AgentIntervalPresets.MapEntityToDto(existing, scope, isInherited: false);
        return Ok(new AgentIntervalConfigResponse
        {
            Effective = dto,
            IsInherited = false,
            Scope = scope,
            RequestedScope = scope,
            HasExplicitOverride = true,
            Presets = AgentIntervalPresets.All
        });
    }

    [HttpDelete]
    [RequirePermission(Permissions.SettingsManage)]
    public async Task<ActionResult<AgentIntervalConfigResponse>> DeleteOverride(
        [FromQuery] Guid? companyId = null,
        [FromQuery] Guid? deviceId = null,
        CancellationToken ct = default)
    {
        if (!tenantContext.TenantId.HasValue)
            throw new DomainException("TENANT_REQUIRED", "Contexto de tenant obrigatório.");

        if (!companyId.HasValue && !deviceId.HasValue)
        {
            throw new DomainException(
                "INVALID_SCOPE",
                "Informe companyId ou deviceId para remover a sobrescrita e voltar a herdar o padrão global.",
                StatusCodes.Status400BadRequest);
        }

        if (deviceId.HasValue)
        {
            var device = await db.Devices.FirstOrDefaultAsync(d => d.Id == deviceId.Value, ct)
                ?? throw new DomainException("DEVICE_NOT_FOUND", "Equipamento não encontrado.", StatusCodes.Status404NotFound);

            if (!tenantContext.IsCompanyAllowed(device.CompanyId))
                return Forbid();

            if (companyId.HasValue && companyId.Value != device.CompanyId)
                throw new DomainException("INVALID_SCOPE", "O equipamento informado não pertence à empresa selecionada.", StatusCodes.Status400BadRequest);

            var existing = await db.AgentConfigurations.FirstOrDefaultAsync(c => c.DeviceId == device.Id, ct);
            if (existing is not null)
            {
                db.AgentConfigurations.Remove(existing);
                await db.SaveChangesAsync(ct);
                await auditService.RecordAsync(
                    "AGENT_INTERVALS_OVERRIDE_REMOVED",
                    nameof(AgentConfiguration),
                    existing.Id.ToString(),
                    new { Scope = "Device", device.CompanyId, DeviceId = device.Id },
                    ct: ct);
            }

            return Ok(await BuildDeviceResponseAsync(device, ct));
        }

        if (!tenantContext.IsCompanyAllowed(companyId!.Value))
            return Forbid();

        var companyExists = await db.Companies.AnyAsync(c => c.Id == companyId.Value, ct);
        if (!companyExists)
            throw new DomainException("COMPANY_NOT_FOUND", "Empresa não encontrada.", StatusCodes.Status404NotFound);

        var companyConfig = await db.AgentConfigurations
            .FirstOrDefaultAsync(c => c.DeviceId == null && c.CompanyId == companyId.Value, ct);

        if (companyConfig is not null)
        {
            db.AgentConfigurations.Remove(companyConfig);
            await db.SaveChangesAsync(ct);
            await auditService.RecordAsync(
                "AGENT_INTERVALS_OVERRIDE_REMOVED",
                nameof(AgentConfiguration),
                companyConfig.Id.ToString(),
                new { Scope = "Company", CompanyId = companyId.Value },
                ct: ct);
        }

        return Ok(await BuildCompanyResponseAsync(companyId.Value, ct));
    }

    private async Task<AgentIntervalConfigResponse> BuildDeviceResponseAsync(Device device, CancellationToken ct)
    {
        var candidates = await db.AgentConfigurations
            .Where(c => c.DeviceId == device.Id ||
                        (c.DeviceId == null && c.CompanyId == device.CompanyId) ||
                        (c.DeviceId == null && c.CompanyId == null))
            .ToListAsync(ct);

        var deviceCfg = candidates.FirstOrDefault(c => c.DeviceId == device.Id);
        var companyCfg = candidates.FirstOrDefault(c => c.DeviceId == null && c.CompanyId == device.CompanyId);
        var globalCfg = candidates.FirstOrDefault(c => c.DeviceId == null && c.CompanyId == null);

        if (deviceCfg is not null)
        {
            var dto = AgentIntervalPresets.MapEntityToDto(deviceCfg, "Device", isInherited: false);
            return new AgentIntervalConfigResponse
            {
                Effective = dto,
                IsInherited = false,
                Scope = "Device",
                RequestedScope = "Device",
                HasExplicitOverride = true,
                Presets = AgentIntervalPresets.All
            };
        }

        if (companyCfg is not null)
        {
            var dto = AgentIntervalPresets.MapEntityToDto(companyCfg, "Company", isInherited: true);
            return new AgentIntervalConfigResponse
            {
                Effective = dto,
                IsInherited = true,
                Scope = "Company",
                RequestedScope = "Device",
                HasExplicitOverride = false,
                Presets = AgentIntervalPresets.All
            };
        }

        if (globalCfg is not null)
        {
            var dto = AgentIntervalPresets.MapEntityToDto(globalCfg, "Global", isInherited: true);
            return new AgentIntervalConfigResponse
            {
                Effective = dto,
                IsInherited = true,
                Scope = "Global",
                RequestedScope = "Device",
                HasExplicitOverride = false,
                Presets = AgentIntervalPresets.All
            };
        }

        var fallback = AgentIntervalPresets.GetDefaultForProfile(device.MonitoringProfile);
        return new AgentIntervalConfigResponse
        {
            Effective = fallback,
            IsInherited = true,
            Scope = "Global",
            RequestedScope = "Device",
            HasExplicitOverride = false,
            Presets = AgentIntervalPresets.All
        };
    }

    private async Task<AgentIntervalConfigResponse> BuildCompanyResponseAsync(Guid companyId, CancellationToken ct)
    {
        var candidates = await db.AgentConfigurations
            .Where(c => c.DeviceId == null && (c.CompanyId == companyId || c.CompanyId == null))
            .ToListAsync(ct);

        var companyCfg = candidates.FirstOrDefault(c => c.CompanyId == companyId);
        var globalCfg = candidates.FirstOrDefault(c => c.CompanyId == null);

        if (companyCfg is not null)
        {
            var dto = AgentIntervalPresets.MapEntityToDto(companyCfg, "Company", isInherited: false);
            return new AgentIntervalConfigResponse
            {
                Effective = dto,
                IsInherited = false,
                Scope = "Company",
                RequestedScope = "Company",
                HasExplicitOverride = true,
                Presets = AgentIntervalPresets.All
            };
        }

        if (globalCfg is not null)
        {
            var dto = AgentIntervalPresets.MapEntityToDto(globalCfg, "Global", isInherited: true);
            return new AgentIntervalConfigResponse
            {
                Effective = dto,
                IsInherited = true,
                Scope = "Global",
                RequestedScope = "Company",
                HasExplicitOverride = false,
                Presets = AgentIntervalPresets.All
            };
        }

        var fallback = AgentIntervalPresets.GetDefaultForProfile(MonitoringProfile.Standard);
        return new AgentIntervalConfigResponse
        {
            Effective = fallback,
            IsInherited = true,
            Scope = "Global",
            RequestedScope = "Company",
            HasExplicitOverride = false,
            Presets = AgentIntervalPresets.All
        };
    }

    private async Task<AgentIntervalConfigResponse> BuildGlobalResponseAsync(CancellationToken ct)
    {
        var globalCfg = await db.AgentConfigurations
            .FirstOrDefaultAsync(c => c.DeviceId == null && c.CompanyId == null, ct);

        if (globalCfg is not null)
        {
            var dto = AgentIntervalPresets.MapEntityToDto(globalCfg, "Global", isInherited: false);
            return new AgentIntervalConfigResponse
            {
                Effective = dto,
                IsInherited = false,
                Scope = "Global",
                RequestedScope = "Global",
                HasExplicitOverride = true,
                Presets = AgentIntervalPresets.All
            };
        }

        var fallback = AgentIntervalPresets.GetDefaultForProfile(MonitoringProfile.Standard) with
        {
            IsInherited = false,
            Scope = "Global"
        };

        return new AgentIntervalConfigResponse
        {
            Effective = fallback,
            IsInherited = false,
            Scope = "Global",
            RequestedScope = "Global",
            HasExplicitOverride = false,
            Presets = AgentIntervalPresets.All
        };
    }

    private static void ValidateIntervalBounds(UpsertAgentIntervalConfigRequest r)
    {
        ValidateRange(r.CriticalSensorsSeconds, 5, 3600, "Sensores críticos (CriticalSensorsSeconds)", "segundos");
        ValidateRange(r.PerformanceSeconds, 5, 3600, "Desempenho (PerformanceSeconds)", "segundos");
        ValidateRange(r.NetworkSeconds, 5, 3600, "Rede (NetworkSeconds)", "segundos");
        ValidateRange(r.HeartbeatSeconds, 10, 600, "Heartbeat (HeartbeatSeconds)", "segundos");
        ValidateRange(r.BatchSendSeconds, 5, 600, "Envio em lote (BatchSendSeconds)", "segundos");
        ValidateRange(r.SmartSeconds, 60, 86400, "Saúde de Discos / SMART (SmartSeconds)", "segundos");
        ValidateRange(r.ServicesSeconds, 15, 3600, "Serviços (ServicesSeconds)", "segundos");
        ValidateRange(r.SecuritySeconds, 60, 86400, "Segurança (SecuritySeconds)", "segundos");
        ValidateRange(r.HardwareInventoryHours, 1, 168, "Inventário de Hardware (HardwareInventoryHours)", "horas");
        ValidateRange(r.SoftwareInventoryHours, 1, 168, "Inventário de Software (SoftwareInventoryHours)", "horas");
    }

    private static void ValidateRange(int value, int min, int max, string label, string unit)
    {
        if (value < min || value > max)
        {
            throw new DomainException(
                "INVALID_INTERVAL",
                $"O intervalo '{label}' deve estar entre {min} e {max} {unit}.",
                StatusCodes.Status400BadRequest);
        }
    }
}
