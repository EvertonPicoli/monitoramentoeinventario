using System.Runtime.Versioning;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Agent.Core.Configuration;
using InfraWatch.Agent.Core.Models;
using InfraWatch.Contracts.Enums;
using InfraWatch.Contracts.Storage;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace InfraWatch.Agent.Diagnostics;

public sealed record LocalDiagnosticsReport
{
    public DateTimeOffset GeneratedAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public string MachineName { get; init; } = Environment.MachineName;
    public string AgentVersion { get; init; } = "1.0.0";
    public bool IsElevated { get; init; }
    public bool IsEnrolled { get; init; }
    public Guid? DeviceId { get; init; }
    public string ServerUrl { get; init; } = string.Empty;
    public bool ServerReachable { get; init; }
    public QueueStats Queue { get; init; } = new();
    public HardwareSummaryDto HardwareSummary { get; init; } = new();
    public int SoftwareCount { get; init; }
    public int DetectedServerRolesCount { get; init; }
    public int DetectedBackupJobsCount { get; init; }
    public IReadOnlyList<DiskHealthSnapshotDto> Disks { get; init; } = Array.Empty<DiskHealthSnapshotDto>();
    public IReadOnlyList<ProviderDiagnosticsDto> SensorProviders { get; init; } = Array.Empty<ProviderDiagnosticsDto>();
    public IReadOnlyList<string> Warnings { get; init; } = Array.Empty<string>();
}

public sealed record HardwareSummaryDto
{
    public string? OperatingSystem { get; init; }
    public string? Manufacturer { get; init; }
    public string? Model { get; init; }
    public string? PrimaryIp { get; init; }
    public string? PrimaryMac { get; init; }
    public int TotalComponents { get; init; }
    public Dictionary<string, int> ComponentsByCategory { get; init; } = new();
}

public sealed record ProviderDiagnosticsDto
{
    public string ProviderName { get; init; } = string.Empty;
    public int TotalSensors { get; init; }
    public int AvailableSensors { get; init; }
    public int UnavailableSensors { get; init; }
    public int InsufficientPermissionSensors { get; init; }
    public bool IsPartial { get; init; }
    public IReadOnlyList<string> SampleReadings { get; init; } = Array.Empty<string>();
    public IReadOnlyList<string> Warnings { get; init; } = Array.Empty<string>();
}

