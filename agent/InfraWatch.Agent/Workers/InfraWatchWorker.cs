using System.Runtime.Versioning;
using InfraWatch.Agent.Core.Configuration;
using InfraWatch.Agent.Core.Models;
using InfraWatch.Agent.Services;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace InfraWatch.Agent.Workers;

[SupportedOSPlatform("windows")]
public sealed class InfraWatchWorker : BackgroundService
{
    private readonly AgentOrchestrationService _orchestrator;
    private readonly AgentOptions _options;
    private readonly ILogger<InfraWatchWorker> _logger;

    public InfraWatchWorker(
        AgentOrchestrationService orchestrator,
        IOptions<AgentOptions> options,
        ILogger<InfraWatchWorker> logger)
    {
        _orchestrator = orchestrator;
        _options = options.Value;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _logger.LogInformation("InfraWatch Agent Worker iniciando (Versão={Version}, Perfil={Profile})...",
            _options.AgentVersion, _options.MonitoringProfile);

        AgentIdentity? identity = null;
        while (!stoppingToken.IsCancellationRequested && identity is null)
        {
            try
            {
                identity = await _orchestrator.EnsureEnrolledAsync(stoppingToken);
                if (identity is null)
                {
                    _logger.LogWarning("Agente aguardando enrollment. Configure ServerUrl/EnrollmentToken ou execute com --enroll.");
                    await Task.Delay(TimeSpan.FromSeconds(30), stoppingToken);
                }
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Erro durante inicialização/enrollment. Nova tentativa em 30s.");
                await Task.Delay(TimeSpan.FromSeconds(30), stoppingToken);
            }
        }

        if (identity is null)
        {
            return;
        }

        // Inventário inicial e saúde de discos logo após subir o serviço
        try
        {
            await _orchestrator.CollectAndEnqueueInventoryAsync(identity, "ServiceStartup", includeSoftware: true, stoppingToken);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Falha na coleta inicial de inventário.");
        }

        try
        {
            await _orchestrator.CollectAndEnqueueDiskHealthAsync(identity, stoppingToken);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Falha na coleta inicial de saúde de discos.");
        }

        try
        {
            await _orchestrator.CollectAndEnqueueProcessesAsync(identity, stoppingToken);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Falha na coleta inicial de processos em execução.");
        }

        try
        {
            await _orchestrator.CollectAndSendLocalUsersAsync(identity, stoppingToken);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Falha na coleta inicial de usuários locais.");
        }

        // Timers independentes por tipo de coleta
        var loops = new[]
        {
            RunPeriodicLoopAsync("Heartbeat", () => TimeSpan.FromSeconds(Math.Max(10, _options.HeartbeatIntervalSeconds)),
                ct => _orchestrator.SendHeartbeatAsync(identity, ct), stoppingToken),

            RunPeriodicLoopAsync("HardwareSensors", () => TimeSpan.FromSeconds(Math.Max(5, _options.SensorCollectionIntervalSeconds)),
                ct => _orchestrator.CollectAndEnqueueSensorsAsync(identity, p => p.ProviderName == "LibreHardwareMonitor", ct), stoppingToken),

            RunPeriodicLoopAsync("PerformanceCounters", () => TimeSpan.FromSeconds(Math.Max(5, _options.PerformanceCollectionIntervalSeconds)),
                ct => _orchestrator.CollectAndEnqueueSensorsAsync(identity, p => p.ProviderName == "WindowsPerformanceCounters", ct), stoppingToken),

            RunPeriodicLoopAsync("OfflineQueueFlush", () => TimeSpan.FromSeconds(Math.Max(5, _options.FlushQueueIntervalSeconds)),
                ct => _orchestrator.FlushOfflineQueueAsync(identity, ct), stoppingToken),

            RunPeriodicLoopAsync("EventLog", () => TimeSpan.FromSeconds(Math.Max(15, _options.EventLogIntervalSeconds)),
                ct => _orchestrator.CollectAndEnqueueEventsAsync(identity, ct), stoppingToken),

            RunPeriodicLoopAsync("HardwareAndSecurityInventory", () => TimeSpan.FromMinutes(Math.Max(15, _options.HardwareInventoryIntervalMinutes)),
                ct => _orchestrator.CollectAndEnqueueInventoryAsync(identity, "ScheduledHardware", includeSoftware: false, ct), stoppingToken),

            RunPeriodicLoopAsync("FullSoftwareInventory", () => TimeSpan.FromMinutes(Math.Max(30, _options.SoftwareInventoryIntervalMinutes)),
                ct => _orchestrator.CollectAndEnqueueInventoryAsync(identity, "ScheduledFull", includeSoftware: true, ct), stoppingToken),

            RunPeriodicLoopAsync("ConfigSync", () => TimeSpan.FromMinutes(Math.Max(5, _options.ConfigSyncIntervalMinutes)),
                ct => _orchestrator.SyncConfigurationAsync(identity, ct), stoppingToken),

            RunPeriodicLoopAsync("Diagnostics", () => TimeSpan.FromMinutes(Math.Max(10, _options.DiagnosticsIntervalMinutes)),
                ct => _orchestrator.SendDiagnosticsAsync(identity, ct), stoppingToken),

            RunPeriodicLoopAsync("DiskHealth", () => TimeSpan.FromMinutes(Math.Max(1, _options.DiskHealthIntervalMinutes)),
                ct => _orchestrator.CollectAndEnqueueDiskHealthAsync(identity, ct), stoppingToken),

            RunPeriodicLoopAsync("Processes", () => TimeSpan.FromSeconds(Math.Max(10, _options.ProcessCollectionIntervalSeconds)),
                ct => _orchestrator.CollectAndEnqueueProcessesAsync(identity, ct), stoppingToken),

            RunPeriodicLoopAsync("RmmCommands", () => TimeSpan.FromSeconds(10),
                ct => _orchestrator.PollAndExecuteRmmCommandsAsync(identity, ct), stoppingToken),

            RunPeriodicLoopAsync("LocalUsers", () => TimeSpan.FromMinutes(5),
                ct => _orchestrator.CollectAndSendLocalUsersAsync(identity, ct), stoppingToken)
        };

        await Task.WhenAll(loops);
    }

    private async Task RunPeriodicLoopAsync(
        string name,
        Func<TimeSpan> intervalProvider,
        Func<CancellationToken, Task> action,
        CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await action(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Erro no loop periódico '{LoopName}'.", name);
            }

            try
            {
                await Task.Delay(intervalProvider(), stoppingToken);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }
}
