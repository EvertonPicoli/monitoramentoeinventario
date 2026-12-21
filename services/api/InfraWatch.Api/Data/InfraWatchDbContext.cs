using System.Globalization;
using System.Linq.Expressions;
using InfraWatch.Api.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace InfraWatch.Api.Data;

public sealed class InfraWatchDbContext : DbContext
{
    private readonly ITenantContext _tenantContext;

    public InfraWatchDbContext(DbContextOptions<InfraWatchDbContext> options, ITenantContext tenantContext)
        : base(options)
    {
        _tenantContext = tenantContext;
    }

    public Guid? CurrentTenantId => _tenantContext.TenantId;
    public bool ShouldBypassTenantFilter => _tenantContext.BypassTenantFilter;

    // Multi-tenancy & Organização
    public DbSet<Tenant> Tenants => Set<Tenant>();
    public DbSet<Company> Companies => Set<Company>();
    public DbSet<Site> Sites => Set<Site>();
    public DbSet<Department> Departments => Set<Department>();
    public DbSet<DeviceGroup> DeviceGroups => Set<DeviceGroup>();

    // Auth & RBAC
    public DbSet<User> Users => Set<User>();
    public DbSet<Role> Roles => Set<Role>();
    public DbSet<Permission> Permissions => Set<Permission>();
    public DbSet<RolePermission> RolePermissions => Set<RolePermission>();
    public DbSet<UserRole> UserRoles => Set<UserRole>();
    public DbSet<UserSession> UserSessions => Set<UserSession>();

    // Agentes & Equipamentos
    public DbSet<Device> Devices => Set<Device>();
    public DbSet<AgentInstallation> AgentInstallations => Set<AgentInstallation>();
    public DbSet<AgentCredential> AgentCredentials => Set<AgentCredential>();
    public DbSet<EnrollmentToken> EnrollmentTokens => Set<EnrollmentToken>();
    public DbSet<ProcessedBatch> ProcessedBatches => Set<ProcessedBatch>();

    // Inventário & Patrimônio
    public DbSet<HardwareSnapshot> HardwareSnapshots => Set<HardwareSnapshot>();
    public DbSet<HardwareSnapshotItem> HardwareSnapshotItems => Set<HardwareSnapshotItem>();
    public DbSet<SoftwareSnapshot> SoftwareSnapshots => Set<SoftwareSnapshot>();
    public DbSet<SoftwareInventoryItem> SoftwareInventoryItems => Set<SoftwareInventoryItem>();
    public DbSet<OfficialInventory> OfficialInventories => Set<OfficialInventory>();
    public DbSet<OfficialInventoryVersion> OfficialInventoryVersions => Set<OfficialInventoryVersion>();
    public DbSet<ManualComponent> ManualComponents => Set<ManualComponent>();

    // Detecção & Aprovação de Alterações
    public DbSet<InventoryChange> InventoryChanges => Set<InventoryChange>();
    public DbSet<InventoryChangeItem> InventoryChangeItems => Set<InventoryChangeItem>();
    public DbSet<InventoryApproval> InventoryApprovals => Set<InventoryApproval>();

    // Telemetria & Sensores
    public DbSet<Sensor> Sensors => Set<Sensor>();
    public DbSet<SensorReading> SensorReadings => Set<SensorReading>();
    public DbSet<SensorAggregate> SensorAggregates => Set<SensorAggregate>();
    public DbSet<DeviceHeartbeat> DeviceHeartbeats => Set<DeviceHeartbeat>();

    // Eventos, Segurança, Servidores & Backups
    public DbSet<DeviceEvent> DeviceEvents => Set<DeviceEvent>();
    public DbSet<SecurityPostureRecord> SecurityPostureRecords => Set<SecurityPostureRecord>();
    public DbSet<ServerRoleRecord> ServerRoleRecords => Set<ServerRoleRecord>();
    public DbSet<BackupJobRecord> BackupJobRecords => Set<BackupJobRecord>();