[SupportedOSPlatform("windows")]
public sealed class LocalDiagnosticsRunner
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly IEnumerable<ISensorProvider> _sensorProviders;
    private readonly IInventoryCollector _inventoryCollector;
    private readonly ISoftwareInventoryCollector _softwareCollector;
    private readonly ISecurityCollector _securityCollector;
    private readonly IServerRoleCollector _serverRoleCollector;
    private readonly IEnumerable<IBackupAdapter> _backupAdapters;
    private readonly IDiskHealthCollector _diskHealthCollector;
    private readonly IAgentStorage _storage;
    private readonly ICredentialStore _credentialStore;
    private readonly IAgentTransport _transport;
    private readonly AgentOptions _options;
    private readonly ILogger<LocalDiagnosticsRunner> _logger;

    public LocalDiagnosticsRunner(
        IEnumerable<ISensorProvider> sensorProviders,
        IInventoryCollector inventoryCollector,
        ISoftwareInventoryCollector softwareCollector,
        ISecurityCollector securityCollector,
        IServerRoleCollector serverRoleCollector,
        IEnumerable<IBackupAdapter> backupAdapters,
        IDiskHealthCollector diskHealthCollector,
        IAgentStorage storage,
        ICredentialStore credentialStore,
        IAgentTransport transport,
        IOptions<AgentOptions> options,
        ILogger<LocalDiagnosticsRunner> logger)
    {
        _sensorProviders = sensorProviders;
        _inventoryCollector = inventoryCollector;
        _softwareCollector = softwareCollector;
        _securityCollector = securityCollector;
        _serverRoleCollector = serverRoleCollector;
        _backupAdapters = backupAdapters;
        _diskHealthCollector = diskHealthCollector;
        _storage = storage;
        _credentialStore = credentialStore;
        _transport = transport;
        _options = options.Value;
        _logger = logger;
    }

    public async Task<LocalDiagnosticsReport> RunAsync(CancellationToken cancellationToken = default)
    {
        var warnings = new List<string>();
        var providerReports = new List<ProviderDiagnosticsDto>();

        QueueStats queueStats;
        try
        {
            await _storage.InitializeAsync(cancellationToken);
            queueStats = await _storage.GetStatsAsync(cancellationToken);
        }
        catch (Exception ex)
        {
            queueStats = new QueueStats();
            warnings.Add($"Fila offline SQLite inacessível sem privilégios administrativos ({ex.Message}).");
        }

        AgentIdentity? identity = null;
        try
        {
            identity = await _credentialStore.LoadAsync(cancellationToken);
        }
        catch (Exception ex)
        {
            warnings.Add($"Identidade criptografada (DPAPI) protegida — execute como Administrador para inspecionar ({ex.Message}).");
        }

        bool reachable;
        try
        {
            reachable = await _transport.CheckConnectivityAsync(cancellationToken);
        }
        catch (Exception ex)
        {
            reachable = false;
            warnings.Add($"Falha ao testar conectividade com o servidor ({ex.Message}).");
        }

        // Coleta sensores
        foreach (var provider in _sensorProviders)
        {
            try
            {
                var result = await provider.CollectAsync(cancellationToken);
                var descriptorByKey = result.Descriptors.ToDictionary(d => d.SensorKey, StringComparer.OrdinalIgnoreCase);

                var samples = result.Readings
                    .Take(12)
                    .Select(r =>
                    {
                        var name = descriptorByKey.TryGetValue(r.SensorKey, out var d) ? d.Name : r.SensorKey;
                        var unit = descriptorByKey.TryGetValue(r.SensorKey, out var du) ? du.Unit : string.Empty;
                        var valStr = r.NumericValue.HasValue ? $"{r.NumericValue.Value:F2} {unit}".Trim() : $"<{r.AvailabilityState}>";
                        return $"{name}: {valStr}";
                    })
                    .ToList();

                providerReports.Add(new ProviderDiagnosticsDto
                {
                    ProviderName = provider.ProviderName,
                    TotalSensors = result.Readings.Count,
                    AvailableSensors = result.Readings.Count(r => r.AvailabilityState == SensorAvailabilityState.Available),
                    UnavailableSensors = result.Readings.Count(r => r.AvailabilityState is SensorAvailabilityState.Unavailable or SensorAvailabilityState.Unsupported or SensorAvailabilityState.ReadError or SensorAvailabilityState.InvalidReading),
                    InsufficientPermissionSensors = result.Readings.Count(r => r.AvailabilityState == SensorAvailabilityState.InsufficientPermission),
                    IsPartial = result.IsPartial,
                    SampleReadings = samples,
                    Warnings = result.Warnings
                });
            }
            catch (Exception ex)
            {
                warnings.Add($"Erro no provider '{provider.ProviderName}': {ex.Message}");
                _logger.LogWarning(ex, "Erro durante diagnóstico do provider {Provider}", provider.ProviderName);
            }
        }

        // Inventário Hardware
        HardwareSummaryDto hwSummary = new();
        try
        {
            var hw = await _inventoryCollector.CollectAsync(cancellationToken);
            warnings.AddRange(hw.Warnings);
            hwSummary = new HardwareSummaryDto
            {
                OperatingSystem = hw.OperatingSystem,
                Manufacturer = hw.Manufacturer,
                Model = hw.Model,
                PrimaryIp = hw.PrimaryIpAddress,
                PrimaryMac = hw.PrimaryMacAddress,
                TotalComponents = hw.Components.Count,
                ComponentsByCategory = hw.Components
                    .GroupBy(c => c.Category.ToString())
                    .ToDictionary(g => g.Key, g => g.Count())
            };
        }
        catch (Exception ex)
        {
            warnings.Add($"Erro no inventário de hardware: {ex.Message}");
        }

        // Inventário Software
        var softwareCount = 0;
        try
        {
            var sw = await _softwareCollector.CollectAsync(cancellationToken);
            softwareCount = sw.Items.Count;
            warnings.AddRange(sw.Warnings);
        }
        catch (Exception ex)
        {
            warnings.Add($"Erro no inventário de software: {ex.Message}");
        }

        // Segurança (valida execução)
        try
        {
            _ = await _securityCollector.CollectAsync(cancellationToken);
        }
        catch (Exception ex)
        {
            warnings.Add($"Erro no coletor de segurança: {ex.Message}");
        }

        // Server roles
        var rolesCount = 0;
        try
        {
            var roles = await _serverRoleCollector.CollectAsync(cancellationToken);
            rolesCount = roles.Count;
        }
        catch (Exception ex)
        {
            warnings.Add($"Erro no coletor de Server Roles: {ex.Message}");
        }

        // Backups
        var backupJobsCount = 0;
        foreach (var adapter in _backupAdapters)
        {
            try
            {
                var jobs = await adapter.CollectAsync(cancellationToken);
                backupJobsCount += jobs.Count;
            }
            catch (Exception ex)
            {
                warnings.Add($"Erro no adaptador de backup '{adapter.ProviderName}': {ex.Message}");
            }
        }

        // Saúde de Discos (SMART / NVMe / BitLocker)
        IReadOnlyList<DiskHealthSnapshotDto> diskHealth = Array.Empty<DiskHealthSnapshotDto>();
        try
        {
            diskHealth = await _diskHealthCollector.CollectDiskHealthAsync(cancellationToken);
        }
        catch (Exception ex)
        {
            warnings.Add($"Erro no coletor de saúde de discos: {ex.Message}");
        }

        return new LocalDiagnosticsReport
        {
            GeneratedAtUtc = DateTimeOffset.UtcNow,
            MachineName = Environment.MachineName,
            AgentVersion = _options.AgentVersion,
            IsElevated = CheckElevated(),
            IsEnrolled = identity?.IsEnrolled == true,
            DeviceId = identity?.DeviceId,
            ServerUrl = _options.ServerUrl,
            ServerReachable = reachable,
            Queue = queueStats,
            HardwareSummary = hwSummary,
            SoftwareCount = softwareCount,
            DetectedServerRolesCount = rolesCount,
            DetectedBackupJobsCount = backupJobsCount,
            Disks = diskHealth,
            SensorProviders = providerReports,
            Warnings = warnings
        };
    }

    public static string FormatAsText(LocalDiagnosticsReport report)
    {
        var sb = new StringBuilder();
        sb.AppendLine("============================================================");
        sb.AppendLine("  InfraWatch Enterprise Agent — Diagnóstico Local");
        sb.AppendLine("============================================================");
        sb.AppendLine($"Máquina:         {report.MachineName}");
        sb.AppendLine($"Versão Agente:   {report.AgentVersion}");
        sb.AppendLine($"Privilégios:     {(report.IsElevated ? "Administrador (Elevado)" : "Usuário Padrão (Sensores limitados)")}");
        sb.AppendLine($"Enrolled:        {(report.IsEnrolled ? $"Sim (DeviceId={report.DeviceId})" : "Não")}");
        sb.AppendLine($"Servidor:        {report.ServerUrl} (Conectividade: {(report.ServerReachable ? "OK" : "Indisponível")})");
        sb.AppendLine($"Fila SQLite:     {report.Queue.TotalPending} pendentes (Events={report.Queue.PendingEvents}, Inv={report.Queue.PendingInventory}, Tel={report.Queue.PendingTelemetry}) | {report.Queue.DatabaseSizeBytes / 1024} KB | Descartados={report.Queue.DroppedItemsCount}");
        sb.AppendLine();
        sb.AppendLine("--- Inventário ---");
        sb.AppendLine($"SO:              {report.HardwareSummary.OperatingSystem}");
        sb.AppendLine($"Equipamento:     {report.HardwareSummary.Manufacturer} {report.HardwareSummary.Model}");
        sb.AppendLine($"Rede Primária:   IP={report.HardwareSummary.PrimaryIp ?? "N/A"} | MAC={report.HardwareSummary.PrimaryMac ?? "N/A"}");
        sb.AppendLine($"Hardware:        {report.HardwareSummary.TotalComponents} componentes (" +
                      string.Join(", ", report.HardwareSummary.ComponentsByCategory.Select(kv => $"{kv.Key}:{kv.Value}")) + ")");
        sb.AppendLine($"Softwares:       {report.SoftwareCount} itens (via Registro Windows)");
        sb.AppendLine($"Server Roles:    {report.DetectedServerRolesCount} detectados");
        sb.AppendLine($"Backup Jobs:     {report.DetectedBackupJobsCount} detectados");
        sb.AppendLine();
        sb.AppendLine("--- Saúde de Discos (SMART / NVMe / BitLocker) ---");
        if (report.Disks.Count == 0)
        {
            sb.AppendLine("  Nenhum disco físico detectado.");
        }
        else
        {
            foreach (var d in report.Disks)
            {
                var capGb = d.CapacityBytes.HasValue ? $"{d.CapacityBytes.Value / (1024.0 * 1024 * 1024):F0} GB" : "N/A";
                var tempStr = d.TemperatureC.HasValue ? $"{d.TemperatureC.Value:F0}°C" : "N/A";
                var wearStr = d.WearPercentage.HasValue ? $"{d.WearPercentage.Value:F0}%" : "N/A";
                var badBlocks = (d.ReallocatedSectorCount ?? 0) + (d.CurrentPendingSectorCount ?? 0) + (d.OfflineUncorrectableCount ?? 0) + (d.MediaAndDataIntegrityErrors ?? 0);
                var rwErrs = (d.ReadErrorsUncorrected ?? 0) + (d.WriteErrorsUncorrected ?? 0);
                var bitLocker = string.IsNullOrWhiteSpace(d.EncryptionMethod) ? d.BitLockerStatus : $"{d.BitLockerStatus} ({d.EncryptionMethod})";

                sb.AppendLine($"  [Disk {d.DiskIndex}] {d.Model} ({d.InterfaceType}/{d.MediaType}, {capGb})");
                sb.AppendLine($"           Saúde: {d.HealthScore}/100 ({d.RiskLevel}) | Temp: {tempStr} | Desgaste: {wearStr} | BadBlocks: {badBlocks} | Erros R/W Incorr.: {rwErrs} | BitLocker: {bitLocker}");
                sb.AppendLine($"           Resumo: {d.EstimatedFailureSummary}");
                if (!string.IsNullOrWhiteSpace(d.SmartAccessLimitation))
                {
                    sb.AppendLine($"           Limitação: {d.SmartAccessLimitation}");
                }
            }
        }
        sb.AppendLine();
        sb.AppendLine("--- Sensores Descobertos ---");
        foreach (var p in report.SensorProviders)
        {
            sb.AppendLine($"[{p.ProviderName}] Total={p.TotalSensors} | Disponíveis={p.AvailableSensors} | Indisponíveis={p.UnavailableSensors} | SemPermissão={p.InsufficientPermissionSensors}");
            foreach (var sample in p.SampleReadings)
            {
                sb.AppendLine($"  - {sample}");
            }
        }

        if (report.Warnings.Count > 0)
        {
            sb.AppendLine();
            sb.AppendLine("--- Avisos ---");
            foreach (var w in report.Warnings.Distinct().Take(15))
            {
                sb.AppendLine($"  ! {w}");
            }
        }

        return sb.ToString();
    }

    public static string FormatAsJson(LocalDiagnosticsReport report) =>
        JsonSerializer.Serialize(report, JsonOptions);

    private static bool CheckElevated()
    {
        try
        {
            using var identity = WindowsIdentity.GetCurrent();
            return new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
        }
        catch
        {
            return false;
        }
    }
}
