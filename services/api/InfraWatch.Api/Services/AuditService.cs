using System.Text.Json;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;

namespace InfraWatch.Api.Services;

public sealed class AuditService(InfraWatchDbContext db, ITenantContext tenantContext, IHttpContextAccessor httpContextAccessor)
{
    public async Task RecordAsync(
        string action,
        string entityType,
        string? entityId = null,
        object? details = null,
        Guid? tenantIdOverride = null,
        CancellationToken ct = default)
    {
        var tenantId = tenantIdOverride ?? tenantContext.TenantId ?? Guid.Empty;
        var httpContext = httpContextAccessor.HttpContext;

        var entry = new AuditLog
        {
            TenantId = tenantId,
            UserId = tenantContext.UserId,
            ActorName = tenantContext.UserName ?? "Sistema",
            Action = action,
            EntityType = entityType,
            EntityId = entityId,
            IpAddress = httpContext?.Connection.RemoteIpAddress?.ToString(),
            CorrelationId = httpContext?.TraceIdentifier,
            DetailsJson = details is null ? null : JsonSerializer.Serialize(details),
            OccurredAtUtc = DateTimeOffset.UtcNow
        };

        db.AuditLogs.Add(entry);
        await db.SaveChangesAsync(ct);
    }
}
