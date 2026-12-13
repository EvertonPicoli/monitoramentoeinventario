using InfraWatch.Api.Configuration;
using InfraWatch.Api.Data;
using InfraWatch.Api.Services;
using Microsoft.Extensions.Options;

namespace InfraWatch.Worker.Workers;

public sealed class NotificationDispatchWorker(
    IServiceScopeFactory scopeFactory,
    IOptions<WorkerOptions> options,
    ILogger<NotificationDispatchWorker> logger) : BackgroundService
{
    private readonly WorkerOptions _options = options.Value;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var interval = TimeSpan.FromSeconds(Math.Max(5, _options.NotificationIntervalSeconds));
        using var timer = new PeriodicTimer(interval);

        while (!stoppingToken.IsCancellationRequested && await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                using var scope = scopeFactory.CreateScope();
                var tenantContext = scope.ServiceProvider.GetRequiredService<ITenantContext>();
                var notificationService = scope.ServiceProvider.GetRequiredService<NotificationService>();

                using (tenantContext.BeginBypassScope())
                {
                    var sent = await notificationService.ProcessPendingDeliveriesAsync(stoppingToken);
                    if (sent > 0)
                    {
                        logger.LogInformation("Fila de notificações processada: {Count} entrega(s).", sent);
                    }
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Erro no processamento da fila de notificações.");
            }
        }
    }
}