    // Alertas & Notificações
    public DbSet<AlertRule> AlertRules => Set<AlertRule>();
    public DbSet<AlertInstance> AlertInstances => Set<AlertInstance>();
    public DbSet<AlertTransition> AlertTransitions => Set<AlertTransition>();
    public DbSet<NotificationChannel> NotificationChannels => Set<NotificationChannel>();
    public DbSet<NotificationDelivery> NotificationDeliveries => Set<NotificationDelivery>();

    // Prontuário, Diagnóstico & Saúde
    public DbSet<MaintenanceRecord> MaintenanceRecords => Set<MaintenanceRecord>();
    public DbSet<MaintenanceSchedule> MaintenanceSchedules => Set<MaintenanceSchedule>();
    public DbSet<WarrantyRecord> WarrantyRecords => Set<WarrantyRecord>();
    public DbSet<AttachmentRecord> AttachmentRecords => Set<AttachmentRecord>();
    public DbSet<DiagnosticFinding> DiagnosticFindings => Set<DiagnosticFinding>();
    public DbSet<HealthScoreRecord> HealthScoreRecords => Set<HealthScoreRecord>();
    public DbSet<AgentConfiguration> AgentConfigurations => Set<AgentConfiguration>();
    public DbSet<AgentVersion> AgentVersions => Set<AgentVersion>();
    public DbSet<AgentUpdateRelease> AgentUpdateReleases => Set<AgentUpdateRelease>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
    public DbSet<SystemSetting> SystemSettings => Set<SystemSetting>();

    // Acesso Remoto Gráfico
    public DbSet<RemoteSession> RemoteSessions => Set<RemoteSession>();

    // Saúde de Discos (SMART / Bad Blocks / BitLocker)
    public DbSet<DiskHealthRecord> DiskHealthRecords => Set<DiskHealthRecord>();

    // Processos em Execução (Snapshot mais recente por equipamento) & Cache VirusTotal
    public DbSet<DeviceProcessSnapshot> DeviceProcessSnapshots => Set<DeviceProcessSnapshot>();
    public DbSet<VirusTotalHashCache> VirusTotalHashCaches => Set<VirusTotalHashCache>();

    // Chamados e Bate-Papo de Suporte
    public DbSet<SupportTicket> SupportTickets => Set<SupportTicket>();
    public DbSet<SupportTicketMessage> SupportTicketMessages => Set<SupportTicketMessage>();

    // Motor de IA Própria, Base de Conhecimento e Baselines Estatísticos
    public DbSet<KnowledgeCase> KnowledgeCases => Set<KnowledgeCase>();
    public DbSet<DecisionFeedbackRecord> DecisionFeedbackRecords => Set<DecisionFeedbackRecord>();
    public DbSet<DeviceTelemetryBaseline> DeviceTelemetryBaselines => Set<DeviceTelemetryBaseline>();

    // RMM (Comandos Remotos, Scripts, Catálogo de Softwares e Descoberta de Rede)
    public DbSet<RemoteCommandRecord> RemoteCommands => Set<RemoteCommandRecord>();
    public DbSet<ScriptTemplate> ScriptTemplates => Set<ScriptTemplate>();
    public DbSet<SoftwareCatalogItem> SoftwareCatalogItems => Set<SoftwareCatalogItem>();
    public DbSet<DiscoveredNetworkAsset> DiscoveredNetworkAssets => Set<DiscoveredNetworkAsset>();
    public DbSet<DeviceLocalUser> DeviceLocalUsers => Set<DeviceLocalUser>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        // Chaves compostas RBAC
        modelBuilder.Entity<RolePermission>().HasKey(x => new { x.RoleId, x.PermissionId });
        modelBuilder.Entity<UserRole>().HasKey(x => new { x.UserId, x.RoleId });

        // Índices únicos e operacionais
        modelBuilder.Entity<Tenant>().HasIndex(x => x.Slug).IsUnique();
        modelBuilder.Entity<Role>().HasIndex(x => x.Code).IsUnique();
        modelBuilder.Entity<Permission>().HasIndex(x => x.Code).IsUnique();
        modelBuilder.Entity<User>().HasIndex(x => x.NormalizedEmail).IsUnique();
        modelBuilder.Entity<UserSession>().HasIndex(x => x.RefreshTokenHash).IsUnique();

