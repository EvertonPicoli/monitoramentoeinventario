using System.Runtime.Versioning;
using InfraWatch.Agent.Collectors.Backup;
using InfraWatch.Agent.Collectors.Events;
using InfraWatch.Agent.Collectors.Inventory;
using InfraWatch.Agent.Collectors.Security;
using InfraWatch.Agent.Collectors.Sensors;
using InfraWatch.Agent.Collectors.Server;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Agent.Core.Configuration;
using InfraWatch.Agent.Diagnostics;
using InfraWatch.Agent.Services;
using InfraWatch.Agent.Storage.Credentials;
using InfraWatch.Agent.Storage.Queue;
using InfraWatch.Agent.Transport.Http;
using InfraWatch.Agent.Transport.Update;
using InfraWatch.Agent.Workers;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;

[assembly: SupportedOSPlatform("windows")]

namespace InfraWatch.Agent;

public static class Program
{
    public static async Task<int> Main(string[] args)
    {
        var cli = CliArguments.Parse(args);
        var isCliMode = cli.Diagnose || cli.Enroll || cli.RunOnce;

        var builder = Host.CreateApplicationBuilder(args);

        if (!isCliMode)
        {
            builder.Services.AddWindowsService(options =>
            {
                options.ServiceName = "InfraWatch Agent";
            });
        }

        builder.Services.Configure<AgentOptions>(builder.Configuration.GetSection(AgentOptions.SectionName));
        if (!string.IsNullOrWhiteSpace(cli.ServerUrl))
        {
            builder.Services.PostConfigure<AgentOptions>(o => o.ServerUrl = cli.ServerUrl.TrimEnd('/'));
        }
        if (cli.AllowInsecureTls)
        {
            builder.Services.PostConfigure<AgentOptions>(o => o.AllowInsecureTlsForLocalDev = true);
        }

        // Sensores e coletores
        builder.Services.AddSingleton<ISensorProvider, LibreHardwareMonitorProvider>();
        builder.Services.AddSingleton<ISensorProvider, PerformanceCounterSensorProvider>();
        builder.Services.AddSingleton<IInventoryCollector, WmiInventoryCollector>();
        builder.Services.AddSingleton<ISoftwareInventoryCollector, RegistrySoftwareInventoryCollector>();
        builder.Services.AddSingleton<IEventCollector, WindowsEventLogCollector>();
        builder.Services.AddSingleton<ISecurityCollector, WindowsSecurityCollector>();
        builder.Services.AddSingleton<IServerRoleCollector, WindowsServerRoleCollector>();
        builder.Services.AddSingleton<IBackupAdapter, IperiusBackupAdapter>();

        // Storage SQLite & Credenciais DPAPI
        builder.Services.AddSingleton<IAgentStorage, SqliteOfflineQueue>();
        builder.Services.AddSingleton<ICredentialStore, DpapiCredentialStore>();

        // Transporte HTTP + Updater
        builder.Services.AddHttpClient<IAgentTransport, HttpAgentTransport>((sp, client) =>
        {
            var opts = sp.GetRequiredService<IOptions<AgentOptions>>().Value;
            client.Timeout = TimeSpan.FromSeconds(Math.Max(5, opts.HttpTimeoutSeconds));
            client.DefaultRequestHeaders.UserAgent.ParseAdd($"InfraWatch-Agent/{opts.AgentVersion}");
        }).ConfigurePrimaryHttpMessageHandler(sp =>
        {
            var opts = sp.GetRequiredService<IOptions<AgentOptions>>().Value;
            return HttpAgentTransport.CreateSecureHandler(opts);
        });

        builder.Services.AddHttpClient<AgentUpdaterService>((sp, client) =>
        {
            var opts = sp.GetRequiredService<IOptions<AgentOptions>>().Value;
            client.Timeout = TimeSpan.FromMinutes(5);
            client.DefaultRequestHeaders.UserAgent.ParseAdd($"InfraWatch-Agent/{opts.AgentVersion}");
        }).ConfigurePrimaryHttpMessageHandler(sp =>
        {
            var opts = sp.GetRequiredService<IOptions<AgentOptions>>().Value;
            return HttpAgentTransport.CreateSecureHandler(opts, allowAutoRedirect: false);
        });

        // Orquestração e Diagnóstico
        builder.Services.AddSingleton<AgentOrchestrationService>();
        builder.Services.AddSingleton<LocalDiagnosticsRunner>();

        if (!isCliMode)
        {
            builder.Services.AddHostedService<InfraWatchWorker>();
        }

        using var host = builder.Build();

        try
        {
            if (cli.Diagnose)
            {
                var runner = host.Services.GetRequiredService<LocalDiagnosticsRunner>();
                var report = await runner.RunAsync();
                Console.WriteLine(cli.JsonOutput
                    ? LocalDiagnosticsRunner.FormatAsJson(report)
                    : LocalDiagnosticsRunner.FormatAsText(report));
                return 0;
            }

            if (cli.Enroll)
            {
                if (string.IsNullOrWhiteSpace(cli.ServerUrl) || string.IsNullOrWhiteSpace(cli.Token))
                {
                    Console.Error.WriteLine("Uso: InfraWatch.Agent --enroll --server <url> --token <token>");
                    return 2;
                }

                var orchestrator = host.Services.GetRequiredService<AgentOrchestrationService>();
                var identity = await orchestrator.EnrollAsync(cli.ServerUrl, cli.Token);
                Console.WriteLine($"Enrollment concluído com sucesso! DeviceId={identity.DeviceId}, TenantId={identity.TenantId}");
                return 0;
            }

            if (cli.RunOnce)
            {
                var orchestrator = host.Services.GetRequiredService<AgentOrchestrationService>();
                await orchestrator.RunSingleCycleAsync(cli.ServerUrl);
                Console.WriteLine("Ciclo único (--run-once) concluído com sucesso.");
                return 0;
            }

            await host.RunAsync();
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[InfraWatch.Agent] Erro fatal: {ex.Message}");
            return 1;
        }
    }

    private sealed class CliArguments
    {
        public bool Diagnose { get; private set; }
        public bool Enroll { get; private set; }
        public bool RunOnce { get; private set; }
        public bool JsonOutput { get; private set; }
        public bool AllowInsecureTls { get; private set; }
        public string? ServerUrl { get; private set; }
        public string? Token { get; private set; }

        public static CliArguments Parse(string[] args)
        {
            var result = new CliArguments();
            for (var i = 0; i < args.Length; i++)
            {
                var arg = args[i];
                switch (arg.ToLowerInvariant())
                {
                    case "--diagnose":
                        result.Diagnose = true;
                        break;
                    case "--enroll":
                        result.Enroll = true;
                        break;
                    case "--run-once":
                        result.RunOnce = true;
                        break;
                    case "--json":
                        result.JsonOutput = true;
                        break;
                    case "--allow-insecure-tls":
                        result.AllowInsecureTls = true;
                        break;
                    case "--server" when i + 1 < args.Length:
                        result.ServerUrl = args[++i];
                        break;
                    case "--token" when i + 1 < args.Length:
                        result.Token = args[++i];
                        break;
                }
            }
            return result;
        }
    }
}
