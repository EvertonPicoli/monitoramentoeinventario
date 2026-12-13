using InfraWatch.Api;
using InfraWatch.Api.Data;
using InfraWatch.Worker.Workers;

var builder = Host.CreateApplicationBuilder(args);

builder.Services.AddInfraWatchCore(builder.Configuration, builder.Environment);
builder.Services.AddSignalR();

builder.Services.AddHostedService<OfflineDetectionWorker>();
builder.Services.AddHostedService<TelemetryAggregationWorker>();
builder.Services.AddHostedService<TelemetryRetentionWorker>();
builder.Services.AddHostedService<DiagnosticAndHealthWorker>();
builder.Services.AddHostedService<NotificationDispatchWorker>();

var host = builder.Build();

if (builder.Configuration.GetValue("Database:AutoInitialize", true))
{
    await DbInitializer.InitializeAsync(host.Services);
}

await host.RunAsync();