        modelBuilder.Entity<Company>().HasIndex(x => new { x.TenantId, x.Name });
        modelBuilder.Entity<Site>().HasIndex(x => new { x.TenantId, x.CompanyId, x.Name });
        modelBuilder.Entity<Department>().HasIndex(x => new { x.TenantId, x.CompanyId, x.Name });

        modelBuilder.Entity<Device>().HasIndex(x => new { x.TenantId, x.CompanyId, x.Status });
        modelBuilder.Entity<Device>().HasIndex(x => new { x.TenantId, x.MachineFingerprint }).IsUnique();
        modelBuilder.Entity<AgentInstallation>().HasIndex(x => x.DeviceId).IsUnique();
        modelBuilder.Entity<AgentCredential>().HasIndex(x => x.CredentialHash).IsUnique();
        modelBuilder.Entity<AgentCredential>().HasIndex(x => new { x.DeviceId, x.IsRevoked });
        modelBuilder.Entity<EnrollmentToken>().HasIndex(x => x.TokenHash).IsUnique();
        modelBuilder.Entity<ProcessedBatch>().HasIndex(x => new { x.TenantId, x.DeviceId, x.BatchId, x.BatchType }).IsUnique();

        modelBuilder.Entity<HardwareSnapshot>().HasIndex(x => new { x.TenantId, x.DeviceId, x.CollectedAtUtc });
        modelBuilder.Entity<HardwareSnapshotItem>().HasIndex(x => new { x.HardwareSnapshotId, x.Category });
        modelBuilder.Entity<SoftwareSnapshot>().HasIndex(x => new { x.TenantId, x.DeviceId, x.CollectedAtUtc });
        modelBuilder.Entity<SoftwareInventoryItem>().HasIndex(x => new { x.SoftwareSnapshotId, x.Name });
        modelBuilder.Entity<OfficialInventory>().HasIndex(x => x.DeviceId).IsUnique();
        modelBuilder.Entity<OfficialInventoryVersion>().HasIndex(x => new { x.DeviceId, x.VersionNumber }).IsUnique();

        modelBuilder.Entity<InventoryChange>().HasIndex(x => new { x.TenantId, x.DeviceId, x.Status });
        modelBuilder.Entity<InventoryChange>().HasIndex(x => new { x.TenantId, x.DeviceId, x.Fingerprint });

        modelBuilder.Entity<Sensor>().HasIndex(x => new { x.TenantId, x.DeviceId, x.SensorKey }).IsUnique();
        modelBuilder.Entity<SensorReading>().HasIndex(x => new { x.TenantId, x.SensorId, x.CollectedAtUtc });
        modelBuilder.Entity<SensorReading>().HasIndex(x => new { x.DeviceId, x.CollectedAtUtc });
        modelBuilder.Entity<SensorAggregate>().HasIndex(x => new { x.TenantId, x.SensorId, x.Granularity, x.BucketStartUtc }).IsUnique();
        modelBuilder.Entity<DeviceHeartbeat>().HasIndex(x => new { x.TenantId, x.DeviceId, x.ReceivedAtUtc });

        modelBuilder.Entity<DeviceEvent>().HasIndex(x => new { x.TenantId, x.DeviceId, x.OccurredAtUtc });
        modelBuilder.Entity<SecurityPostureRecord>().HasIndex(x => new { x.TenantId, x.DeviceId, x.CollectedAtUtc });
        modelBuilder.Entity<ServerRoleRecord>().HasIndex(x => new { x.TenantId, x.DeviceId, x.RoleName });
        modelBuilder.Entity<BackupJobRecord>().HasIndex(x => new { x.TenantId, x.DeviceId, x.Provider, x.JobName });

        modelBuilder.Entity<AlertInstance>().HasIndex(x => new { x.TenantId, x.Status, x.Severity });
        modelBuilder.Entity<AlertInstance>().HasIndex(x => new { x.TenantId, x.DeviceId, x.DeduplicationKey });
        modelBuilder.Entity<NotificationDelivery>().HasIndex(x => new { x.Status, x.CreatedAtUtc });

