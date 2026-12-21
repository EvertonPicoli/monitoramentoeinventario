using System.Diagnostics;
using System.Globalization;
using System.Net.Http.Json;
using System.Runtime.Versioning;
using System.Text.Json;
using System.Text.Json.Serialization;
using InfraWatch.Agent.Collectors.Security;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Agent.Core.Configuration;
using InfraWatch.Agent.Core.Models;
using InfraWatch.Agent.Core.Rmm;
using InfraWatch.Agent.Core.Security;
using InfraWatch.Agent.Transport.Update;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;
using InfraWatch.Contracts.Processes;
using InfraWatch.Contracts.Rmm;
using InfraWatch.Contracts.Storage;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace InfraWatch.Agent.Services;

[SupportedOSPlatform("windows")]
public sealed class AgentOrchestrationService
{
    private const string BootstrapIniFileName = "bootstrap.ini";
    private const string BootstrapJsonFileName = "bootstrap.pending.json";
    private const string BookmarkPrefix = "event_bookmark:";

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly IEnumerable<ISensorProvider> _sensorProviders;
    private readonly IInventoryCollector _inventoryCollector;
    private readonly ISoftwareInventoryCollector _softwareCollector;
    private readonly IEventCollector _eventCollector;
    private readonly ISecurityCollector _securityCollector;
    private readonly IServerRoleCollector _serverRoleCollector;
    private readonly IEnumerable<IBackupAdapter> _backupAdapters;
    private readonly IDiskHealthCollector _diskHealthCollector;
    private readonly IProcessCollector _processCollector;
    private readonly IAgentStorage _storage;
    private readonly ICredentialStore _credentialStore;
    private readonly IAgentTransport _transport;
    private readonly AgentUpdaterService _updaterService;
    private readonly AgentOptions _options;
    private readonly ILogger<AgentOrchestrationService> _logger;
    private readonly IAgentStatusTracker? _statusTracker;

    private readonly DateTimeOffset _startedAtUtc = DateTimeOffset.UtcNow;
    private readonly Queue<string> _recentErrors = new();
    private string? _currentConfigVersion;
    private DateTimeOffset? _lastSuccessfulSyncUtc;
    private int _consecutiveSyncFailures;
    private double? _lastCpuPercent;
    private double? _lastMemoryPercent;
    private bool _usbStorageBlocked;
    private int _usbUnlockDurationMinutes = 30;
    private bool _hasUsbPassword;
    private DateTimeOffset? _usbUnlockedUntilUtc;

    public AgentOrchestrationService(
        IEnumerable<ISensorProvider> sensorProviders,
        IInventoryCollector inventoryCollector,
        ISoftwareInventoryCollector softwareCollector,
        IEventCollector eventCollector,
        ISecurityCollector securityCollector,
        IServerRoleCollector serverRoleCollector,
        IEnumerable<IBackupAdapter> backupAdapters,
        IDiskHealthCollector diskHealthCollector,
        IProcessCollector processCollector,
        IAgentStorage storage,
        ICredentialStore credentialStore,
        IAgentTransport transport,
        AgentUpdaterService updaterService,
        IOptions<AgentOptions> options,
        ILogger<AgentOrchestrationService> logger,
        IAgentStatusTracker? statusTracker = null)
    {
        _sensorProviders = sensorProviders;
        _inventoryCollector = inventoryCollector;
        _softwareCollector = softwareCollector;
        _eventCollector = eventCollector;
        _securityCollector = securityCollector;
        _serverRoleCollector = serverRoleCollector;
        _backupAdapters = backupAdapters;
        _diskHealthCollector = diskHealthCollector;
        _processCollector = processCollector;
        _storage = storage;
        _credentialStore = credentialStore;
        _transport = transport;
        _updaterService = updaterService;
        _options = options.Value;
        _logger = logger;
        _statusTracker = statusTracker;
    }

    public async Task<AgentIdentity?> EnsureEnrolledAsync(CancellationToken cancellationToken = default)
    {
        await _storage.InitializeAsync(cancellationToken);

        var existing = await _credentialStore.LoadAsync(cancellationToken);
        if (existing is { IsEnrolled: true })
        {
            if (!string.IsNullOrWhiteSpace(existing.ServerUrl) && string.IsNullOrWhiteSpace(_options.ServerUrl))
            {
                _options.ServerUrl = existing.ServerUrl;
            }
            _statusTracker?.SetEnrolled(existing.DeviceId, existing.ServerUrl ?? _options.ServerUrl);
            return existing;
        }

        // Consome arquivo temporário de bootstrap criado pelo MSI (uso único)
        await TryConsumeBootstrapFileAsync(cancellationToken);

        if (!string.IsNullOrWhiteSpace(_options.EnrollmentToken))
        {
            return await EnrollAsync(_options.ServerUrl, _options.EnrollmentToken, cancellationToken);
        }

        _statusTracker?.SetNotEnrolled(_options.ServerUrl);
        return null;
    }

