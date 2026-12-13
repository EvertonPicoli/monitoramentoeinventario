using System.Security.Claims;
using InfraWatch.Api.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Hubs;

[Authorize]
public sealed class TelemetryHub(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    ILogger<TelemetryHub> logger) : Hub
{
    public override async Task OnConnectedAsync()
    {
        var userTenantClaim = Context.User?.FindFirstValue("tenant_id");
        if (Guid.TryParse(userTenantClaim, out var jwtTenantId))
        {
            await Groups.AddToGroupAsync(Context.ConnectionId, GetTenantGroupName(jwtTenantId));
        }

        await base.OnConnectedAsync();
    }

    public async Task JoinTenantGroup(Guid tenantId)
    {
        var userTenantClaim = Context.User?.FindFirstValue("tenant_id");
        var isSuperAdmin = string.Equals(Context.User?.FindFirstValue("is_super_admin"), "true", StringComparison.OrdinalIgnoreCase);

        if (!isSuperAdmin && (!Guid.TryParse(userTenantClaim, out var jwtTenantId) || jwtTenantId != tenantId))
        {
            logger.LogWarning("Tentativa não autorizada de ingressar no grupo tenant:{TenantId} pelo usuário {UserId}",
                tenantId, Context.UserIdentifier);
            throw new HubException("Acesso negado ao grupo do tenant informado.");
        }

        await Groups.AddToGroupAsync(Context.ConnectionId, GetTenantGroupName(tenantId));
    }

    public async Task LeaveTenantGroup(Guid tenantId)
    {
        await Groups.RemoveFromGroupAsync(Context.ConnectionId, GetTenantGroupName(tenantId));
    }

    public async Task JoinDeviceGroup(Guid deviceId)
    {
        var userTenantClaim = Context.User?.FindFirstValue("tenant_id");
        if (!Guid.TryParse(userTenantClaim, out var jwtTenantId))
            throw new HubException("Tenant inválido no token de autenticação.");

        var isSuperAdmin = string.Equals(Context.User?.FindFirstValue("is_super_admin"), "true", StringComparison.OrdinalIgnoreCase);
        var userCompanyClaim = Context.User?.FindFirstValue("company_id");
        Guid? jwtCompanyId = Guid.TryParse(userCompanyClaim, out var cid) ? cid : null;

        using (tenantContext.BeginTenantScope(jwtTenantId))
        {
            var device = await db.Devices
                .AsNoTracking()
                .Where(d => d.Id == deviceId)
                .Select(d => new { d.Id, d.CompanyId })
                .FirstOrDefaultAsync();

            if (device is null || (!isSuperAdmin && jwtCompanyId.HasValue && device.CompanyId != jwtCompanyId.Value))
            {
                logger.LogWarning("Tentativa não autorizada de ingressar no grupo device:{DeviceId} pelo usuário {UserId}",
                    deviceId, Context.UserIdentifier);
                throw new HubException("Acesso negado ao dispositivo informado.");
            }
        }

        await Groups.AddToGroupAsync(Context.ConnectionId, GetDeviceGroupName(jwtTenantId, deviceId));
    }

    public static string GetTenantGroupName(Guid tenantId) => $"tenant:{tenantId:N}";
    public static string GetDeviceGroupName(Guid tenantId, Guid deviceId) => $"tenant:{tenantId:N}:device:{deviceId:N}";
}
