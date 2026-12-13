namespace InfraWatch.Agent.Core.Models;

public sealed record AgentIdentity
{
    public Guid AgentId { get; init; } = Guid.NewGuid();
    public Guid InstallationId { get; init; } = Guid.NewGuid();
    public Guid DeviceId { get; init; }
    public Guid TenantId { get; init; }
    public Guid? CompanyId { get; init; }
    public string Credential { get; init; } = string.Empty;
    public DateTimeOffset EnrolledAtUtc { get; init; } = DateTimeOffset.UtcNow;
    public string? ServerUrl { get; init; }

    public bool IsEnrolled =>
        DeviceId != Guid.Empty &&
        TenantId != Guid.Empty &&
        !string.IsNullOrWhiteSpace(Credential);
}