    public async Task<AgentIdentity> EnrollAsync(string serverUrl, string enrollmentToken, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(serverUrl))
            throw new ArgumentException("ServerUrl é obrigatório para enrollment.", nameof(serverUrl));
        if (string.IsNullOrWhiteSpace(enrollmentToken))
            throw new ArgumentException("EnrollmentToken é obrigatório para enrollment.", nameof(enrollmentToken));

        _options.ServerUrl = serverUrl.TrimEnd('/');
        await _storage.InitializeAsync(cancellationToken);

        var hw = await _inventoryCollector.CollectAsync(cancellationToken);

        var request = new AgentEnrollRequest
        {
            EnrollmentToken = enrollmentToken.Trim(),
            Hostname = hw.Hostname ?? Environment.MachineName,
            Fqdn = hw.Fqdn,
            DomainOrWorkgroup = hw.DomainOrWorkgroup,
            MachineFingerprint = hw.MachineFingerprint,
            BiosUuid = hw.BiosUuid,
            SerialNumber = hw.SerialNumber,
            OperatingSystem = hw.OperatingSystem ?? Environment.OSVersion.VersionString,
            OsVersion = hw.OsVersion,
            OsBuild = hw.OsBuild,
            Architecture = hw.Architecture ?? "x64",
            IsServer = hw.IsServer,
            AgentVersion = _options.AgentVersion,
            PrimaryIpAddress = hw.PrimaryIpAddress,
            PrimaryMacAddress = hw.PrimaryMacAddress,
            RequestedProfile = hw.IsServer ? MonitoringProfile.Server : _options.MonitoringProfile
        };

        var response = await _transport.EnrollAsync(request, cancellationToken);

        var identity = new AgentIdentity
        {
            AgentId = response.DeviceId,
            InstallationId = Guid.NewGuid(),
            DeviceId = response.DeviceId,
            TenantId = response.TenantId,
            Credential = response.AgentToken,
            EnrolledAtUtc = response.EnrolledAtUtc == default ? DateTimeOffset.UtcNow : response.EnrolledAtUtc,
            ServerUrl = _options.ServerUrl
        };

        await _credentialStore.SaveAsync(identity, cancellationToken);
        _statusTracker?.SetEnrolled(identity.DeviceId, identity.ServerUrl);
        ApplyRemoteConfiguration(response.Configuration);

