using System.ComponentModel.DataAnnotations;
using InfraWatch.Contracts.Processes;

namespace InfraWatch.Api.Domain.Entities;

public sealed class DeviceProcessSnapshot : TenantEntityBase
{
    public Guid DeviceId { get; set; }
    public Guid CompanyId { get; set; }
    public int TotalProcessCount { get; set; }
    public double TotalCpuPercent { get; set; }
    public long TotalMemoryBytes { get; set; }
    public string ProcessesJson { get; set; } = "[]";
    public string ConnectionsJson { get; set; } = "[]";
    public DateTimeOffset CollectedAtUtc { get; set; }

    public Device? Device { get; set; }
}

public sealed class VirusTotalHashCache : EntityBase
{
    [MaxLength(128)]
    public string Sha256 { get; set; } = string.Empty;

    public VirusTotalVerdict Verdict { get; set; } = VirusTotalVerdict.NotFound;
    public int MaliciousCount { get; set; }
    public int SuspiciousCount { get; set; }
    public int HarmlessCount { get; set; }
    public int UndetectedCount { get; set; }
    public int TotalEngines { get; set; }

    [MaxLength(200)]
    public string? ThreatLabel { get; set; }

    [MaxLength(500)]
    public string? VirusTotalUrl { get; set; }

    public DateTimeOffset CheckedAtUtc { get; set; } = DateTimeOffset.UtcNow;
}
