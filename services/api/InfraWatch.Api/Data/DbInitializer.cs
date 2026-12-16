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
            await EnsureDeviceDisplayNameColumnIfMissingAsync(db, ct);
            await EnsureRemoteSessionsTableIfMissingAsync(db, ct);
            await EnsureDiskHealthRecordsTableIfMissingAsync(db, ct);
            await EnsureAgentConfigurationsColumnsIfMissingAsync(db, ct);
            await EnsureSupportTicketTablesIfMissingAsync(db, ct);
            await EnsureAiKnowledgeTablesIfMissingAsync(db, ct);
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
                }),

            (RoleCodes.ClientPortal, "Portal do Cliente", "Acesso simplificado da empresa cliente: visão geral, equipamentos, inventário, garantias, alertas, chamados e relatórios da própria empresa",
                new[]
                {
                    Permissions.DevicesRead, Permissions.SensorsRead, Permissions.InventoryRead,
                    Permissions.ChangesRead, Permissions.AlertsRead, Permissions.ReportsExport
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

    private static async Task EnsureDeviceDisplayNameColumnIfMissingAsync(InfraWatchDbContext db, CancellationToken ct)
    {
        if (!db.Database.IsSqlite())
            return;

        var conn = db.Database.GetDbConnection();
        var shouldClose = conn.State != System.Data.ConnectionState.Open;
        if (shouldClose)
            await conn.OpenAsync(ct);

        try
        {
            var hasDisplayName = false;
            await using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = """PRAGMA table_info("Devices");""";
                await using var reader = await cmd.ExecuteReaderAsync(ct);
                while (await reader.ReadAsync(ct))
                {
                    var colName = reader.GetString(1);
                    if (string.Equals(colName, "DisplayName", StringComparison.OrdinalIgnoreCase))
                    {
                        hasDisplayName = true;
                        break;
                    }
                }
            }

            if (!hasDisplayName)
            {
                await db.Database.ExecuteSqlRawAsync(
                    """ALTER TABLE "Devices" ADD COLUMN "DisplayName" TEXT NULL;""", ct);
            }
        }
        finally
        {
            if (shouldClose)
                await conn.CloseAsync();
        }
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

    private static async Task EnsureDiskHealthRecordsTableIfMissingAsync(InfraWatchDbContext db, CancellationToken ct)
    {
        if (!db.Database.IsSqlite())
            return;

        await db.Database.ExecuteSqlRawAsync("""
            CREATE TABLE IF NOT EXISTS "DiskHealthRecords" (
                "Id" TEXT NOT NULL CONSTRAINT "PK_DiskHealthRecords" PRIMARY KEY,
                "DeviceId" TEXT NOT NULL,
                "CompanyId" TEXT NOT NULL,
                "DiskIndex" INTEGER NOT NULL,
                "DevicePath" TEXT NOT NULL,
                "Model" TEXT NOT NULL,
                "SerialNumber" TEXT NULL,
                "FirmwareVersion" TEXT NULL,
                "InterfaceType" TEXT NOT NULL,
                "MediaType" TEXT NOT NULL,
                "CapacityBytes" INTEGER NULL,
                "HealthScore" INTEGER NOT NULL,
                "RiskLevel" INTEGER NOT NULL,
                "PredictFailure" INTEGER NOT NULL,
                "EstimatedRemainingLifePercent" REAL NULL,
                "EstimatedFailureSummary" TEXT NOT NULL,
                "ReallocatedSectorCount" INTEGER NULL,
                "CurrentPendingSectorCount" INTEGER NULL,
                "OfflineUncorrectableCount" INTEGER NULL,
                "ReallocatedEventCount" INTEGER NULL,
                "MediaAndDataIntegrityErrors" INTEGER NULL,
                "ReadErrorRateRaw" INTEGER NULL,
                "ReadErrorsTotal" INTEGER NULL,
                "ReadErrorsUncorrected" INTEGER NULL,
                "WriteErrorsTotal" INTEGER NULL,
                "WriteErrorsUncorrected" INTEGER NULL,
                "CrcErrorCount" INTEGER NULL,
                "ReadLatencyMaxMs" REAL NULL,
                "WriteLatencyMaxMs" REAL NULL,
                "TemperatureC" REAL NULL,
                "PowerOnHours" INTEGER NULL,
                "PowerCycleCount" INTEGER NULL,
                "WearPercentage" REAL NULL,
                "AvailableSparePercent" REAL NULL,
                "AvailableSpareThresholdPercent" REAL NULL,
                "NvmeCriticalWarning" INTEGER NULL,
                "UnsafeShutdowns" INTEGER NULL,
                "TotalBytesRead" INTEGER NULL,
                "TotalBytesWritten" INTEGER NULL,
                "BitLockerStatus" TEXT NOT NULL,
                "EncryptionMethod" TEXT NULL,
                "SmartSupported" INTEGER NOT NULL,
                "SmartAccessLimitation" TEXT NULL,
                "DataSource" TEXT NULL,
                "RawSmartAttributesJson" TEXT NULL,
                "CollectedAtUtc" TEXT NOT NULL,
                "CreatedAtUtc" TEXT NOT NULL,
                "UpdatedAtUtc" TEXT NOT NULL,
                "ConcurrencyStamp" TEXT NOT NULL,
                "TenantId" TEXT NOT NULL,
                CONSTRAINT "FK_DiskHealthRecords_Devices_DeviceId" FOREIGN KEY ("DeviceId") REFERENCES "Devices" ("Id") ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "IX_DiskHealthRecords_DeviceId" ON "DiskHealthRecords" ("DeviceId");
            CREATE INDEX IF NOT EXISTS "IX_DiskHealthRecords_TenantId_DeviceId_DiskIndex" ON "DiskHealthRecords" ("TenantId", "DeviceId", "DiskIndex");
            """, ct);
    }

    private static async Task EnsureAgentConfigurationsColumnsIfMissingAsync(InfraWatchDbContext db, CancellationToken ct)
    {
        if (!db.Database.IsSqlite())
            return;

        var conn = db.Database.GetDbConnection();
        var shouldClose = conn.State != System.Data.ConnectionState.Open;
        if (shouldClose)
            await conn.OpenAsync(ct);

        try
        {
            var hasIntervalsJson = false;
            await using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = """PRAGMA table_info("AgentConfigurations");""";
                await using var reader = await cmd.ExecuteReaderAsync(ct);
                while (await reader.ReadAsync(ct))
                {
                    var colName = reader.GetString(1);
                    if (string.Equals(colName, "IntervalsJson", StringComparison.OrdinalIgnoreCase))
                    {
                        hasIntervalsJson = true;
                        break;
                    }
                }
            }

            if (!hasIntervalsJson)
            {
                await db.Database.ExecuteSqlRawAsync(
                    """ALTER TABLE "AgentConfigurations" ADD COLUMN "IntervalsJson" TEXT NULL;""", ct);
            }

            await db.Database.ExecuteSqlRawAsync(
                """CREATE INDEX IF NOT EXISTS "IX_AgentConfigurations_TenantId_CompanyId_DeviceId" ON "AgentConfigurations" ("TenantId", "CompanyId", "DeviceId");""", ct);
        }
        finally
        {
            if (shouldClose)
                await conn.CloseAsync();
        }
    }

    private static async Task EnsureSupportTicketTablesIfMissingAsync(InfraWatchDbContext db, CancellationToken ct)
    {
        if (!db.Database.IsSqlite())
            return;

        await db.Database.ExecuteSqlRawAsync("""
            CREATE TABLE IF NOT EXISTS "SupportTickets" (
                "Id" TEXT NOT NULL CONSTRAINT "PK_SupportTickets" PRIMARY KEY,
                "TicketNumber" TEXT NOT NULL,
                "DeviceId" TEXT NOT NULL,
                "CompanyId" TEXT NOT NULL,
                "RequesterName" TEXT NOT NULL,
                "Subject" TEXT NOT NULL,
                "Status" INTEGER NOT NULL,
                "Priority" INTEGER NOT NULL,
                "AssignedToUserId" TEXT NULL,
                "AssignedToUserName" TEXT NULL,
                "UnreadForTechCount" INTEGER NOT NULL,
                "UnreadForUserCount" INTEGER NOT NULL,
                "OpenedAtUtc" TEXT NOT NULL,
                "LastMessageAtUtc" TEXT NOT NULL,
                "ClosedAtUtc" TEXT NULL,
                "LastMessagePreview" TEXT NULL,
                "CreatedAtUtc" TEXT NOT NULL,
                "UpdatedAtUtc" TEXT NOT NULL,
                "ConcurrencyStamp" TEXT NOT NULL,
                "TenantId" TEXT NOT NULL,
                CONSTRAINT "FK_SupportTickets_Devices_DeviceId" FOREIGN KEY ("DeviceId") REFERENCES "Devices" ("Id") ON DELETE CASCADE,
                CONSTRAINT "FK_SupportTickets_Companies_CompanyId" FOREIGN KEY ("CompanyId") REFERENCES "Companies" ("Id") ON DELETE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_SupportTickets_TenantId_TicketNumber" ON "SupportTickets" ("TenantId", "TicketNumber");
            CREATE INDEX IF NOT EXISTS "IX_SupportTickets_DeviceId" ON "SupportTickets" ("DeviceId");
            CREATE INDEX IF NOT EXISTS "IX_SupportTickets_CompanyId" ON "SupportTickets" ("CompanyId");
            CREATE INDEX IF NOT EXISTS "IX_SupportTickets_TenantId_DeviceId_Status" ON "SupportTickets" ("TenantId", "DeviceId", "Status");
            CREATE INDEX IF NOT EXISTS "IX_SupportTickets_TenantId_CompanyId_Status_LastMessageAtUtc" ON "SupportTickets" ("TenantId", "CompanyId", "Status", "LastMessageAtUtc");

            CREATE TABLE IF NOT EXISTS "SupportTicketMessages" (
                "Id" TEXT NOT NULL CONSTRAINT "PK_SupportTicketMessages" PRIMARY KEY,
                "TicketId" TEXT NOT NULL,
                "SenderType" INTEGER NOT NULL,
                "SenderUserId" TEXT NULL,
                "SenderName" TEXT NOT NULL,
                "Body" TEXT NOT NULL,
                "SentAtUtc" TEXT NOT NULL,
                "CreatedAtUtc" TEXT NOT NULL,
                "UpdatedAtUtc" TEXT NOT NULL,
                "ConcurrencyStamp" TEXT NOT NULL,
                "TenantId" TEXT NOT NULL,
                CONSTRAINT "FK_SupportTicketMessages_SupportTickets_TicketId" FOREIGN KEY ("TicketId") REFERENCES "SupportTickets" ("Id") ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "IX_SupportTicketMessages_TicketId_SentAtUtc" ON "SupportTicketMessages" ("TicketId", "SentAtUtc");
            """, ct);
    }

    private static async Task EnsureAiKnowledgeTablesIfMissingAsync(InfraWatchDbContext db, CancellationToken ct)
    {
        if (!db.Database.IsSqlite())
            return;

        await db.Database.ExecuteSqlRawAsync("""
            CREATE TABLE IF NOT EXISTS "KnowledgeCases" (
                "Id" TEXT NOT NULL CONSTRAINT "PK_KnowledgeCases" PRIMARY KEY,
                "PatternKey" TEXT NOT NULL,
                "SourceType" TEXT NOT NULL,
                "Title" TEXT NOT NULL,
                "SymptomsSummary" TEXT NOT NULL,
                "RootCause" TEXT NULL,
                "ResolutionSteps" TEXT NULL,
                "Keywords" TEXT NULL,
                "IsFalsePositive" INTEGER NOT NULL,
                "ConfirmedCount" INTEGER NOT NULL,
                "RejectedCount" INTEGER NOT NULL,
                "ConfidenceScore" REAL NOT NULL,
                "TimesSuggested" INTEGER NOT NULL,
                "CreatedByUserName" TEXT NULL,
                "LastAppliedAtUtc" TEXT NULL,
                "CreatedAtUtc" TEXT NOT NULL,
                "UpdatedAtUtc" TEXT NOT NULL,
                "ConcurrencyStamp" TEXT NOT NULL,
                "TenantId" TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS "IX_KnowledgeCases_TenantId_PatternKey" ON "KnowledgeCases" ("TenantId", "PatternKey");
            CREATE INDEX IF NOT EXISTS "IX_KnowledgeCases_TenantId_SourceType_ConfidenceScore" ON "KnowledgeCases" ("TenantId", "SourceType", "ConfidenceScore");

            CREATE TABLE IF NOT EXISTS "DecisionFeedbackRecords" (
                "Id" TEXT NOT NULL CONSTRAINT "PK_DecisionFeedbackRecords" PRIMARY KEY,
                "KnowledgeCaseId" TEXT NULL,
                "EntityType" TEXT NOT NULL,
                "EntityId" TEXT NULL,
                "DeviceId" TEXT NULL,
                "FeedbackType" TEXT NOT NULL,
                "Notes" TEXT NULL,
                "UserId" TEXT NOT NULL,
                "UserName" TEXT NOT NULL,
                "RecordedAtUtc" TEXT NOT NULL,
                "CreatedAtUtc" TEXT NOT NULL,
                "UpdatedAtUtc" TEXT NOT NULL,
                "ConcurrencyStamp" TEXT NOT NULL,
                "TenantId" TEXT NOT NULL,
                CONSTRAINT "FK_DecisionFeedbackRecords_KnowledgeCases_KnowledgeCaseId" FOREIGN KEY ("KnowledgeCaseId") REFERENCES "KnowledgeCases" ("Id") ON DELETE SET NULL
            );
            CREATE INDEX IF NOT EXISTS "IX_DecisionFeedbackRecords_KnowledgeCaseId" ON "DecisionFeedbackRecords" ("KnowledgeCaseId");
            CREATE INDEX IF NOT EXISTS "IX_DecisionFeedbackRecords_TenantId_KnowledgeCaseId_RecordedAtUtc" ON "DecisionFeedbackRecords" ("TenantId", "KnowledgeCaseId", "RecordedAtUtc");
            CREATE INDEX IF NOT EXISTS "IX_DecisionFeedbackRecords_TenantId_DeviceId_RecordedAtUtc" ON "DecisionFeedbackRecords" ("TenantId", "DeviceId", "RecordedAtUtc");

            CREATE TABLE IF NOT EXISTS "DeviceTelemetryBaselines" (
                "Id" TEXT NOT NULL CONSTRAINT "PK_DeviceTelemetryBaselines" PRIMARY KEY,
                "DeviceId" TEXT NOT NULL,
                "MetricKey" TEXT NOT NULL,
                "MeanValue" REAL NOT NULL,
                "StdDevValue" REAL NOT NULL,
                "MinObserved" REAL NOT NULL,
                "MaxObserved" REAL NOT NULL,
                "SampleCount" INTEGER NOT NULL,
                "CreatedAtUtc" TEXT NOT NULL,
                "UpdatedAtUtc" TEXT NOT NULL,
                "ConcurrencyStamp" TEXT NOT NULL,
                "TenantId" TEXT NOT NULL,
                CONSTRAINT "FK_DeviceTelemetryBaselines_Devices_DeviceId" FOREIGN KEY ("DeviceId") REFERENCES "Devices" ("Id") ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "IX_DeviceTelemetryBaselines_DeviceId" ON "DeviceTelemetryBaselines" ("DeviceId");
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_DeviceTelemetryBaselines_TenantId_DeviceId_MetricKey" ON "DeviceTelemetryBaselines" ("TenantId", "DeviceId", "MetricKey");
            """, ct);
    }
}
