using System.Text.Json;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Security;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Services;

public sealed record AuthenticatedAgentContext(Guid TenantId, Guid CompanyId, Guid DeviceId, Guid CredentialId);

public sealed class AgentAuthService(InfraWatchDbContext db, ITenantContext tenantContext, AuditService auditService)
{
    public async Task<EnrollmentTokenCreatedResponse> CreateEnrollmentTokenAsync(
        Guid companyId,
        CreateEnrollmentTokenRequest request,
        CancellationToken ct = default)
    {
        if (!tenantContext.IsCompanyAllowed(companyId))
            throw new DomainException("FORBIDDEN", "Acesso negado à empresa informada.", StatusCodes.Status403Forbidden);

        var company = await db.Companies.FirstOrDefaultAsync(c => c.Id == companyId, ct)
            ?? throw new DomainException("COMPANY_NOT_FOUND", "Empresa não encontrada.", StatusCodes.Status404NotFound);

        if (request.SiteId.HasValue)
        {
            var siteExists = await db.Sites.AnyAsync(s => s.Id == request.SiteId.Value && s.CompanyId == company.Id, ct);
            if (!siteExists)
                throw new DomainException("INVALID_SITE", "Unidade informada não pertence à empresa.", StatusCodes.Status400BadRequest);
        }

        if (request.DepartmentId.HasValue)
        {
            var deptExists = await db.Departments.AnyAsync(d => d.Id == request.DepartmentId.Value && d.CompanyId == company.Id, ct);
            if (!deptExists)
                throw new DomainException("INVALID_DEPARTMENT", "Departamento informado não pertence à empresa.", StatusCodes.Status400BadRequest);
        }

        var plainToken = $"iw_enr_{PasswordHasher.GenerateSecureToken(32)}";
        var tokenHash = PasswordHasher.ComputeSha256Hex(plainToken);
        var expiresAt = DateTimeOffset.UtcNow.AddMinutes(request.ExpiresInMinutes);

        var entity = new EnrollmentToken
        {
            TenantId = company.TenantId,
            CompanyId = company.Id,
            SiteId = request.SiteId,
            DepartmentId = request.DepartmentId,
            CreatedByUserId = tenantContext.UserId,
            TokenHash = tokenHash,
            TokenPrefix = plainToken[..14],
            Description = request.Description,
            DefaultProfile = request.DefaultProfile,
            MaxUses = request.MaxUses,
            ExpiresAtUtc = expiresAt
        };

        db.EnrollmentTokens.Add(entity);
        await db.SaveChangesAsync(ct);

        await auditService.RecordAsync("ENROLLMENT_TOKEN_CREATED", nameof(EnrollmentToken), entity.Id.ToString(),
            new { company.Id, entity.TokenPrefix, entity.MaxUses, entity.ExpiresAtUtc }, company.TenantId, ct);

        return new EnrollmentTokenCreatedResponse
        {
            Id = entity.Id,
            CompanyId = company.Id,
            PlainToken = plainToken,
            TokenPrefix = entity.TokenPrefix,
            MaxUses = entity.MaxUses,
            ExpiresAtUtc = entity.ExpiresAtUtc
        };
    }

    public async Task<AgentEnrollResponse> EnrollAsync(AgentEnrollRequest request, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(request.EnrollmentToken) || string.IsNullOrWhiteSpace(request.MachineFingerprint))
            throw new DomainException("INVALID_ENROLLMENT", "Token de enrollment e MachineFingerprint são obrigatórios.");

