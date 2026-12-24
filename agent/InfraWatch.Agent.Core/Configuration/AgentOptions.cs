using InfraWatch.Contracts.Enums;

namespace InfraWatch.Agent.Core.Configuration;

public sealed class AgentOptions
{
    public const string SectionName = "InfraWatchAgent";

    public string ServerUrl { get; set; } = "https://localhost:5001";
    public string ApiBasePath { get; set; } = "/api/v1/agents";
    public string? EnrollmentToken { get; set; }
    public MonitoringProfile MonitoringProfile { get; set; } = MonitoringProfile.Standard;

    // Intervalos configuráveis (sobrescritos pelo perfil ou pelo servidor)
    public int HeartbeatIntervalSeconds { get; set; } = 30;
    public int SensorCollectionIntervalSeconds { get; set; } = 30;
    public int PerformanceCollectionIntervalSeconds { get; set; } = 15;
    public int FlushQueueIntervalSeconds { get; set; } = 30;
    public int HardwareInventoryIntervalMinutes { get; set; } = 360;
    public int SoftwareInventoryIntervalMinutes { get; set; } = 720;
    public int EventLogIntervalSeconds { get; set; } = 60;
    public int SecurityPostureIntervalMinutes { get; set; } = 120;
    public int ServerRolesIntervalMinutes { get; set; } = 60;
    public int BackupStatusIntervalMinutes { get; set; } = 60;
    public int ConfigSyncIntervalMinutes { get; set; } = 15;
    public int DiagnosticsIntervalMinutes { get; set; } = 30;
    public int DiskHealthIntervalMinutes { get; set; } = 5;
    public int ProcessCollectionIntervalSeconds { get; set; } = 30;

    // Armazenamento offline (SQLite)
    public int MaxOfflineStorageMb { get; set; } = 100;
    public int RetentionHours { get; set; } = 72;
    public int MaxBatchSize { get; set; } = 100;
    public string DataDirectory { get; set; } = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
        "InfraWatch",
        "Agent");

    // Transporte e Segurança
    public bool AllowInsecureTlsForLocalDev { get; set; } = false;
    public int HttpTimeoutSeconds { get; set; } = 30;
    public int MaxRetryAttempts { get; set; } = 4;
    public string[] AllowedUpdateHosts { get; set; } = Array.Empty<string>();
    public string AgentVersion { get; set; } = "1.0.39";

    public void ApplyProfileDefaults(MonitoringProfile profile)
    {
        MonitoringProfile = profile;
        switch (profile)
        {
            case MonitoringProfile.Eco:
                HeartbeatIntervalSeconds = 60;
                SensorCollectionIntervalSeconds = 60;
                PerformanceCollectionIntervalSeconds = 30;
                FlushQueueIntervalSeconds = 60;
                HardwareInventoryIntervalMinutes = 720;
                SoftwareInventoryIntervalMinutes = 1440;
                EventLogIntervalSeconds = 120;
                break;

            case MonitoringProfile.Intensive:
                HeartbeatIntervalSeconds = 15;
                SensorCollectionIntervalSeconds = 10;
                PerformanceCollectionIntervalSeconds = 5;
                FlushQueueIntervalSeconds = 15;
                HardwareInventoryIntervalMinutes = 180;
                SoftwareInventoryIntervalMinutes = 360;
                EventLogIntervalSeconds = 30;
                break;

            case MonitoringProfile.Server:
                HeartbeatIntervalSeconds = 20;
                SensorCollectionIntervalSeconds = 15;
                PerformanceCollectionIntervalSeconds = 10;
                FlushQueueIntervalSeconds = 20;
                HardwareInventoryIntervalMinutes = 240;
                SoftwareInventoryIntervalMinutes = 480;
                EventLogIntervalSeconds = 30;
                ServerRolesIntervalMinutes = 15;
                BackupStatusIntervalMinutes = 30;
                break;

            case MonitoringProfile.Standard:
            default:
                HeartbeatIntervalSeconds = 30;
                SensorCollectionIntervalSeconds = 30;
                PerformanceCollectionIntervalSeconds = 15;
                FlushQueueIntervalSeconds = 30;
                HardwareInventoryIntervalMinutes = 360;
                SoftwareInventoryIntervalMinutes = 720;
                EventLogIntervalSeconds = 60;
                break;
        }
    }
}
