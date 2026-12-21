using System.ComponentModel.DataAnnotations;

namespace InfraWatch.Api.Domain.Entities;

public sealed class Tenant : EntityBase
{
    [MaxLength(160)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(80)]
    public string Slug { get; set; } = string.Empty;

    public bool IsActive { get; set; } = true;

    [MaxLength(64)]
    public string Plan { get; set; } = "Enterprise";

    public ICollection<Company> Companies { get; set; } = new List<Company>();
}

public sealed class Company : TenantEntityBase
{
    [MaxLength(180)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(180)]
    public string? LegalName { get; set; }

    [MaxLength(32)]
    public string? TaxId { get; set; }

    [MaxLength(120)]
    public string? ContactEmail { get; set; }

    [MaxLength(40)]
    public string? ContactPhone { get; set; }

    public bool IsActive { get; set; } = true;

    public bool UsbStorageBlocked { get; set; }

    [MaxLength(256)]
    public string? UsbUnlockPasswordHash { get; set; }

    public int UsbUnlockDurationMinutes { get; set; } = 30;

    public DateTimeOffset? UsbPolicyUpdatedAtUtc { get; set; }

    public bool SiteBlockEnabled { get; set; }

    public string BlockedDomainsJson { get; set; } = "[]";

    public DateTimeOffset? SiteBlockUpdatedAtUtc { get; set; }

    public Tenant? Tenant { get; set; }
    public ICollection<Site> Sites { get; set; } = new List<Site>();
    public ICollection<Department> Departments { get; set; } = new List<Department>();
    public ICollection<DeviceGroup> DeviceGroups { get; set; } = new List<DeviceGroup>();
}

public sealed class Site : TenantEntityBase
{
    public Guid CompanyId { get; set; }

    [MaxLength(160)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(64)]
    public string? Code { get; set; }

    [MaxLength(256)]
    public string? Address { get; set; }

    [MaxLength(80)]
    public string? City { get; set; }

    [MaxLength(40)]
    public string? State { get; set; }

    [MaxLength(64)]
    public string TimeZone { get; set; } = "America/Sao_Paulo";

    public bool IsActive { get; set; } = true;

    public Company? Company { get; set; }
}

public sealed class Department : TenantEntityBase
{
    public Guid CompanyId { get; set; }
    public Guid? SiteId { get; set; }

    [MaxLength(160)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(120)]
    public string? CostCenter { get; set; }

    [MaxLength(160)]
    public string? ManagerName { get; set; }

    public Company? Company { get; set; }
    public Site? Site { get; set; }
}

public sealed class DeviceGroup : TenantEntityBase
{
    public Guid CompanyId { get; set; }

    [MaxLength(120)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(400)]
    public string? Description { get; set; }

    [MaxLength(32)]
    public string? ColorHex { get; set; }

    public Company? Company { get; set; }
}
