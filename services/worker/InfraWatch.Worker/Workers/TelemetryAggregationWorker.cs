using InfraWatch.Api.Configuration;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace InfraWatch.Worker.Workers;

public sealed class TelemetryAggregationWorker(
    IServiceScopeFactory scopeFactory,
    IOptions<WorkerOptions> options,
    ILogger<TelemetryAggregationWorker> logger) : BackgroundService
{
    private readonly WorkerOptions _options = options.Value;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var interval = TimeSpan.FromMinutes(Math.Max(1, _options.AggregationIntervalMinutes));
        using var timer = new PeriodicTimer(interval);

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
                    await AggregateWindowAsync(db, "5m", TimeSpan.FromMinutes(5), now.AddMinutes(-30), stoppingToken);
                    await AggregateWindowAsync(db, "1h", TimeSpan.FromHours(1), now.AddHours(-3), stoppingToken);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Erro na agregação de séries temporais (5m/1h).");
            }
        }
    }

    private async Task AggregateWindowAsync(
        InfraWatchDbContext db,
        string granularity,
        TimeSpan bucketSize,
        DateTimeOffset fromUtc,
        CancellationToken ct)
    {
        var readings = await db.SensorReadings
            .Where(r => r.CollectedAtUtc >= fromUtc && r.NumericValue != null)
            .Select(r => new { r.TenantId, r.DeviceId, r.SensorId, r.CollectedAtUtc, Value = r.NumericValue!.Value })
            .ToListAsync(ct);

        if (readings.Count == 0) return;

        var grouped = readings.GroupBy(r => new
        {
            r.TenantId,
            r.DeviceId,
            r.SensorId,
            Bucket = TruncateToBucket(r.CollectedAtUtc, bucketSize)
        });

        var upserted = 0;
        foreach (var g in grouped)
        {
            var existing = await db.SensorAggregates.FirstOrDefaultAsync(a =>
                a.TenantId == g.Key.TenantId &&
                a.SensorId == g.Key.SensorId &&
                a.Granularity == granularity &&
                a.BucketStartUtc == g.Key.Bucket, ct);

            var min = g.Min(x => x.Value);
            var max = g.Max(x => x.Value);
            var avg = g.Average(x => x.Value);
            var count = g.Count();

            if (existing is null)
            {
                db.SensorAggregates.Add(new SensorAggregate
                {
                    TenantId = g.Key.TenantId,
                    DeviceId = g.Key.DeviceId,
                    SensorId = g.Key.SensorId,
                    Granularity = granularity,
                    BucketStartUtc = g.Key.Bucket,
                    MinValue = min,
                    MaxValue = max,
                    AvgValue = avg,
                    SampleCount = count
                });
            }
            else
            {
                existing.MinValue = min;
                existing.MaxValue = max;
                existing.AvgValue = avg;
                existing.SampleCount = count;
            }

            upserted++;
        }

        if (upserted > 0)
        {
            await db.SaveChangesAsync(ct);
            logger.LogInformation("Agregação {Granularity}: {Count} buckets atualizados.", granularity, upserted);
        }
    }

    private static DateTimeOffset TruncateToBucket(DateTimeOffset dt, TimeSpan bucket)
    {
        var utc = dt.ToUniversalTime();
        var ticks = utc.Ticks - (utc.Ticks % bucket.Ticks);
        return new DateTimeOffset(ticks, TimeSpan.Zero);
    }
}
