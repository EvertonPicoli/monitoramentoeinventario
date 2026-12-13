using System.ComponentModel.DataAnnotations;

namespace InfraWatch.Api.Domain.Entities;

public interface ITenantScoped
{
    Guid TenantId { get; set; }
}

public interface IConcurrencyTracked
{
    Guid ConcurrencyStamp { get; set; }
}

public abstract class EntityBase : IConcurrencyTracked
{
    [Key]
    public Guid Id { get; set; } = Guid.NewGuid();
    public DateTimeOffset CreatedAtUtc { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset UpdatedAtUtc { get; set; } = DateTimeOffset.UtcNow;

    [ConcurrencyCheck]
    public Guid ConcurrencyStamp { get; set; } = Guid.NewGuid();
}

public abstract class TenantEntityBase : EntityBase, ITenantScoped
{
    public Guid TenantId { get; set; }
}
