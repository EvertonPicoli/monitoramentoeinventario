using System.Collections.Concurrent;

namespace InfraWatch.Api.Services;

public sealed record ConnectedRemoteAgent(
    string ConnectionId,
    Guid DeviceId,
    Guid TenantId,
    Guid CompanyId,
    string Hostname,
    DateTimeOffset ConnectedAtUtc);

public sealed class ActiveRemoteSession
{
    private long _framesRelayed;
    private long _inputEventsRelayed;

    public required Guid SessionId { get; init; }
    public required Guid DeviceId { get; init; }
    public required Guid TenantId { get; init; }
    public required Guid CompanyId { get; init; }
    public required string DeviceHostname { get; init; }
    public required string TechnicianConnectionId { get; init; }
    public required string AgentConnectionId { get; init; }
    public required Guid InitiatedByUserId { get; init; }
    public required string InitiatedByUserName { get; init; }
    public required DateTimeOffset StartedAtUtc { get; init; }

    public long FramesRelayed => Interlocked.Read(ref _framesRelayed);
    public long InputEventsRelayed => Interlocked.Read(ref _inputEventsRelayed);

    public long IncrementFramesRelayed() => Interlocked.Increment(ref _framesRelayed);
    public long IncrementInputEventsRelayed() => Interlocked.Increment(ref _inputEventsRelayed);
}

public interface IRemoteSessionRegistry
{
    void RegisterAgent(ConnectedRemoteAgent agent);
    bool TryUnregisterAgentByConnection(string connectionId, out ConnectedRemoteAgent? removedAgent);
    bool TryGetAgent(Guid deviceId, out ConnectedRemoteAgent? agent);
    IReadOnlyList<ConnectedRemoteAgent> GetOnlineAgents(Guid? tenantId, Guid? companyId, bool bypassTenantFilter);

    bool TryAddSession(ActiveRemoteSession session);
    bool TryGetSession(Guid sessionId, out ActiveRemoteSession? session);
    bool TryRemoveSession(Guid sessionId, out ActiveRemoteSession? removedSession);
    IReadOnlyList<ActiveRemoteSession> RemoveSessionsByConnection(string connectionId);
    int CountActiveSessionsForDevice(Guid deviceId);
}

public sealed class RemoteSessionRegistry : IRemoteSessionRegistry
{
    private readonly ConcurrentDictionary<Guid, ConnectedRemoteAgent> _agentsByDeviceId = new();
    private readonly ConcurrentDictionary<string, Guid> _deviceIdByConnectionId = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<Guid, ActiveRemoteSession> _sessionsById = new();

    public void RegisterAgent(ConnectedRemoteAgent agent)
    {
        if (_agentsByDeviceId.TryGetValue(agent.DeviceId, out var previous) &&
            !string.Equals(previous.ConnectionId, agent.ConnectionId, StringComparison.Ordinal))
        {
            _deviceIdByConnectionId.TryRemove(previous.ConnectionId, out _);
        }

        _agentsByDeviceId[agent.DeviceId] = agent;
        _deviceIdByConnectionId[agent.ConnectionId] = agent.DeviceId;
    }

    public bool TryUnregisterAgentByConnection(string connectionId, out ConnectedRemoteAgent? removedAgent)
    {
        removedAgent = null;
        if (!_deviceIdByConnectionId.TryRemove(connectionId, out var deviceId))
            return false;

        if (_agentsByDeviceId.TryGetValue(deviceId, out var current) &&
            string.Equals(current.ConnectionId, connectionId, StringComparison.Ordinal))
        {
            if (_agentsByDeviceId.TryRemove(new KeyValuePair<Guid, ConnectedRemoteAgent>(deviceId, current)))
            {
                removedAgent = current;
                return true;
            }
        }

        return false;
    }

    public bool TryGetAgent(Guid deviceId, out ConnectedRemoteAgent? agent)
    {
        return _agentsByDeviceId.TryGetValue(deviceId, out agent);
    }

    public IReadOnlyList<ConnectedRemoteAgent> GetOnlineAgents(Guid? tenantId, Guid? companyId, bool bypassTenantFilter)
    {
        var query = _agentsByDeviceId.Values.AsEnumerable();

        if (!bypassTenantFilter)
        {
            if (!tenantId.HasValue)
                return Array.Empty<ConnectedRemoteAgent>();

            query = query.Where(a => a.TenantId == tenantId.Value);
        }

        if (companyId.HasValue)
        {
            query = query.Where(a => a.CompanyId == companyId.Value);
        }

        return query.ToList();
    }

    public bool TryAddSession(ActiveRemoteSession session)
    {
        return _sessionsById.TryAdd(session.SessionId, session);
    }

    public bool TryGetSession(Guid sessionId, out ActiveRemoteSession? session)
    {
        return _sessionsById.TryGetValue(sessionId, out session);
    }

    public bool TryRemoveSession(Guid sessionId, out ActiveRemoteSession? removedSession)
    {
        return _sessionsById.TryRemove(sessionId, out removedSession);
    }

    public IReadOnlyList<ActiveRemoteSession> RemoveSessionsByConnection(string connectionId)
    {
        var removed = new List<ActiveRemoteSession>();
        foreach (var kvp in _sessionsById)
        {
            var session = kvp.Value;
            if (string.Equals(session.TechnicianConnectionId, connectionId, StringComparison.Ordinal) ||
                string.Equals(session.AgentConnectionId, connectionId, StringComparison.Ordinal))
            {
                if (_sessionsById.TryRemove(kvp.Key, out var actualRemoved))
                {
                    removed.Add(actualRemoved);
                }
            }
        }

        return removed;
    }

    public int CountActiveSessionsForDevice(Guid deviceId)
    {
        var count = 0;
        foreach (var session in _sessionsById.Values)
        {
            if (session.DeviceId == deviceId)
                count++;
        }

        return count;
    }
}
