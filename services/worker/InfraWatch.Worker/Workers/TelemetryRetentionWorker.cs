using InfraWatch.Api.Configuration;
using InfraWatch.Api.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace InfraWatch.Worker.Workers;

/// <summary>
/// Aplica política de retenção de telemetria preservando integralmente o inventário patrimonial,
/// aprovações, versões oficiais e logs de auditoria.
/// </summary>
public sealed class TelemetryRetentionWorker(
    IServiceScopeFactory scopeFactory,
    IOptions<RetentionOptions> retentionOptions,
    ILogger<TelemetryRetentionWorker> logger) : BackgroundService
{
    private readonly RetentionOptions _retention = retentionOptions.Value;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(6));

        while (!stoppingToken.IsCancellationRequested && await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                using var scope = scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<InfraWatchDbContext>();
                var tenantContext = scope.ServiceProvider.GetRequiredService<ITenantContext>();

                using (tenantContext.BeginBypassScope())
                {
                    var now = DateTimeOffset.UtcNow;
                    var rawCutoff = now.AddDays(-Math.Max(1, _retention.RawDays));
                    var fiveMinCutoff = now.AddDays(-Math.Max(7, _retention.FiveMinDays));
                    var hourlyCutoff = now.AddDays(-Math.Max(30, _retention.HourlyDays));
                    var batchCutoff = now.AddDays(-7);

                    var deletedRaw = await db.SensorReadings
                        .Where(r => r.CollectedAtUtc < rawCutoff)
                        .ExecuteDeleteAsync(stoppingToken);

                    var deleted5m = await db.SensorAggregates
                        .Where(a => a.Granularity == "5m" && a.BucketStartUtc < fiveMinCutoff)
                        .ExecuteDeleteAsync(stoppingToken);

                    var deleted1h = await db.SensorAggregates
                        .Where(a => a.Granularity == "1h" && a.BucketStartUtc < hourlyCutoff)
                        .ExecuteDeleteAsync(stoppingToken);

                    var deletedHeartbeats = await db.DeviceHeartbeats
                        .Where(h => h.ReceivedAtUtc < rawCutoff)
                        .ExecuteDeleteAsync(stoppingToken);

                    var deletedBatches = await db.ProcessedBatches
                        .Where(b => b.ProcessedAtUtc < batchCutoff)
                        .ExecuteDeleteAsync(stoppingToken);

                    logger.LogInformation(
                        "Retenção de telemetria concluída: Raw={Raw}, 5m={FiveMin}, 1h={Hourly}, Heartbeats={Hb}, Batches={Batches}. Inventário patrimonial preservado.",
                        deletedRaw, deleted5m, deleted1h, deletedHeartbeats, deletedBatches);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Erro ao executar política de retenção de telemetria.");
            }
        }
    }
}