        using (tenantContext.BeginBypassScope())
        {
            var tokenHash = PasswordHasher.ComputeSha256Hex(request.EnrollmentToken.Trim());
            var token = await db.EnrollmentTokens.FirstOrDefaultAsync(t => t.TokenHash == tokenHash, ct)
                ?? throw new DomainException("INVALID_TOKEN", "Token de enrollment inválido.", StatusCodes.Status401Unauthorized);

            var now = DateTimeOffset.UtcNow;
            if (token.IsRevoked || token.ExpiresAtUtc <= now || token.UsedCount >= token.MaxUses)
            {
                throw new DomainException("TOKEN_EXPIRED_OR_CONSUMED",
                    "Token de enrollment expirado, revogado ou já utilizado.", StatusCodes.Status401Unauthorized);
            }

            // Consumo atômico com verificação de concorrência
            token.UsedCount += 1;
            token.LastUsedAtUtc = now;

            // Reaproveita dispositivo caso mesmo MachineFingerprint já exista no mesmo tenant
            var device = await db.Devices.FirstOrDefaultAsync(
                d => d.TenantId == token.TenantId && d.MachineFingerprint == request.MachineFingerprint, ct);

            if (device is null)
            {
                device = new Device
                {
                    TenantId = token.TenantId,
                    CompanyId = token.CompanyId,
                    SiteId = token.SiteId,
                    DepartmentId = token.DepartmentId,
                    Hostname = request.Hostname.Trim(),
                    Fqdn = request.Fqdn,
                    DomainOrWorkgroup = request.DomainOrWorkgroup,
                    MachineFingerprint = request.MachineFingerprint.Trim(),
                    BiosUuid = request.BiosUuid,
                    SerialNumber = request.SerialNumber,
                    OperatingSystem = request.OperatingSystem,
                    OsVersion = request.OsVersion,
                    OsBuild = request.OsBuild,
                    Architecture = request.Architecture,
                    IsServer = request.IsServer,
                    Status = DeviceStatus.Online,
                    MonitoringProfile = request.RequestedProfile ?? token.DefaultProfile,
                    PrimaryIpAddress = request.PrimaryIpAddress,
                    PrimaryMacAddress = request.PrimaryMacAddress,
                    TagsJson = request.Tags.Count > 0 ? JsonSerializer.Serialize(request.Tags) : null,
                    EnrolledAtUtc = now,
                    LastSeenAtUtc = now
                };
                db.Devices.Add(device);
            }
            else
            {
                device.Hostname = request.Hostname.Trim();
                device.Fqdn = request.Fqdn;
                device.OperatingSystem = request.OperatingSystem;
                device.OsVersion = request.OsVersion;
                device.OsBuild = request.OsBuild;
                device.PrimaryIpAddress = request.PrimaryIpAddress;
                device.PrimaryMacAddress = request.PrimaryMacAddress;
                device.Status = DeviceStatus.Online;
                device.LastSeenAtUtc = now;
            }

            var installation = await db.AgentInstallations.FirstOrDefaultAsync(a => a.DeviceId == device.Id, ct);
            if (installation is null)
            {
                db.AgentInstallations.Add(new AgentInstallation
                {
                    TenantId = token.TenantId,
                    DeviceId = device.Id,
                    AgentVersion = request.AgentVersion,
                    ConfigVersion = "1",
                    LastSuccessfulSyncUtc = now
                });
            }
            else
            {
                installation.AgentVersion = request.AgentVersion;
                installation.LastSuccessfulSyncUtc = now;
            }

            // Revoga credenciais antigas do dispositivo e emite nova credencial individual
            var oldCreds = await db.AgentCredentials
                .Where(c => c.DeviceId == device.Id && !c.IsRevoked)
                .ToListAsync(ct);
            foreach (var old in oldCreds)
            {
                old.IsRevoked = true;
                old.RevokedAtUtc = now;
                old.RevokedReason = "Re-enrollment do agente";
            }

            var plainCredential = $"iw_agt_{PasswordHasher.GenerateSecureToken(36)}";
            var credential = new AgentCredential
            {
                TenantId = token.TenantId,
                CompanyId = token.CompanyId,
                DeviceId = device.Id,
                CredentialHash = PasswordHasher.ComputeSha256Hex(plainCredential),
                KeyPrefix = plainCredential[..14],
                LastUsedAtUtc = now
            };
            db.AgentCredentials.Add(credential);

            await db.SaveChangesAsync(ct);

            var config = await BuildConfigurationAsync(device, ct);

            await auditService.RecordAsync("AGENT_ENROLLED", nameof(Device), device.Id.ToString(),
                new { device.Hostname, request.AgentVersion, credential.KeyPrefix }, token.TenantId, ct);

            return new AgentEnrollResponse
            {
                TenantId = token.TenantId,
                DeviceId = device.Id,
                AgentToken = plainCredential,
                DeviceStatus = device.Status,
                Configuration = config,
                EnrolledAtUtc = now
            };
        }
    }

    public async Task<AuthenticatedAgentContext?> AuthenticateAgentAsync(
        string? agentIdHeader,
        string? credentialHeader,
        CancellationToken ct = default)
    {
        if (!Guid.TryParse(agentIdHeader, out var deviceId) || string.IsNullOrWhiteSpace(credentialHeader))
            return null;

        using (tenantContext.BeginBypassScope())
        {
            var hash = PasswordHasher.ComputeSha256Hex(credentialHeader.Trim());
            var cred = await db.AgentCredentials.FirstOrDefaultAsync(
                c => c.DeviceId == deviceId && c.CredentialHash == hash && !c.IsRevoked, ct);

            if (cred is null)
                return null;

            cred.LastUsedAtUtc = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync(ct);

            return new AuthenticatedAgentContext(cred.TenantId, cred.CompanyId, cred.DeviceId, cred.Id);
        }
    }

    public async Task<bool> TryRegisterBatchAsync(Guid tenantId, Guid deviceId, Guid batchId, string batchType, CancellationToken ct = default)
    {
        if (batchId == Guid.Empty)
            throw new DomainException("INVALID_BATCH_ID", "BatchId é obrigatório e não pode ser vazio.", StatusCodes.Status400BadRequest);

        var exists = await db.ProcessedBatches.AnyAsync(
            b => b.TenantId == tenantId && b.DeviceId == deviceId && b.BatchId == batchId && b.BatchType == batchType, ct);

        if (exists)
            return false;

        db.ProcessedBatches.Add(new ProcessedBatch
        {
            TenantId = tenantId,
            DeviceId = deviceId,
            BatchId = batchId,
            BatchType = batchType,
            ProcessedAtUtc = DateTimeOffset.UtcNow
        });

        try
        {
            await db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateException)
        {
            // Concorrência / replay simultâneo detectado pelo índice único
            return false;
        }
    }

    public async Task RevokeDeviceCredentialsAsync(Guid deviceId, string reason, CancellationToken ct = default)
    {
        var creds = await db.AgentCredentials.Where(c => c.DeviceId == deviceId && !c.IsRevoked).ToListAsync(ct);
        var now = DateTimeOffset.UtcNow;
        foreach (var cred in creds)
        {
            cred.IsRevoked = true;
            cred.RevokedAtUtc = now;
            cred.RevokedReason = reason;
        }

        await db.SaveChangesAsync(ct);
        await auditService.RecordAsync("AGENT_CREDENTIAL_REVOKED", nameof(Device), deviceId.ToString(), new { reason }, ct: ct);
    }

    public async Task<AgentConfigurationResponse> BuildConfigurationAsync(Device device, CancellationToken ct = default)
    {
        var cfg = await db.AgentConfigurations
            .Where(c => c.DeviceId == device.Id || (c.DeviceId == null && c.CompanyId == device.CompanyId) || (c.DeviceId == null && c.CompanyId == null))
            .OrderByDescending(c => c.DeviceId != null)
            .ThenByDescending(c => c.CompanyId != null)
            .FirstOrDefaultAsync(ct);

        var latestVersion = await db.AgentVersions
            .Where(v => v.IsActive)
            .OrderByDescending(v => v.PublishedAtUtc)
            .FirstOrDefaultAsync(ct);

        AgentUpdateManifestDto? manifest = latestVersion is null
            ? null
            : new AgentUpdateManifestDto
            {
                Version = latestVersion.Version,
                DownloadUrl = latestVersion.DownloadUrl,
                Sha256Checksum = latestVersion.Sha256Checksum,
                FileSizeBytes = latestVersion.FileSizeBytes,
                IsMandatory = latestVersion.IsMandatory,
                ReleaseNotes = latestVersion.ReleaseNotes,
                PublishedAtUtc = latestVersion.PublishedAtUtc
            };

        if (cfg is not null)
        {
            return new AgentConfigurationResponse
            {
                ConfigVersion = cfg.ConfigVersion,
                Profile = cfg.Profile,
                Intervals = new MonitoringIntervalsDto
                {
                    HeartbeatSeconds = cfg.HeartbeatSeconds,
                    TelemetryCollectSeconds = cfg.TelemetryCollectSeconds,
                    TelemetryFlushSeconds = cfg.TelemetryFlushSeconds,
                    InventoryMinutes = cfg.InventoryMinutes,
                    EventsFlushSeconds = cfg.EventsFlushSeconds,
                    ConfigSyncMinutes = cfg.ConfigSyncMinutes,
                    DiagnosticsMinutes = cfg.DiagnosticsMinutes
                },
                CollectHardwareInventory = cfg.CollectHardwareInventory,
                CollectSoftwareInventory = cfg.CollectSoftwareInventory,
                CollectWindowsEvents = cfg.CollectWindowsEvents,
                CollectSecurityPosture = cfg.CollectSecurityPosture,
                CollectServerRoles = cfg.CollectServerRoles,
                CollectBackupStatus = cfg.CollectBackupStatus,
                MaxOfflineQueueSize = cfg.MaxOfflineQueueSize,
                MaxBatchSize = cfg.MaxBatchSize,
                UpdateManifest = manifest
            };
        }

        return new AgentConfigurationResponse
        {
            ConfigVersion = "1",
            Profile = device.MonitoringProfile,
            Intervals = device.MonitoringProfile switch
            {
                MonitoringProfile.Eco => new MonitoringIntervalsDto { HeartbeatSeconds = 60, TelemetryCollectSeconds = 60, TelemetryFlushSeconds = 120, InventoryMinutes = 720 },
                MonitoringProfile.Intensive => new MonitoringIntervalsDto { HeartbeatSeconds = 15, TelemetryCollectSeconds = 10, TelemetryFlushSeconds = 30, InventoryMinutes = 180 },
                MonitoringProfile.Server => new MonitoringIntervalsDto { HeartbeatSeconds = 20, TelemetryCollectSeconds = 15, TelemetryFlushSeconds = 30, InventoryMinutes = 240 },
                _ => new MonitoringIntervalsDto()
            },
            UpdateManifest = manifest
        };
    }
}
