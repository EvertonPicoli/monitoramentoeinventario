using InfraWatch.Api.Configuration;
using InfraWatch.Api.Data;
using InfraWatch.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api;

public static class InfraWatchServiceCollectionExtensions
{
    public static IServiceCollection AddInfraWatchCore(
        this IServiceCollection services,
        IConfiguration configuration,
        IHostEnvironment environment)
    {
        services.Configure<DatabaseOptions>(configuration.GetSection(DatabaseOptions.SectionName));
        services.Configure<JwtOptions>(configuration.GetSection(JwtOptions.SectionName));
        services.Configure<RateLimitingOptions>(configuration.GetSection(RateLimitingOptions.SectionName));
        services.Configure<SmtpOptions>(configuration.GetSection(SmtpOptions.SectionName));
        services.Configure<WebhookOptions>(configuration.GetSection(WebhookOptions.SectionName));
        services.Configure<AiOptions>(configuration.GetSection(AiOptions.SectionName));
        services.Configure<ChangeDetectionOptions>(configuration.GetSection(ChangeDetectionOptions.SectionName));
        services.Configure<RetentionOptions>(configuration.GetSection(RetentionOptions.SectionName));
        services.Configure<WorkerOptions>(configuration.GetSection(WorkerOptions.SectionName));

        services.AddHttpContextAccessor();
        services.AddHttpClient("WebhookClient")
            .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
            {
                AllowAutoRedirect = false
            });
        services.AddHttpClient(EventAiAnalysisService.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(25);
        });
        services.AddHttpClient(VirusTotalScanService.HttpClientName, client =>
        {
            client.BaseAddress = new Uri("https://www.virustotal.com/api/v3/");
            client.Timeout = TimeSpan.FromSeconds(15);
        });
        services.AddHttpClient(VictoriaMetricsService.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(3);
        });

        services.AddScoped<ITenantContext, TenantContext>();

        var configuredProvider = configuration["Database:Provider"];
        var connectionString = configuration.GetConnectionString("DefaultConnection") ?? string.Empty;
        var isPostgresConnection = connectionString.Contains("Host=", StringComparison.OrdinalIgnoreCase) ||
                                   connectionString.Contains("Server=", StringComparison.OrdinalIgnoreCase);

        var usePostgres = string.Equals(configuredProvider, "PostgreSQL", StringComparison.OrdinalIgnoreCase) &&
                          (isPostgresConnection || !environment.IsDevelopment());

        if (usePostgres && string.IsNullOrWhiteSpace(connectionString))
        {
            throw new InvalidOperationException("ConnectionStrings:DefaultConnection é obrigatória quando Database:Provider=PostgreSQL.");
        }

        services.AddDbContext<InfraWatchDbContext>(options =>
        {
            if (usePostgres)
            {
                options.UseNpgsql(connectionString, npgsql =>
                {
                    npgsql.EnableRetryOnFailure(3);
                    npgsql.CommandTimeout(30);
                });
            }
            else
            {
                var sqliteConn = string.IsNullOrWhiteSpace(connectionString)
                    ? "Data Source=infrawatch-dev.db"
                    : connectionString;
                options.UseSqlite(sqliteConn);
            }
        });

        services.AddScoped<AuditService>();
        services.AddScoped<AuthService>();
        services.AddScoped<AgentAuthService>();
        services.AddScoped<NotificationService>();
        services.AddScoped<AlertEngineService>();
        services.AddScoped<HardwareChangeDetectionService>();
        services.AddScoped<InventoryApprovalService>();
        services.AddScoped<IAiDiagnosticProvider, SanitizedAiDiagnosticProvider>();
        services.AddScoped<DiagnosticAndHealthService>();
        services.AddScoped<AiLearningService>();
        services.AddScoped<ReportExportService>();
        services.AddScoped<VirusTotalScanService>();
        services.AddScoped<EventAiAnalysisService>();
        services.AddSingleton<VictoriaMetricsService>();
        services.AddSingleton<IRemoteSessionRegistry, RemoteSessionRegistry>();
        services.AddHostedService<TelemetryRetentionWorker>();

        return services;
    }
}
