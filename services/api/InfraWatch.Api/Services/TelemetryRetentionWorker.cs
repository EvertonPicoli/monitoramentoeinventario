using System.Globalization;
using InfraWatch.Api.Configuration;
using InfraWatch.Api.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace InfraWatch.Api.Services;

/// <summary>
/// Worker automático de retenção de telemetria para evitar crescimento descontrolado
/// do banco de dados em ambientes SQLite (dev/single-node) e PostgreSQL (produção).
/// </summary>
public sealed class TelemetryRetentionWorker : BackgroundService
{
    private const int BatchSize = 50_000;
    private const int MaxDeviceEventsPerDevice = 500;
    private const int ResolvedAlertStatus = 3;

    private static readonly TimeSpan InitialDelay = TimeSpan.FromMinutes(2);
    private static readonly TimeSpan RunInterval = TimeSpan.FromMinutes(30);
    private static readonly TimeSpan BatchPause = TimeSpan.FromMilliseconds(100);

    private readonly IServiceScopeFactory _scopeFactory;
    private readonly IOptions<RetentionOptions> _retentionOptions;
    private readonly ILogger<TelemetryRetentionWorker> _logger;

    public TelemetryRetentionWorker(
        IServiceScopeFactory scopeFactory,
        IOptions<RetentionOptions> retentionOptions,
        ILogger<TelemetryRetentionWorker> logger)
    {
        _scopeFactory = scopeFactory;
        _retentionOptions = retentionOptions;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _logger.LogInformation(
            "TelemetryRetentionWorker iniciado. Primeira execução em {InitialDelayMinutes} min e depois a cada {IntervalMinutes} min.",
            InitialDelay.TotalMinutes,
            RunInterval.TotalMinutes);

        try
        {
            await Task.Delay(InitialDelay, stoppingToken);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            return;
        }

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await RunRetentionCycleAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Erro inesperado durante o ciclo de retenção de telemetria. O worker continuará no próximo ciclo.");
            }

            try
            {
                await Task.Delay(RunInterval, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
        }

        _logger.LogInformation("TelemetryRetentionWorker finalizado.");
    }

    private async Task RunRetentionCycleAsync(CancellationToken cancellationToken)
    {
        using var scope = _scopeFactory.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<InfraWatchDbContext>();

        if (db.Database.IsSqlite())
        {
            await RunSqliteRetentionAsync(db, cancellationToken);
        }
        else if (db.Database.IsNpgsql())
        {
            await RunPostgresRetentionAsync(db, cancellationToken);
        }
        else
        {
            _logger.LogWarning(
                "TelemetryRetentionWorker ignorou o ciclo: provedor de banco '{ProviderName}' não possui rotina específica de retenção.",
                db.Database.ProviderName);
        }
    }

    private async Task RunSqliteRetentionAsync(InfraWatchDbContext db, CancellationToken cancellationToken)
    {
        var nowUtc = DateTimeOffset.UtcNow;
        var sensorCutoffIso = nowUtc.AddHours(-24).ToString("O", CultureInfo.InvariantCulture);
        var alertCutoffIso = nowUtc.AddDays(-7).ToString("O", CultureInfo.InvariantCulture);

        var totalSensorsDeleted = 0L;
        while (!cancellationToken.IsCancellationRequested)
        {
            var deleted = await db.Database.ExecuteSqlInterpolatedAsync(
                $"DELETE FROM SensorReadings WHERE Id IN (SELECT Id FROM SensorReadings WHERE CollectedAtUtc < {sensorCutoffIso} LIMIT {BatchSize})",
                cancellationToken);

            totalSensorsDeleted += deleted;
            if (deleted < BatchSize)
            {
                break;
            }

            await Task.Delay(BatchPause, cancellationToken);
        }

        var alertsDeleted = await db.Database.ExecuteSqlInterpolatedAsync(
            $"DELETE FROM AlertInstances WHERE Status = {ResolvedAlertStatus} AND COALESCE(ResolvedAtUtc, UpdatedAtUtc) < {alertCutoffIso}",
            cancellationToken);

        var eventsDeleted = await db.Database.ExecuteSqlInterpolatedAsync(
            $"""
            DELETE FROM DeviceEvents
            WHERE Id IN (
                SELECT Id FROM (
                    SELECT Id,
                           ROW_NUMBER() OVER (PARTITION BY DeviceId ORDER BY CreatedAtUtc DESC, Id DESC) AS rn
                    FROM DeviceEvents
                )
                WHERE rn > {MaxDeviceEventsPerDevice}
            )
            """,
            cancellationToken);

        _logger.LogInformation(
            "Retenção SQLite concluída: {SensorReadingsDeleted} SensorReadings (>24h), {AlertInstancesDeleted} AlertInstances resolvidos (>7d) e {DeviceEventsDeleted} DeviceEvents excedentes (máx {MaxPerDevice}/dispositivo) removidos.",
            totalSensorsDeleted,
            alertsDeleted,
            eventsDeleted,
            MaxDeviceEventsPerDevice);
    }

    private async Task RunPostgresRetentionAsync(InfraWatchDbContext db, CancellationToken cancellationToken)
    {
        var configuredRawDays = _retentionOptions.Value.RawDays;
        var retentionDays = configuredRawDays > 0 ? configuredRawDays : 7;
        var sensorCutoffUtc = DateTimeOffset.UtcNow.AddDays(-retentionDays);

        var totalSensorsDeleted = 0L;
        while (!cancellationToken.IsCancellationRequested)
        {
            var deleted = await db.Database.ExecuteSqlInterpolatedAsync(
                $"""
                DELETE FROM "SensorReadings"
                WHERE "Id" IN (
                    SELECT "Id"
                    FROM "SensorReadings"
                    WHERE "CollectedAtUtc" < {sensorCutoffUtc}
                    LIMIT {BatchSize}
                )
                """,
                cancellationToken);

            totalSensorsDeleted += deleted;
            if (deleted < BatchSize)
            {
                break;
            }

            await Task.Delay(BatchPause, cancellationToken);
        }

        _logger.LogInformation(
            "Retenção PostgreSQL concluída: {SensorReadingsDeleted} SensorReadings (>{RetentionDays}d) removidos.",
            totalSensorsDeleted,
            retentionDays);
    }
}
