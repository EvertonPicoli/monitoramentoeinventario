using InfraWatch.Api.Configuration;
using InfraWatch.Api.Data;
using InfraWatch.Api.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace InfraWatch.Worker.Workers;

public sealed class DiagnosticAndHealthWorker(
    IServiceScopeFactory scopeFactory,
    IOptions<WorkerOptions> options,
    ILogger<DiagnosticAndHealthWorker> logger) : BackgroundService
{
    private readonly WorkerOptions _options = options.Value;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var interval = TimeSpan.FromMinutes(Math.Max(5, _options.DiagnosticIntervalMinutes));
        using var timer = new PeriodicTimer(interval);

        while (!stoppingToken.IsCancellationRequested && await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                using var scope = scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<InfraWatchDbContext>();
                var tenantContext = scope.ServiceProvider.GetRequiredService<ITenantContext>();
                var diagnosticService = scope.ServiceProvider.GetRequiredService<DiagnosticAndHealthService>();

                using (tenantContext.BeginBypassScope())
                {
                    var devices = await db.Devices.ToListAsync(stoppingToken);
                    foreach (var device in devices)
                    {
                        using (tenantContext.BeginTenantScope(device.TenantId))
                        {
                            await diagnosticService.EvaluateDeviceAsync(device, stoppingToken);
                        }
                    }

                    if (devices.Count > 0)
                    {
                        logger.LogInformation("Avaliação periódica de saúde e diagnóstico concluída para {Count} equipamento(s).", devices.Count);
                    }
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Erro no ciclo periódico de diagnóstico e saúde.");
            }
        }
    }
}