        modelBuilder.Entity<DiagnosticFinding>().HasIndex(x => new { x.TenantId, x.DeviceId, x.IsActive });
        modelBuilder.Entity<HealthScoreRecord>().HasIndex(x => new { x.TenantId, x.DeviceId, x.CalculatedAtUtc });
        modelBuilder.Entity<AuditLog>().HasIndex(x => new { x.TenantId, x.OccurredAtUtc });
        modelBuilder.Entity<SystemSetting>().HasIndex(x => new { x.TenantId, x.Key }).IsUnique();
        modelBuilder.Entity<AgentConfiguration>().HasIndex(x => new { x.TenantId, x.CompanyId, x.DeviceId });
        modelBuilder.Entity<AgentVersion>().HasIndex(x => x.Version).IsUnique();
        modelBuilder.Entity<RemoteSession>().HasIndex(x => new { x.TenantId, x.DeviceId, x.StartedAtUtc });
        modelBuilder.Entity<DiskHealthRecord>().HasIndex(x => new { x.TenantId, x.DeviceId, x.DiskIndex });
        modelBuilder.Entity<DeviceProcessSnapshot>().HasIndex(x => new { x.TenantId, x.DeviceId }).IsUnique();
        modelBuilder.Entity<DeviceProcessSnapshot>().HasIndex(x => new { x.TenantId, x.CompanyId });
        modelBuilder.Entity<VirusTotalHashCache>().HasIndex(x => x.Sha256).IsUnique();
        modelBuilder.Entity<DeviceProcessSnapshot>()
            .HasOne(x => x.Device)
            .WithMany()
            .HasForeignKey(x => x.DeviceId)
            .OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<SupportTicket>().HasIndex(x => new { x.TenantId, x.TicketNumber }).IsUnique();
        modelBuilder.Entity<SupportTicket>().HasIndex(x => new { x.TenantId, x.DeviceId, x.Status });
        modelBuilder.Entity<SupportTicket>().HasIndex(x => new { x.TenantId, x.CompanyId, x.Status, x.LastMessageAtUtc });
        modelBuilder.Entity<SupportTicketMessage>().HasIndex(x => new { x.TicketId, x.SentAtUtc });
        modelBuilder.Entity<SupportTicketMessage>()
            .HasOne(x => x.Ticket)
            .WithMany(x => x.Messages)
            .HasForeignKey(x => x.TicketId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<KnowledgeCase>().HasIndex(x => new { x.TenantId, x.PatternKey });
        modelBuilder.Entity<KnowledgeCase>().HasIndex(x => new { x.TenantId, x.SourceType, x.ConfidenceScore });
        modelBuilder.Entity<DecisionFeedbackRecord>().HasIndex(x => new { x.TenantId, x.KnowledgeCaseId, x.RecordedAtUtc });
        modelBuilder.Entity<DecisionFeedbackRecord>().HasIndex(x => new { x.TenantId, x.DeviceId, x.RecordedAtUtc });
        modelBuilder.Entity<DecisionFeedbackRecord>()
            .HasOne(x => x.KnowledgeCase)
            .WithMany()
            .HasForeignKey(x => x.KnowledgeCaseId)
            .OnDelete(DeleteBehavior.SetNull);
        modelBuilder.Entity<DeviceTelemetryBaseline>().HasIndex(x => new { x.TenantId, x.DeviceId, x.MetricKey }).IsUnique();
        modelBuilder.Entity<DeviceTelemetryBaseline>()
            .HasOne(x => x.Device)
            .WithMany()
            .HasForeignKey(x => x.DeviceId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<RemoteCommandRecord>().HasIndex(x => new { x.TenantId, x.DeviceId, x.Status });
        modelBuilder.Entity<RemoteCommandRecord>().HasIndex(x => new { x.TenantId, x.DeviceId, x.CreatedAtUtc });
        modelBuilder.Entity<RemoteCommandRecord>()
            .HasOne(x => x.Device)
            .WithMany()
            .HasForeignKey(x => x.DeviceId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<ScriptTemplate>().HasIndex(x => new { x.TenantId, x.Category, x.Name });
        modelBuilder.Entity<SoftwareCatalogItem>().HasIndex(x => new { x.TenantId, x.PackageId });
        modelBuilder.Entity<DiscoveredNetworkAsset>().HasIndex(x => new { x.TenantId, x.CompanyId, x.DeviceId });
        modelBuilder.Entity<DiscoveredNetworkAsset>().HasIndex(x => new { x.TenantId, x.CompanyId, x.IpAddress });

        // Global Query Filters para isolamento rigoroso de Multi-Tenancy
        foreach (var entityType in modelBuilder.Model.GetEntityTypes())
        {
            if (typeof(ITenantScoped).IsAssignableFrom(entityType.ClrType))
            {
                var parameter = Expression.Parameter(entityType.ClrType, "e");
                var tenantIdProp = Expression.Property(parameter, nameof(ITenantScoped.TenantId));
                var dbContextConst = Expression.Constant(this);
                var bypassProp = Expression.Property(dbContextConst, nameof(ShouldBypassTenantFilter));
                var currentTenantProp = Expression.Property(dbContextConst, nameof(CurrentTenantId));
                var hasTenant = Expression.NotEqual(currentTenantProp, Expression.Constant(null, typeof(Guid?)));
                var tenantMatches = Expression.Equal(Expression.Convert(tenantIdProp, typeof(Guid?)), currentTenantProp);
                var filterBody = Expression.OrElse(bypassProp, Expression.AndAlso(hasTenant, tenantMatches));
                var lambda = Expression.Lambda(filterBody, parameter);
                modelBuilder.Entity(entityType.ClrType).HasQueryFilter(lambda);
            }
        }

        // Compatibilidade de DateTimeOffset para ORDER BY e filtros em SQLite
        if (Database.IsSqlite())
        {
            var dtoConverter = new ValueConverter<DateTimeOffset, string>(
                v => v.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture),
                v => DateTimeOffset.Parse(v, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind));

            var nullableDtoConverter = new ValueConverter<DateTimeOffset?, string?>(
                v => v.HasValue ? v.Value.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture) : null,
                v => string.IsNullOrWhiteSpace(v) ? null : DateTimeOffset.Parse(v, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind));

            foreach (var entityType in modelBuilder.Model.GetEntityTypes())
            {
                foreach (var property in entityType.GetProperties())
                {
                    if (property.ClrType == typeof(DateTimeOffset))
                    {
                        property.SetValueConverter(dtoConverter);
                    }
                    else if (property.ClrType == typeof(DateTimeOffset?))
                    {
                        property.SetValueConverter(nullableDtoConverter);
                    }
                }
            }
        }
    }

    public override Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
    {
        var now = DateTimeOffset.UtcNow;

        foreach (var entry in ChangeTracker.Entries<EntityBase>())
        {
            if (entry.State == EntityState.Added)
            {
                if (entry.Entity.Id == Guid.Empty)
                    entry.Entity.Id = Guid.NewGuid();
                entry.Entity.CreatedAtUtc = now;
                entry.Entity.UpdatedAtUtc = now;
                entry.Entity.ConcurrencyStamp = Guid.NewGuid();
            }
            else if (entry.State == EntityState.Modified)
            {
                entry.Entity.UpdatedAtUtc = now;
                entry.Entity.ConcurrencyStamp = Guid.NewGuid();
            }
        }

        // Garantir TenantId preenchido automaticamente em entidades novas quando houver contexto
        foreach (var entry in ChangeTracker.Entries<ITenantScoped>())
        {
            if (entry.State == EntityState.Added && entry.Entity.TenantId == Guid.Empty && _tenantContext.TenantId.HasValue)
            {
                entry.Entity.TenantId = _tenantContext.TenantId.Value;
            }
        }

        return base.SaveChangesAsync(cancellationToken);
    }
}
