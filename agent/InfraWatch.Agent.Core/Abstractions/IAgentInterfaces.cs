using InfraWatch.Agent.Core.Models;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Processes;
using InfraWatch.Contracts.Storage;
using InfraWatch.Contracts.Tickets;

namespace InfraWatch.Agent.Core.Abstractions;

public interface ISensorProvider : IDisposable
{
    string ProviderName { get; }
    Task<SensorCollectionResult> CollectAsync(CancellationToken cancellationToken = default);
}

public interface IInventoryCollector
{
    Task<HardwareInventoryResult> CollectAsync(CancellationToken cancellationToken = default);
}

public interface ISoftwareInventoryCollector
{
    Task<SoftwareInventoryResult> CollectAsync(CancellationToken cancellationToken = default);
}

public interface IEventCollector
{
    Task<EventCollectionResult> CollectAsync(
        IReadOnlyDictionary<string, long> bookmarks,
        CancellationToken cancellationToken = default);
}

public interface ISecurityCollector
{
    Task<SecurityPostureDto> CollectAsync(CancellationToken cancellationToken = default);
}

public interface IServerRoleCollector
{
    Task<IReadOnlyList<ServerRoleStatusDto>> CollectAsync(CancellationToken cancellationToken = default);
}

public interface IBackupAdapter
{
    string ProviderName { get; }
    Task<IReadOnlyList<BackupJobStatusDto>> CollectAsync(CancellationToken cancellationToken = default);
}

public interface IDiskHealthCollector
{
    Task<IReadOnlyList<DiskHealthSnapshotDto>> CollectDiskHealthAsync(CancellationToken cancellationToken = default);
}

public interface IProcessCollector
{
    Task<ProcessSnapshotBatchRequest> CollectProcessesAsync(CancellationToken cancellationToken = default);
}

public interface IAgentStorage : IDisposable
{
    Task InitializeAsync(CancellationToken cancellationToken = default);
    Task EnqueueAsync(QueueItemKind kind, Guid batchId, string payloadJson, CancellationToken cancellationToken = default);
    Task<IReadOnlyList<QueuedItem>> DequeueBatchAsync(int maxCount, CancellationToken cancellationToken = default);
    Task MarkDeliveredAsync(long itemId, CancellationToken cancellationToken = default);
    Task MarkFailedAsync(long itemId, DateTimeOffset nextRetryUtc, CancellationToken cancellationToken = default);
    Task<int> EnforceLimitsAsync(CancellationToken cancellationToken = default);
    Task<QueueStats> GetStatsAsync(CancellationToken cancellationToken = default);
    Task<string?> GetStateAsync(string key, CancellationToken cancellationToken = default);
    Task SetStateAsync(string key, string value, CancellationToken cancellationToken = default);
}

public interface ICredentialStore
{
    Task<AgentIdentity?> LoadAsync(CancellationToken cancellationToken = default);
    Task SaveAsync(AgentIdentity identity, CancellationToken cancellationToken = default);
    Task ClearAsync(CancellationToken cancellationToken = default);
}

public interface IAgentStatusTracker
{
    void SetEnrolled(Guid deviceId, string? serverUrl);
    void SetNotEnrolled(string? serverUrl);
    void SetHeartbeat(DateTimeOffset heartbeatUtc);
    void SetRemoteConnected(bool connected);
    AgentPublicStatus GetSnapshot();
}

public interface IAgentTransport
{
    Task<AgentEnrollResponse> EnrollAsync(AgentEnrollRequest request, CancellationToken cancellationToken = default);
    Task<AgentHeartbeatResponse> SendHeartbeatAsync(AgentIdentity identity, AgentHeartbeatRequest request, CancellationToken cancellationToken = default);
    Task SendTelemetryAsync(AgentIdentity identity, TelemetryBatchRequest request, CancellationToken cancellationToken = default);
    Task SendInventoryAsync(AgentIdentity identity, InventorySnapshotRequest request, CancellationToken cancellationToken = default);
    Task SendEventsAsync(AgentIdentity identity, EventsBatchRequest request, CancellationToken cancellationToken = default);
    Task<AgentConfigurationResponse> GetConfigurationAsync(AgentIdentity identity, CancellationToken cancellationToken = default);
    Task SendDiagnosticsAsync(AgentIdentity identity, AgentDiagnosticsRequest request, CancellationToken cancellationToken = default);
    Task SendDiskHealthAsync(DiskHealthBatchRequest request, AgentIdentity identity, CancellationToken cancellationToken = default);
    Task SendProcessesAsync(ProcessSnapshotBatchRequest request, AgentIdentity identity, CancellationToken cancellationToken = default);
    Task SendUpdateStatusAsync(AgentIdentity identity, AgentUpdateStatusRequest request, CancellationToken cancellationToken = default);
    Task<SupportTicketDetailDto> OpenSupportTicketAsync(AgentIdentity identity, OpenSupportTicketRequest request, CancellationToken cancellationToken = default);
    Task<SupportTicketDetailDto?> GetActiveSupportTicketAsync(AgentIdentity identity, CancellationToken cancellationToken = default);
    Task<SupportTicketDetailDto> GetSupportTicketDetailAsync(AgentIdentity identity, Guid ticketId, CancellationToken cancellationToken = default);
    Task<SupportTicketMessageDto> SendSupportTicketMessageAsync(AgentIdentity identity, Guid ticketId, SendTicketMessageRequest request, CancellationToken cancellationToken = default);
    Task<bool> CheckConnectivityAsync(CancellationToken cancellationToken = default);
}