        _logger.LogInformation("Agente registrado com sucesso. DeviceId={DeviceId}, TenantId={TenantId}", identity.DeviceId, identity.TenantId);
        return identity;
    }

    public async Task<AgentHeartbeatResponse?> SendHeartbeatAsync(AgentIdentity identity, CancellationToken cancellationToken = default)
    {
        try
        {
            var stats = await _storage.GetStatsAsync(cancellationToken);
            var request = new AgentHeartbeatRequest
            {
                DeviceId = identity.DeviceId,
                AgentVersion = _options.AgentVersion,
                ConfigVersion = _currentConfigVersion,
                SentAtUtc = DateTimeOffset.UtcNow,
                UptimeSeconds = Environment.TickCount64 / 1000,
                OfflineQueueDepth = stats.TotalPending,
                CpuUsagePercent = _lastCpuPercent,
                MemoryUsagePercent = _lastMemoryPercent
            };

            var response = await _transport.SendHeartbeatAsync(identity, request, cancellationToken);
            MarkSyncSuccess();
            _statusTracker?.SetEnrolled(identity.DeviceId, identity.ServerUrl ?? _options.ServerUrl);
            _statusTracker?.SetHeartbeat(DateTimeOffset.UtcNow);

            if (response.ConfigurationChanged)
            {
                await SyncConfigurationAsync(identity, cancellationToken);
            }

            if (response.RequestImmediateInventory)
            {
                await CollectAndEnqueueInventoryAsync(identity, "ServerRequested", includeSoftware: true, cancellationToken);
            }

            if (response.RequestDiagnostics)
            {
                await SendDiagnosticsAsync(identity, cancellationToken);
            }

            if (response.PendingUpdate is not null &&
                !string.Equals(response.PendingUpdate.Version, _options.AgentVersion, StringComparison.OrdinalIgnoreCase))
            {
                await VerifyPendingUpdateAsync(identity, response.PendingUpdate, cancellationToken);
            }

            return response;
        }
        catch (Exception ex)
        {
            RecordError($"Heartbeat falhou: {ex.Message}");
            _logger.LogWarning(ex, "Falha ao enviar heartbeat.");
            return null;
        }
    }

    public async Task CollectAndEnqueueSensorsAsync(
        AgentIdentity identity,
        Func<ISensorProvider, bool>? filter = null,
        CancellationToken cancellationToken = default)
    {
        var descriptors = new List<SensorDescriptorDto>();
        var readings = new List<SensorReadingDto>();

        foreach (var provider in _sensorProviders)
        {
            if (filter is not null && !filter(provider))
            {
                continue;
            }

            try
            {
                var result = await provider.CollectAsync(cancellationToken);
                descriptors.AddRange(result.Descriptors);
                readings.AddRange(result.Readings);

                UpdateHeartbeatSnapshotFromReadings(result);
            }
            catch (Exception ex)
            {
                RecordError($"Coleta de sensores '{provider.ProviderName}' falhou: {ex.Message}");
                _logger.LogWarning(ex, "Erro no provider de sensores {Provider}", provider.ProviderName);
            }
        }

        if (readings.Count == 0)
        {
            return;
        }

        var batch = new TelemetryBatchRequest
        {
            DeviceId = identity.DeviceId,
            BatchId = Guid.NewGuid(),
            SentAtUtc = DateTimeOffset.UtcNow,
            Descriptors = descriptors,
            Readings = readings
        };

        var json = JsonSerializer.Serialize(batch, JsonOptions);
        await _storage.EnqueueAsync(QueueItemKind.Telemetry, batch.BatchId, json, cancellationToken);
    }

    public async Task CollectAndEnqueueInventoryAsync(
        AgentIdentity identity,
        string reason,
        bool includeSoftware,
        CancellationToken cancellationToken = default)
    {
        var hw = await _inventoryCollector.CollectAsync(cancellationToken);
        IReadOnlyList<SoftwareItemDto> software = Array.Empty<SoftwareItemDto>();
        if (includeSoftware)
        {
            var swResult = await _softwareCollector.CollectAsync(cancellationToken);
            software = swResult.Items;
        }

        SecurityPostureDto? security = null;
        try { security = await _securityCollector.CollectAsync(cancellationToken); }
        catch (Exception ex) { RecordError($"Postura de segurança falhou: {ex.Message}"); }

        IReadOnlyList<ServerRoleStatusDto> serverRoles = Array.Empty<ServerRoleStatusDto>();
        try { serverRoles = await _serverRoleCollector.CollectAsync(cancellationToken); }
        catch (Exception ex) { RecordError($"Server roles falhou: {ex.Message}"); }

        var backupJobs = new List<BackupJobStatusDto>();
        foreach (var adapter in _backupAdapters)
        {
            try
            {
                var jobs = await adapter.CollectAsync(cancellationToken);
                backupJobs.AddRange(jobs);
            }
            catch (Exception ex)
            {
                RecordError($"Backup adapter '{adapter.ProviderName}' falhou: {ex.Message}");
            }
        }

        var snapshot = new InventorySnapshotRequest
        {
            DeviceId = identity.DeviceId,
            SnapshotId = Guid.NewGuid(),
            CollectedAtUtc = DateTimeOffset.UtcNow,
            CollectionReason = reason,
            Hostname = hw.Hostname,
            DomainOrWorkgroup = hw.DomainOrWorkgroup,
            OperatingSystem = hw.OperatingSystem,
            OsVersion = hw.OsVersion,
            OsBuild = hw.OsBuild,
            Manufacturer = hw.Manufacturer,
            Model = hw.Model,
            SerialNumber = hw.SerialNumber,
            BiosVersion = hw.BiosVersion,
            PrimaryIpAddress = hw.PrimaryIpAddress,
            PrimaryMacAddress = hw.PrimaryMacAddress,
            HardwareComponents = hw.Components,
            SoftwareItems = software,
            SecurityPosture = security,
            ServerRoles = serverRoles,
            BackupJobs = backupJobs
        };

        var json = JsonSerializer.Serialize(snapshot, JsonOptions);
        await _storage.EnqueueAsync(QueueItemKind.Inventory, snapshot.SnapshotId, json, cancellationToken);
    }

    public async Task CollectAndEnqueueEventsAsync(AgentIdentity identity, CancellationToken cancellationToken = default)
    {
        var bookmarks = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
        foreach (var channel in new[] { "System", "Application" })
        {
            var raw = await _storage.GetStateAsync(BookmarkPrefix + channel, cancellationToken);
            if (long.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var id))
            {
                bookmarks[channel] = id;
            }
        }

        var result = await _eventCollector.CollectAsync(bookmarks, cancellationToken);

        foreach (var kv in result.UpdatedBookmarks)
        {
            await _storage.SetStateAsync(BookmarkPrefix + kv.Key, kv.Value.ToString(CultureInfo.InvariantCulture), cancellationToken);
        }

        if (result.Events.Count == 0)
        {
            return;
        }

        var batch = new EventsBatchRequest
        {
            DeviceId = identity.DeviceId,
            BatchId = Guid.NewGuid(),
            SentAtUtc = DateTimeOffset.UtcNow,
            Events = result.Events
        };

        var json = JsonSerializer.Serialize(batch, JsonOptions);
        await _storage.EnqueueAsync(QueueItemKind.Events, batch.BatchId, json, cancellationToken);
    }

    public async Task CollectAndEnqueueDiskHealthAsync(AgentIdentity identity, CancellationToken cancellationToken = default)
    {
        try
        {
            var disks = await _diskHealthCollector.CollectDiskHealthAsync(cancellationToken);
            if (disks.Count == 0)
            {
                return;
            }

            var batch = new DiskHealthBatchRequest
            {
                BatchId = Guid.NewGuid(),
                CollectedAtUtc = DateTimeOffset.UtcNow,
                Disks = disks.ToList()
            };

            var json = JsonSerializer.Serialize(batch, JsonOptions);
            await _storage.EnqueueAsync(QueueItemKind.DiskHealth, batch.BatchId, json, cancellationToken);
        }
        catch (Exception ex)
        {
            RecordError($"Coleta de saúde de discos falhou: {ex.Message}");
            _logger.LogWarning(ex, "Falha ao coletar saúde de discos (SMART/NVMe/BitLocker).");
        }
    }

    public async Task CollectAndEnqueueProcessesAsync(AgentIdentity identity, CancellationToken cancellationToken = default)
    {
        try
        {
            var batch = await _processCollector.CollectProcessesAsync(cancellationToken);
            if (batch.Processes.Count == 0)
            {
                return;
            }

            var json = JsonSerializer.Serialize(batch, JsonOptions);
            await _storage.EnqueueAsync(QueueItemKind.Processes, batch.BatchId, json, cancellationToken);
        }
        catch (Exception ex)
        {
            RecordError($"Coleta de processos falhou: {ex.Message}");
            _logger.LogWarning(ex, "Falha ao coletar processos em execução.");
        }
    }

    public async Task<int> FlushOfflineQueueAsync(AgentIdentity identity, CancellationToken cancellationToken = default)
    {
        var delivered = 0;
        var items = await _storage.DequeueBatchAsync(_options.MaxBatchSize, cancellationToken);

        foreach (var item in items)
        {
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                switch (item.Kind)
                {
                    case QueueItemKind.Events:
                        var eventsBatch = JsonSerializer.Deserialize<EventsBatchRequest>(item.PayloadJson, JsonOptions);
                        if (eventsBatch is not null)
                        {
                            await _transport.SendEventsAsync(identity, eventsBatch, cancellationToken);
                        }
                        break;

                    case QueueItemKind.Inventory:
                        var inv = JsonSerializer.Deserialize<InventorySnapshotRequest>(item.PayloadJson, JsonOptions);
                        if (inv is not null)
                        {
                            await _transport.SendInventoryAsync(identity, inv, cancellationToken);
                        }
                        break;

                    case QueueItemKind.Telemetry:
                        var tel = JsonSerializer.Deserialize<TelemetryBatchRequest>(item.PayloadJson, JsonOptions);
                        if (tel is not null)
                        {
                            await _transport.SendTelemetryAsync(identity, tel, cancellationToken);
                        }
                        break;

                    case QueueItemKind.Diagnostics:
                        var diag = JsonSerializer.Deserialize<AgentDiagnosticsRequest>(item.PayloadJson, JsonOptions);
                        if (diag is not null)
                        {
                            await _transport.SendDiagnosticsAsync(identity, diag, cancellationToken);
                        }
                        break;

                    case QueueItemKind.DiskHealth:
                        var diskHealth = JsonSerializer.Deserialize<DiskHealthBatchRequest>(item.PayloadJson, JsonOptions);
                        if (diskHealth is not null)
                        {
                            await _transport.SendDiskHealthAsync(diskHealth, identity, cancellationToken);
                        }
                        break;

                    case QueueItemKind.Processes:
                        var processes = JsonSerializer.Deserialize<ProcessSnapshotBatchRequest>(item.PayloadJson, JsonOptions);
                        if (processes is not null)
                        {
                            await _transport.SendProcessesAsync(processes, identity, cancellationToken);
                        }
                        break;
                }

                await _storage.MarkDeliveredAsync(item.Id, cancellationToken);
                delivered++;
                MarkSyncSuccess();
            }
            catch (Exception ex)
            {
                _consecutiveSyncFailures++;
                var backoffSeconds = Math.Min(3600, (int)Math.Pow(2, Math.Min(10, item.Attempts + 1)) * 5);
                await _storage.MarkFailedAsync(item.Id, DateTimeOffset.UtcNow.AddSeconds(backoffSeconds), cancellationToken);
                RecordError($"Falha ao enviar item {item.Kind} (BatchId={item.BatchId}): {ex.Message}");
                _logger.LogWarning(ex, "Falha ao drenar item {Id} ({Kind}) da fila offline.", item.Id, item.Kind);
                break; // Evita tempestade de requisições se servidor estiver offline
            }
        }

        return delivered;
    }

    public async Task SyncConfigurationAsync(AgentIdentity identity, CancellationToken cancellationToken = default)
    {
        try
        {
            var config = await _transport.GetConfigurationAsync(identity, cancellationToken);
            ApplyRemoteConfiguration(config);
            MarkSyncSuccess();
        }
        catch (Exception ex)
        {
            RecordError($"Sync de configuração falhou: {ex.Message}");
            _logger.LogWarning(ex, "Falha ao sincronizar configuração remota.");
        }
    }

    public async Task SendDiagnosticsAsync(AgentIdentity identity, CancellationToken cancellationToken = default)
    {
        try
        {
            var stats = await _storage.GetStatsAsync(cancellationToken);
            using var proc = Process.GetCurrentProcess();

            var request = new AgentDiagnosticsRequest
            {
                DeviceId = identity.DeviceId,
                CollectedAtUtc = DateTimeOffset.UtcNow,
                AgentVersion = _options.AgentVersion,
                AgentUptimeSeconds = (long)(DateTimeOffset.UtcNow - _startedAtUtc).TotalSeconds,
                ProcessCpuPercent = 0,
                ProcessMemoryMb = proc.WorkingSet64 / (1024 * 1024),
                PendingTelemetryItems = stats.PendingTelemetry,
                PendingEventItems = stats.PendingEvents,
                PendingInventorySnapshots = stats.PendingInventory,
                OfflineDatabaseSizeKb = stats.DatabaseSizeBytes / 1024,
                LastSuccessfulSyncUtc = _lastSuccessfulSyncUtc,
                ConsecutiveSyncFailures = _consecutiveSyncFailures,
                RecentErrors = _recentErrors.ToList()
            };

            await _transport.SendDiagnosticsAsync(identity, request, cancellationToken);
            MarkSyncSuccess();
        }
        catch (Exception ex)
        {
            RecordError($"Envio de diagnóstico falhou: {ex.Message}");
            _logger.LogWarning(ex, "Falha ao enviar diagnóstico do agente.");
        }
    }

    public async Task RunSingleCycleAsync(string? serverUrlOverride, CancellationToken cancellationToken = default)
    {
        if (!string.IsNullOrWhiteSpace(serverUrlOverride))
        {
            _options.ServerUrl = serverUrlOverride.TrimEnd('/');
        }

        var identity = await EnsureEnrolledAsync(cancellationToken)
            ?? throw new InvalidOperationException("Agente não está registrado (enrolled). Execute primeiro com '--enroll --server <url> --token <token>'.");

        _logger.LogInformation("Executando ciclo único completo (--run-once) para DeviceId={DeviceId}...", identity.DeviceId);

        await CollectAndEnqueueSensorsAsync(identity, filter: null, cancellationToken);
        await CollectAndEnqueueInventoryAsync(identity, "RunOnce", includeSoftware: true, cancellationToken);
        await CollectAndEnqueueDiskHealthAsync(identity, cancellationToken);
        await CollectAndEnqueueProcessesAsync(identity, cancellationToken);
        await CollectAndEnqueueEventsAsync(identity, cancellationToken);
        await SendHeartbeatAsync(identity, cancellationToken);
        var delivered = await FlushOfflineQueueAsync(identity, cancellationToken);

        _logger.LogInformation("Ciclo --run-once finalizado. Lotes entregues ao servidor: {Delivered}", delivered);
    }

    private async Task VerifyPendingUpdateAsync(AgentIdentity identity, AgentUpdateManifestDto manifest, CancellationToken cancellationToken)
    {
        var verification = await _updaterService.DownloadAndVerifyAsync(manifest, cancellationToken);
        await _transport.SendUpdateStatusAsync(identity, new AgentUpdateStatusRequest
        {
            DeviceId = identity.DeviceId,
            CurrentVersion = _options.AgentVersion,
            TargetVersion = manifest.Version,
            Status = verification.IsValid ? "VerifiedAndStaged" : "VerificationFailed",
            Message = verification.IsValid
                ? $"Pacote validado via SHA-256 ({verification.ComputedSha256}) em staging aguardando janela de manutenção."
                : verification.FailureReason
        }, cancellationToken);
    }

    private async Task TryConsumeBootstrapFileAsync(CancellationToken cancellationToken)
    {
        // 1. Formato nativo seguro gerado pelo MSI via WiX <IniFile> (bootstrap.ini)
        var bootstrapIniPath = Path.Combine(_options.DataDirectory, BootstrapIniFileName);
        if (File.Exists(bootstrapIniPath))
        {
            try
            {
                var content = await File.ReadAllTextAsync(bootstrapIniPath, cancellationToken);
                var (serverUrl, enrollmentToken) = ParseBootstrapIni(content);
                if (!string.IsNullOrWhiteSpace(serverUrl))
                {
                    _options.ServerUrl = serverUrl.TrimEnd('/');
                }
                if (!string.IsNullOrWhiteSpace(enrollmentToken))
                {
                    _options.EnrollmentToken = enrollmentToken.Trim();
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Falha ao ler arquivo de bootstrap INI em {Path}.", bootstrapIniPath);
            }
            finally
            {
                // Remove imediatamente o arquivo de bootstrap para nunca manter token em disco
                try { File.Delete(bootstrapIniPath); }
                catch (Exception ex) { _logger.LogWarning(ex, "Não foi possível remover arquivo de bootstrap {Path}.", bootstrapIniPath); }
            }
        }

        // 2. Compatibilidade com bootstrap.pending.json (também removido imediatamente após consumo)
        var bootstrapJsonPath = Path.Combine(_options.DataDirectory, BootstrapJsonFileName);
        if (File.Exists(bootstrapJsonPath))
        {
            try
            {
                var json = await File.ReadAllTextAsync(bootstrapJsonPath, cancellationToken);
                var bootstrap = JsonSerializer.Deserialize<BootstrapPayload>(json, JsonOptions);
                if (bootstrap is not null)
                {
                    if (!string.IsNullOrWhiteSpace(bootstrap.ServerUrl))
                    {
                        _options.ServerUrl = bootstrap.ServerUrl.TrimEnd('/');
                    }
                    if (!string.IsNullOrWhiteSpace(bootstrap.EnrollmentToken))
                    {
                        _options.EnrollmentToken = bootstrap.EnrollmentToken.Trim();
                    }
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Falha ao ler arquivo de bootstrap JSON em {Path}.", bootstrapJsonPath);
            }
            finally
            {
                try { File.Delete(bootstrapJsonPath); }
                catch (Exception ex) { _logger.LogWarning(ex, "Não foi possível remover arquivo de bootstrap {Path}.", bootstrapJsonPath); }
            }
        }
    }

    public static (string? ServerUrl, string? EnrollmentToken) ParseBootstrapIni(string content)
    {
        string? serverUrl = null;
        string? enrollmentToken = null;
        var inBootstrapSection = false;

        using var reader = new StringReader(content);
        string? rawLine;
        while ((rawLine = reader.ReadLine()) is not null)
        {
            var line = rawLine.Trim();
            if (line.Length == 0 || line.StartsWith(';') || line.StartsWith('#'))
            {
                continue;
            }

            if (line.StartsWith('[') && line.EndsWith(']'))
            {
                var sectionName = line[1..^1].Trim();
                inBootstrapSection = sectionName.Equals("Bootstrap", StringComparison.OrdinalIgnoreCase);
                continue;
            }

            if (!inBootstrapSection)
            {
                continue;
            }

            var separatorIdx = line.IndexOf('=');
            if (separatorIdx <= 0)
            {
                continue;
            }

            var key = line[..separatorIdx].Trim();
            var value = line[(separatorIdx + 1)..].Trim();

            if (key.Equals("ServerUrl", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(value))
            {
                serverUrl = value;
            }
            else if (key.Equals("EnrollmentToken", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(value))
            {
                enrollmentToken = value;
            }
        }

        return (serverUrl, enrollmentToken);
    }

    private void ApplyRemoteConfiguration(AgentConfigurationResponse config)
    {
        _currentConfigVersion = config.ConfigVersion;
        _options.ApplyProfileDefaults(config.Profile);

        if (config.Intervals.HeartbeatSeconds > 0) _options.HeartbeatIntervalSeconds = config.Intervals.HeartbeatSeconds;
        if (config.Intervals.TelemetryCollectSeconds > 0) _options.SensorCollectionIntervalSeconds = config.Intervals.TelemetryCollectSeconds;
        if (config.Intervals.TelemetryFlushSeconds > 0) _options.FlushQueueIntervalSeconds = config.Intervals.TelemetryFlushSeconds;
        if (config.Intervals.InventoryMinutes > 0) _options.HardwareInventoryIntervalMinutes = config.Intervals.InventoryMinutes;
        if (config.Intervals.EventsFlushSeconds > 0) _options.EventLogIntervalSeconds = config.Intervals.EventsFlushSeconds;
        if (config.Intervals.ConfigSyncMinutes > 0) _options.ConfigSyncIntervalMinutes = config.Intervals.ConfigSyncMinutes;
        if (config.Intervals.DiagnosticsMinutes > 0) _options.DiagnosticsIntervalMinutes = config.Intervals.DiagnosticsMinutes;
        if (config.MaxBatchSize > 0) _options.MaxBatchSize = config.MaxBatchSize;

        _usbStorageBlocked = config.UsbStorageBlocked;
        if (config.UsbUnlockDurationMinutes > 0) _usbUnlockDurationMinutes = config.UsbUnlockDurationMinutes;
        _hasUsbPassword = config.HasUsbPassword;

        EnforceUsbStoragePolicy();
    }

    public void EnforceUsbStoragePolicy()
    {
        if (_usbUnlockedUntilUtc.HasValue && DateTimeOffset.UtcNow < _usbUnlockedUntilUtc.Value)
        {
            return;
        }

        if (_usbUnlockedUntilUtc.HasValue && DateTimeOffset.UtcNow >= _usbUnlockedUntilUtc.Value)
        {
            _usbUnlockedUntilUtc = null;
        }

        var (success, error) = UsbStoragePolicyManager.ApplyUsbStoragePolicy(_usbStorageBlocked);
        if (!success)
        {
            _logger.LogWarning("Falha ao aplicar política USB Storage (blocked={Blocked}): {Error}", _usbStorageBlocked, error);
        }
    }

    private void UpdateHeartbeatSnapshotFromReadings(SensorCollectionResult result)
    {
        var descriptorsByKey = result.Descriptors.ToDictionary(d => d.SensorKey, StringComparer.OrdinalIgnoreCase);
        foreach (var reading in result.Readings)
        {
            if (!reading.NumericValue.HasValue || reading.AvailabilityState != SensorAvailabilityState.Available)
                continue;

            if (!descriptorsByKey.TryGetValue(reading.SensorKey, out var desc))
                continue;

            if (desc.Category == SensorCategory.Cpu && desc.SensorType == SensorType.Load &&
                desc.Name.Contains("Total", StringComparison.OrdinalIgnoreCase))
            {
                _lastCpuPercent = reading.NumericValue.Value;
            }
            else if (desc.Category == SensorCategory.Memory && desc.SensorType == SensorType.Percentage &&
                     desc.Name.Contains("Committed", StringComparison.OrdinalIgnoreCase))
            {
                _lastMemoryPercent = reading.NumericValue.Value;
            }
        }
    }

    private void MarkSyncSuccess()
    {
        _lastSuccessfulSyncUtc = DateTimeOffset.UtcNow;
        _consecutiveSyncFailures = 0;
    }

    private void RecordError(string message)
    {
        if (_recentErrors.Count >= 20)
        {
            _recentErrors.Dequeue();
        }
        _recentErrors.Enqueue($"{DateTimeOffset.UtcNow:O} - {message}");
    }

    private sealed record BootstrapPayload(string? ServerUrl, string? EnrollmentToken);

    private static readonly HttpClient RmmHttpClient = new()
    {
        Timeout = TimeSpan.FromSeconds(30)
    };

    public async Task PollAndExecuteRmmCommandsAsync(AgentIdentity identity, CancellationToken cancellationToken = default)
    {
        try
        {
            var baseUrl = (identity.ServerUrl ?? _options.ServerUrl ?? string.Empty).TrimEnd('/');
            if (string.IsNullOrWhiteSpace(baseUrl) || string.IsNullOrWhiteSpace(identity.Credential))
            {
                return;
            }

            using var req = new HttpRequestMessage(HttpMethod.Get, $"{baseUrl}/api/v1/agents/commands/pending");
            req.Headers.Add("X-Agent-Id", identity.DeviceId.ToString());
            req.Headers.Add("X-Agent-Credential", identity.Credential);

            using var resp = await RmmHttpClient.SendAsync(req, cancellationToken);
            if (!resp.IsSuccessStatusCode)
            {
                return;
            }

            var commands = await resp.Content.ReadFromJsonAsync<List<RemoteCommandDispatchDto>>(JsonOptions, cancellationToken);
            if (commands is null || commands.Count == 0)
            {
                return;
            }

            foreach (var cmd in commands)
            {
                cancellationToken.ThrowIfCancellationRequested();
                try
                {
                    _logger.LogInformation("Executando comando RMM {CommandId} ({CommandType}).", cmd.CommandId, cmd.CommandType);
                    var result = await RmmCommandExecutor.ExecuteAsync(
                        cmd,
                        cancellationToken,
                        agentId: identity.DeviceId.ToString(),
                        agentCredential: identity.Credential);

                    using var postReq = new HttpRequestMessage(
                        HttpMethod.Post,
                        $"{baseUrl}/api/v1/agents/commands/{cmd.CommandId}/result")
                    {
                        Content = JsonContent.Create(result, options: JsonOptions)
                    };
                    postReq.Headers.Add("X-Agent-Id", identity.DeviceId.ToString());
                    postReq.Headers.Add("X-Agent-Credential", identity.Credential);

                    using var postResp = await RmmHttpClient.SendAsync(postReq, cancellationToken);
                    if (!postResp.IsSuccessStatusCode)
                    {
                        _logger.LogWarning("Falha ao enviar resultado do comando RMM {CommandId}: HTTP {StatusCode}.",
                            cmd.CommandId, (int)postResp.StatusCode);
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Erro ao executar/reportar comando RMM {CommandId} ({CommandType}).",
                        cmd.CommandId, cmd.CommandType);
                }
            }
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            // Encerramento normal do serviço
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Falha no polling de comandos RMM pendentes.");
        }
    }

    public async Task CollectAndSendLocalUsersAsync(AgentIdentity identity, CancellationToken cancellationToken = default)
    {
        try
        {
            var baseUrl = (identity.ServerUrl ?? _options.ServerUrl ?? string.Empty).TrimEnd('/');
            if (string.IsNullOrWhiteSpace(baseUrl) || string.IsNullOrWhiteSpace(identity.Credential))
            {
                return;
            }

            var users = await Task.Run(WindowsLocalUsersCollector.Collect, cancellationToken);
            var payload = new
            {
                deviceId = identity.DeviceId,
                collectedAtUtc = DateTimeOffset.UtcNow,
                users
            };

            using var req = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl}/api/v1/agents/local-users")
            {
                Content = JsonContent.Create(payload, options: JsonOptions)
            };
            req.Headers.Add("X-Agent-Id", identity.DeviceId.ToString());
            req.Headers.Add("X-Agent-Credential", identity.Credential);

            using var resp = await RmmHttpClient.SendAsync(req, cancellationToken);
            if (!resp.IsSuccessStatusCode)
            {
                _logger.LogWarning("Falha ao enviar usuários locais: HTTP {StatusCode}.", (int)resp.StatusCode);
            }
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            // Encerramento normal do serviço
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Falha ao coletar/enviar usuários locais do Windows.");
        }
    }
}
