using System.Text.Json;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Dtos;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;

namespace InfraWatch.Api.Services;

public static class AgentIntervalPresets
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true
    };

    public static IReadOnlyList<AgentIntervalPresetDto> All { get; } =
    [
        new AgentIntervalPresetDto
        {
            Profile = MonitoringProfile.Eco,
            Name = "Eco (Baixo Consumo)",
            Description = "Ideal para notebooks e estações remotas com foco em economia de CPU, bateria e banda.",
            Intervals = new AgentIntervalConfigDto
            {
                Profile = MonitoringProfile.Eco,
                CriticalSensorsSeconds = 15,
                PerformanceSeconds = 30,
                NetworkSeconds = 30,
                HeartbeatSeconds = 60,
                BatchSendSeconds = 60,
                SmartSeconds = 900,
                ServicesSeconds = 180,
                SecuritySeconds = 900,
                HardwareInventoryHours = 12,
                SoftwareInventoryHours = 48,
                ConfigurationVersion = 1,
                Scope = "Preset"
            }
        },
        new AgentIntervalPresetDto
        {
            Profile = MonitoringProfile.Standard,
            Name = "Padrão (Equilibrado)",
            Description = "Equilíbrio recomendado entre visibilidade em tempo real e baixo impacto operacional.",
            Intervals = new AgentIntervalConfigDto
            {
                Profile = MonitoringProfile.Standard,
                CriticalSensorsSeconds = 5,
                PerformanceSeconds = 10,
                NetworkSeconds = 10,
                HeartbeatSeconds = 30,
                BatchSendSeconds = 30,
                SmartSeconds = 300,
                ServicesSeconds = 60,
                SecuritySeconds = 300,
                HardwareInventoryHours = 6,
                SoftwareInventoryHours = 24,
                ConfigurationVersion = 1,
                Scope = "Preset"
            }
        },
        new AgentIntervalPresetDto
        {
            Profile = MonitoringProfile.Intensive,
            Name = "Intensivo (Alta Frequência)",
            Description = "Coleta acelerada para diagnóstico de incidentes, gargalos térmicos ou instabilidades.",
            Intervals = new AgentIntervalConfigDto
            {
                Profile = MonitoringProfile.Intensive,
                CriticalSensorsSeconds = 5,
                PerformanceSeconds = 5,
                NetworkSeconds = 5,
                HeartbeatSeconds = 15,
                BatchSendSeconds = 15,
                SmartSeconds = 120,
                ServicesSeconds = 30,
                SecuritySeconds = 180,
                HardwareInventoryHours = 3,
                SoftwareInventoryHours = 12,
                ConfigurationVersion = 1,
                Scope = "Preset"
            }
        },
        new AgentIntervalPresetDto
        {
            Profile = MonitoringProfile.Server,
            Name = "Servidor (Crítico 24/7)",
            Description = "Otimizado para servidores Windows com foco em discos SMART, serviços críticos e segurança.",
            Intervals = new AgentIntervalConfigDto
            {
                Profile = MonitoringProfile.Server,
                CriticalSensorsSeconds = 5,
                PerformanceSeconds = 5,
                NetworkSeconds = 5,
                HeartbeatSeconds = 15,
                BatchSendSeconds = 15,
                SmartSeconds = 180,
                ServicesSeconds = 30,
                SecuritySeconds = 180,
                HardwareInventoryHours = 4,
                SoftwareInventoryHours = 12,
                ConfigurationVersion = 1,
                Scope = "Preset"
            }
        }
    ];

    public static AgentIntervalConfigDto GetDefaultForProfile(MonitoringProfile profile)
    {
        var preset = All.FirstOrDefault(p => p.Profile == profile) ?? All[1]; // Standard
        return preset.Intervals with { Scope = "Global", IsInherited = true, ConfigurationVersion = 1 };
    }

    public static MonitoringIntervalsDto GetMonitoringIntervalsForProfile(MonitoringProfile profile)
    {
        var dto = GetDefaultForProfile(profile);
        return ToMonitoringIntervalsDto(dto);
    }

    public static MonitoringIntervalsDto ToMonitoringIntervalsDto(AgentIntervalConfigDto dto) => new()
    {
        HeartbeatSeconds = dto.HeartbeatSeconds,
        TelemetryCollectSeconds = Math.Min(dto.CriticalSensorsSeconds, dto.PerformanceSeconds),
        TelemetryFlushSeconds = dto.BatchSendSeconds,
        InventoryMinutes = dto.HardwareInventoryHours * 60,
        EventsFlushSeconds = dto.BatchSendSeconds,
        ConfigSyncMinutes = 15,
        DiagnosticsMinutes = Math.Max(1, (int)Math.Ceiling(dto.SmartSeconds / 60.0))
    };

    public static string SerializeStoredIntervals(UpsertAgentIntervalConfigRequest request)
    {
        var payload = new StoredAgentIntervals
        {
            CriticalSensorsSeconds = request.CriticalSensorsSeconds,
            PerformanceSeconds = request.PerformanceSeconds,
            NetworkSeconds = request.NetworkSeconds,
            HeartbeatSeconds = request.HeartbeatSeconds,
            BatchSendSeconds = request.BatchSendSeconds,
            SmartSeconds = request.SmartSeconds,
            ServicesSeconds = request.ServicesSeconds,
            SecuritySeconds = request.SecuritySeconds,
            HardwareInventoryHours = request.HardwareInventoryHours,
            SoftwareInventoryHours = request.SoftwareInventoryHours,
            TelemetryCollectSeconds = Math.Min(request.CriticalSensorsSeconds, request.PerformanceSeconds),
            TelemetryFlushSeconds = request.BatchSendSeconds,
            InventoryMinutes = request.HardwareInventoryHours * 60,
            EventsFlushSeconds = request.BatchSendSeconds,
            ConfigSyncMinutes = 15,
            DiagnosticsMinutes = Math.Max(1, (int)Math.Ceiling(request.SmartSeconds / 60.0))
        };

        return JsonSerializer.Serialize(payload, JsonOptions);
    }

    public static MonitoringIntervalsDto DeserializeToMonitoringIntervals(AgentConfiguration cfg)
    {
        if (!string.IsNullOrWhiteSpace(cfg.IntervalsJson))
        {
            try
            {
                var parsed = JsonSerializer.Deserialize<MonitoringIntervalsDto>(cfg.IntervalsJson, JsonOptions);
                if (parsed is not null)
                {
                    return parsed;
                }
            }
            catch (JsonException)
            {
                // Fallback para colunas escalares se o JSON estiver malformado
            }
        }

        return new MonitoringIntervalsDto
        {
            HeartbeatSeconds = cfg.HeartbeatSeconds,
            TelemetryCollectSeconds = cfg.TelemetryCollectSeconds,
            TelemetryFlushSeconds = cfg.TelemetryFlushSeconds,
            InventoryMinutes = cfg.InventoryMinutes,
            EventsFlushSeconds = cfg.EventsFlushSeconds,
            ConfigSyncMinutes = cfg.ConfigSyncMinutes,
            DiagnosticsMinutes = cfg.DiagnosticsMinutes
        };
    }

    public static AgentIntervalConfigDto MapEntityToDto(AgentConfiguration cfg, string scope, bool isInherited)
    {
        var version = int.TryParse(cfg.ConfigVersion, out var parsedVersion) && parsedVersion > 0
            ? parsedVersion
            : 1;

        var fallback = GetDefaultForProfile(cfg.Profile);
        StoredAgentIntervals? stored = null;

        if (!string.IsNullOrWhiteSpace(cfg.IntervalsJson))
        {
            try
            {
                stored = JsonSerializer.Deserialize<StoredAgentIntervals>(cfg.IntervalsJson, JsonOptions);
            }
            catch (JsonException)
            {
                stored = null;
            }
        }

        return new AgentIntervalConfigDto
        {
            CompanyId = cfg.CompanyId,
            DeviceId = cfg.DeviceId,
            Profile = cfg.Profile,
            CriticalSensorsSeconds = stored?.CriticalSensorsSeconds ?? Math.Clamp(cfg.TelemetryCollectSeconds, 5, 3600),
            PerformanceSeconds = stored?.PerformanceSeconds ?? Math.Clamp(cfg.TelemetryCollectSeconds, 5, 3600),
            NetworkSeconds = stored?.NetworkSeconds ?? fallback.NetworkSeconds,
            HeartbeatSeconds = stored?.HeartbeatSeconds ?? Math.Clamp(cfg.HeartbeatSeconds, 10, 600),
            BatchSendSeconds = stored?.BatchSendSeconds ?? Math.Clamp(cfg.TelemetryFlushSeconds, 5, 600),
            SmartSeconds = stored?.SmartSeconds ?? fallback.SmartSeconds,
            ServicesSeconds = stored?.ServicesSeconds ?? fallback.ServicesSeconds,
            SecuritySeconds = stored?.SecuritySeconds ?? fallback.SecuritySeconds,
            HardwareInventoryHours = stored?.HardwareInventoryHours ?? Math.Clamp(Math.Max(1, cfg.InventoryMinutes / 60), 1, 168),
            SoftwareInventoryHours = stored?.SoftwareInventoryHours ?? fallback.SoftwareInventoryHours,
            ConfigurationVersion = version,
            Scope = scope,
            IsInherited = isInherited,
            UpdatedAtUtc = cfg.UpdatedAtUtc
        };
    }

    private sealed record StoredAgentIntervals
    {
        public int? CriticalSensorsSeconds { get; init; }
        public int? PerformanceSeconds { get; init; }
        public int? NetworkSeconds { get; init; }
        public int? HeartbeatSeconds { get; init; }
        public int? BatchSendSeconds { get; init; }
        public int? SmartSeconds { get; init; }
        public int? ServicesSeconds { get; init; }
        public int? SecuritySeconds { get; init; }
        public int? HardwareInventoryHours { get; init; }
        public int? SoftwareInventoryHours { get; init; }

        // Compatibilidade direta com MonitoringIntervalsDto
        public int TelemetryCollectSeconds { get; init; }
        public int TelemetryFlushSeconds { get; init; }
        public int InventoryMinutes { get; init; }
        public int EventsFlushSeconds { get; init; }
        public int ConfigSyncMinutes { get; init; }
        public int DiagnosticsMinutes { get; init; }
    }
}
