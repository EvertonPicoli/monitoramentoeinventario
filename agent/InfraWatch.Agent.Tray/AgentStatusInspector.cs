using System.Runtime.Versioning;
using System.ServiceProcess;
using InfraWatch.Agent.Core.Configuration;
using InfraWatch.Agent.Core.Models;
using InfraWatch.Agent.Storage.Status;

namespace InfraWatch.Agent.Tray;

public enum TrayVisualState
{
    Connected,
    AwaitingEnrollment,
    Stopped
}

public sealed record TrayAgentSnapshot
{
    public string MachineName { get; init; } = Environment.MachineName;
    public bool ServiceInstalled { get; init; }
    public ServiceControllerStatus? ServiceStatus { get; init; }
    public string ServiceStatusText { get; init; } = "Desconhecido";
    public bool IsEnrolled { get; init; }
    public Guid? DeviceId { get; init; }
    public string? ServerUrl { get; init; }
    public DateTimeOffset? LastHeartbeatUtc { get; init; }
    public bool RemoteConnected { get; init; }
    public TrayVisualState VisualState { get; init; } = TrayVisualState.Stopped;

    public string TooltipText => VisualState switch
    {
        TrayVisualState.Connected => "InfraWatch Enterprise Agent — Conectado",
        TrayVisualState.AwaitingEnrollment => "InfraWatch Enterprise Agent — Aguardando Cadastro",
        _ => "InfraWatch Enterprise Agent — Serviço Parado"
    };

    public string ShortStatusText => VisualState switch
    {
        TrayVisualState.Connected => "Conectado",
        TrayVisualState.AwaitingEnrollment => "Aguardando Cadastro",
        _ => ServiceInstalled ? "Serviço Parado" : "Serviço Não Instalado"
    };
}

[SupportedOSPlatform("windows")]
public static class AgentStatusInspector
{
    public const string ServiceName = "InfraWatch Agent";

    private static readonly string DefaultDataDirectory = new AgentOptions().DataDirectory;

    public static TrayAgentSnapshot Inspect(string? dataDirectoryOverride = null)
    {
        var dataDir = string.IsNullOrWhiteSpace(dataDirectoryOverride)
            ? DefaultDataDirectory
            : dataDirectoryOverride;

        var (serviceInstalled, serviceStatus, serviceStatusText) = QueryServiceState();

        AgentPublicStatus? publicStatus = AgentPublicStatusStore.TryRead(dataDir);

        var identityFileExists = false;
        try
        {
            identityFileExists = File.Exists(Path.Combine(dataDir, "agent.identity.dpapi"));
        }
        catch
        {
            // Sem permissão de acesso direto à pasta restrita — depende de status.json
        }

        var isEnrolled = (publicStatus?.Enrolled == true) || identityFileExists;
        var isRunning = serviceInstalled && serviceStatus == ServiceControllerStatus.Running;

        var visualState = !isRunning
            ? TrayVisualState.Stopped
            : isEnrolled
                ? TrayVisualState.Connected
                : TrayVisualState.AwaitingEnrollment;

        return new TrayAgentSnapshot
        {
            MachineName = Environment.MachineName,
            ServiceInstalled = serviceInstalled,
            ServiceStatus = serviceStatus,
            ServiceStatusText = serviceStatusText,
            IsEnrolled = isEnrolled,
            DeviceId = publicStatus?.DeviceId,
            ServerUrl = publicStatus?.ServerUrl,
            LastHeartbeatUtc = publicStatus?.LastHeartbeatUtc,
            RemoteConnected = publicStatus?.RemoteConnected ?? false,
            VisualState = visualState
        };
    }

    private static (bool Installed, ServiceControllerStatus? Status, string Text) QueryServiceState()
    {
        try
        {
            using var sc = new ServiceController(ServiceName);
            var status = sc.Status;
            var text = status switch
            {
                ServiceControllerStatus.Running => "Em execução",
                ServiceControllerStatus.Stopped => "Parado",
                ServiceControllerStatus.StartPending => "Iniciando...",
                ServiceControllerStatus.StopPending => "Parando...",
                ServiceControllerStatus.Paused => "Pausado",
                ServiceControllerStatus.ContinuePending => "Retomando...",
                ServiceControllerStatus.PausePending => "Pausando...",
                _ => status.ToString()
            };
            return (true, status, text);
        }
        catch (InvalidOperationException)
        {
            return (false, null, "Não instalado");
        }
        catch (Exception)
        {
            return (false, null, "Indisponível");
        }
    }
}
