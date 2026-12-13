using InfraWatch.Api.Configuration;
using InfraWatch.Api.Data;
using InfraWatch.Api.Services;
using InfraWatch.Contracts.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace InfraWatch.Worker.Workers;

public sealed class OfflineDetectionWorker(
    IServiceScopeFactory scopeFactory,
    IOptions<WorkerOptions> options,
    ILogger<OfflineDetectionWorker> logger) : BackgroundService
{
    private readonly WorkerOptions _options = options.Value;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var interval = TimeSpan.FromSeconds(Math.Max(15, _options.AlertEvalIntervalSeconds));
        using var timer = new PeriodicTimer(interval);

        while (!stoppingToken.IsCancellationRequested && await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                using var scope = scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<InfraWatchDbContext>();
                var tenantContext = scope.ServiceProvider.GetRequiredService<ITenantContext>();
                var alertEngine = scope.ServiceProvider.GetRequiredService<AlertEngineService>();

                using (tenantContext.BeginBypassScope())
                {
                    var now = DateTimeOffset.UtcNow;
                    var cutoff = now.AddSeconds(-Math.Max(60, _options.OfflineThresholdSeconds));

                    var staleDevices = await db.Devices
                        .Where(d => d.Status != DeviceStatus.Offline &&
                                    d.Status != DeviceStatus.PendingApproval &&
                                    d.LastSeenAtUtc != null &&
                                    d.LastSeenAtUtc < cutoff)
                        .ToListAsync(stoppingToken);

                    foreach (var device in staleDevices)
                    {
                        device.Status = DeviceStatus.Offline;
                        await db.SaveChangesAsync(stoppingToken);

                        using (tenantContext.BeginTenantScope(device.TenantId))
                        {
                            var duration = now - (device.LastSeenAtUtc ?? now);
                            await alertEngine.TriggerDeviceOfflineAlertAsync(device, duration, stoppingToken);
                        }
                    }

                    if (staleDevices.Count > 0)
                    {
                        logger.LogWarning("{Count} equipamento(s) marcados como Offline.", staleDevices.Count);
                    }
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Erro no ciclo de detecção de equipamentos offline.");
            }
        }
    }
}
