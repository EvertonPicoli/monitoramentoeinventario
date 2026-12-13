namespace InfraWatch.Agent.Core.Models;

/// <summary>
/// Snapshot público e não-sensível do estado operacional do agente, persistido em status.json
/// com permissão de leitura para usuários padrão (para exibição na bandeja do sistema).
/// Nunca deve conter credenciais, tokens ou segredos.
/// </summary>
public sealed record AgentPublicStatus
{
    public bool Enrolled { get; init; }
    public Guid? DeviceId { get; init; }
    public string? ServerUrl { get; init; }
    public DateTimeOffset? LastHeartbeatUtc { get; init; }
    public bool RemoteConnected { get; init; }
    public DateTimeOffset UpdatedAtUtc { get; init; } = DateTimeOffset.UtcNow;
}
