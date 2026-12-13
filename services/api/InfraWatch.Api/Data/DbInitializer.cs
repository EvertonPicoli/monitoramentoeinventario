using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Security;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Data;

public static class DbInitializer
{
    public static async Task InitializeAsync(IServiceProvider services, CancellationToken ct = default)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<InfraWatchDbContext>();
        var tenantContext = scope.ServiceProvider.GetRequiredService<ITenantContext>();
        var logger = scope.ServiceProvider.GetRequiredService<ILoggerFactory>().CreateLogger("DbInitializer");

        using (tenantContext.BeginBypassScope())
        {
            await db.Database.EnsureCreatedAsync(ct);
            await EnsureRemoteSessionsTableIfMissingAsync(db, ct);
            await SeedRolesAndPermissionsAsync(db, ct);
            logger.LogInformation("Banco de dados InfraWatch inicializado com sucesso (Provider: {Provider}).", db.Database.ProviderName);
        }
    }

    private static async Task SeedRolesAndPermissionsAsync(InfraWatchDbContext db, CancellationToken ct)
    {
        var existingPermissions = await db.Permissions.ToDictionaryAsync(p => p.Code, ct);
        foreach (var (code, name, category) in Permissions.All)
        {
            if (!existingPermissions.ContainsKey(code))
            {
                var perm = new Permission { Code = code, Name = name, Category = category };
                db.Permissions.Add(perm);
                existingPermissions[code] = perm;
            }
        }

        await db.SaveChangesAsync(ct);

        var roleDefinitions = new (string Code, string Name, string Description, string[] PermCodes)[]
        {
            (RoleCodes.SuperAdmin, "Superadministrador", "Acesso irrestrito à plataforma e gestão multi-tenant.",
                Permissions.All.Select(p => p.Code).ToArray()),

            (RoleCodes.CompanyAdmin, "Administrador da Empresa", "Gestão completa do tenant/empresa, usuários, equipamentos e aprovações.",
                Permissions.All.Select(p => p.Code).ToArray()),

            (RoleCodes.ItManager, "Gerente de TI", "Gestão operacional de TI, alertas, inventário, alterações e relatórios.",
                new[]
                {
                    Permissions.DashboardView, Permissions.CompaniesRead, Permissions.CompaniesManage,
                    Permissions.DevicesRead, Permissions.DevicesManage, Permissions.SensorsRead, Permissions.SensorsManage,
                    Permissions.InventoryRead, Permissions.InventoryApprove, Permissions.InventoryManualManage,
                    Permissions.ChangesRead, Permissions.ChangesApprove, Permissions.AlertsRead, Permissions.AlertsManage,
                    Permissions.MaintenanceRead, Permissions.MaintenanceManage, Permissions.ReportsExport,
                    Permissions.AuditRead, Permissions.AgentsManage, Permissions.RemoteConnect
                }),

            (RoleCodes.Technician, "Técnico", "Monitoramento, diagnósticos, alertas, manutenções e investigação de alterações.",
                new[]
                {
                    Permissions.DashboardView, Permissions.CompaniesRead, Permissions.DevicesRead, Permissions.DevicesManage,
                    Permissions.SensorsRead, Permissions.SensorsManage, Permissions.InventoryRead, Permissions.InventoryManualManage,
                    Permissions.ChangesRead, Permissions.AlertsRead, Permissions.AlertsManage,
                    Permissions.MaintenanceRead, Permissions.MaintenanceManage, Permissions.ReportsExport,
                    Permissions.RemoteConnect
                }),

            (RoleCodes.AssetManager, "Responsável Patrimonial", "Governança patrimonial, aprovação de inventário e alterações de hardware.",
                new[]
                {
                    Permissions.DashboardView, Permissions.CompaniesRead, Permissions.DevicesRead,
                    Permissions.InventoryRead, Permissions.InventoryApprove, Permissions.InventoryManualManage,
                    Permissions.ChangesRead, Permissions.ChangesApprove, Permissions.MaintenanceRead,
                    Permissions.ReportsExport, Permissions.AuditRead
                }),

            (RoleCodes.Auditor, "Auditor", "Acesso somente leitura a inventário, alterações, alertas, relatórios e auditoria.",
                new[]
                {
                    Permissions.DashboardView, Permissions.CompaniesRead, Permissions.DevicesRead,
                    Permissions.SensorsRead, Permissions.InventoryRead, Permissions.ChangesRead,
                    Permissions.AlertsRead, Permissions.MaintenanceRead, Permissions.ReportsExport, Permissions.AuditRead
                }),

            (RoleCodes.Viewer, "Visualizador", "Acesso somente leitura a dashboards, equipamentos e alertas.",
                new[]
                {
                    Permissions.DashboardView, Permissions.CompaniesRead, Permissions.DevicesRead,
                    Permissions.SensorsRead, Permissions.InventoryRead, Permissions.AlertsRead
                })
        };

        var existingRoles = await db.Roles.Include(r => r.RolePermissions).ToDictionaryAsync(r => r.Code, ct);

        foreach (var (code, name, desc, permCodes) in roleDefinitions)
        {
            if (!existingRoles.TryGetValue(code, out var role))
            {
                role = new Role { Code = code, Name = name, Description = desc, IsSystem = true };
                db.Roles.Add(role);
                await db.SaveChangesAsync(ct);
                existingRoles[code] = role;
            }

            var currentPermIds = role.RolePermissions.Select(rp => rp.PermissionId).ToHashSet();
            foreach (var permCode in permCodes)
            {
                if (existingPermissions.TryGetValue(permCode, out var perm) && !currentPermIds.Contains(perm.Id))
                {
                    db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = perm.Id });
                }
            }
        }

        await db.SaveChangesAsync(ct);
    }

    private static async Task EnsureRemoteSessionsTableIfMissingAsync(InfraWatchDbContext db, CancellationToken ct)
    {
        if (!db.Database.IsSqlite())
            return;

        await db.Database.ExecuteSqlRawAsync("""
            CREATE TABLE IF NOT EXISTS "RemoteSessions" (
                "Id" TEXT NOT NULL CONSTRAINT "PK_RemoteSessions" PRIMARY KEY,
                "DeviceId" TEXT NOT NULL,
                "CompanyId" TEXT NOT NULL,
                "InitiatedByUserId" TEXT NOT NULL,
                "InitiatedByUserName" TEXT NOT NULL,
                "Status" INTEGER NOT NULL,
                "StartedAtUtc" TEXT NOT NULL,
                "EndedAtUtc" TEXT NULL,
                "ClientIpAddress" TEXT NULL,
                "EndReason" TEXT NULL,
                "FramesRelayed" INTEGER NOT NULL,
                "InputEventsRelayed" INTEGER NOT NULL,
                "CreatedAtUtc" TEXT NOT NULL,
                "UpdatedAtUtc" TEXT NOT NULL,
                "ConcurrencyStamp" TEXT NOT NULL,
                "TenantId" TEXT NOT NULL,
                CONSTRAINT "FK_RemoteSessions_Devices_DeviceId" FOREIGN KEY ("DeviceId") REFERENCES "Devices" ("Id") ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "IX_RemoteSessions_DeviceId" ON "RemoteSessions" ("DeviceId");
            CREATE INDEX IF NOT EXISTS "IX_RemoteSessions_TenantId_DeviceId_StartedAtUtc" ON "RemoteSessions" ("TenantId", "DeviceId", "StartedAtUtc");
            """, ct);
    }
}
