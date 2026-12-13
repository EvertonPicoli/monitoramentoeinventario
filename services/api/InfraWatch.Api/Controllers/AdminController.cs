using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1")]
[Authorize]
public sealed class AdminController(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    AuditService auditService) : ControllerBase
{
    [HttpGet("users")]
    [RequirePermission(Security.Permissions.UsersManage)]
    public async Task<IActionResult> ListUsers(CancellationToken ct)
    {
        var users = await db.Users
            .Include(u => u.UserRoles).ThenInclude(ur => ur.Role)
            .OrderBy(u => u.FullName)
            .Select(u => new
            {
                u.Id,
                u.TenantId,
                u.CompanyId,
                u.FullName,
                u.Email,
                u.IsActive,
                u.IsSuperAdmin,
                u.MfaEnabled,
                u.LastLoginAtUtc,
                u.CreatedAtUtc,
                Roles = u.UserRoles.Where(r => r.Role != null).Select(r => new { r.Role!.Code, r.Role.Name }).ToList()
            })
            .ToListAsync(ct);

        return Ok(users);
    }

    [HttpPost("users")]
    [RequirePermission(Security.Permissions.UsersManage)]
    public async Task<IActionResult> CreateUser([FromBody] CreateUserRequest request, CancellationToken ct)
    {
        if (!tenantContext.TenantId.HasValue)
            throw new DomainException("TENANT_REQUIRED", "Contexto de tenant obrigatório.");

        var normalizedEmail = request.Email.Trim().ToLowerInvariant();
        using (tenantContext.BeginBypassScope())
        {
            if (await db.Users.AnyAsync(u => u.NormalizedEmail == normalizedEmail, ct))
                throw new DomainException("EMAIL_IN_USE", "Já existe um usuário cadastrado com este e-mail.", StatusCodes.Status409Conflict);
        }

        var role = await db.Roles.FirstOrDefaultAsync(r => r.Code == request.RoleCode.Trim().ToUpperInvariant(), ct)
            ?? throw new DomainException("ROLE_NOT_FOUND", $"Perfil '{request.RoleCode}' não encontrado.");

        if (role.Code == RoleCodes.SuperAdmin && !tenantContext.IsSuperAdmin)
            throw new DomainException("FORBIDDEN_ROLE", "Apenas Superadministradores podem criar outro Superadministrador.", StatusCodes.Status403Forbidden);

        var user = new User
        {
            TenantId = tenantContext.TenantId.Value,
            CompanyId = request.CompanyId ?? tenantContext.CompanyId,
            FullName = request.FullName.Trim(),
            Email = normalizedEmail,
            NormalizedEmail = normalizedEmail,
            PasswordHash = PasswordHasher.HashPassword(request.Password),
            IsActive = true,
            IsSuperAdmin = role.Code == RoleCodes.SuperAdmin
        };

        db.Users.Add(user);
        db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = role.Id });
        await db.SaveChangesAsync(ct);

        await auditService.RecordAsync("USER_CREATED", nameof(User), user.Id.ToString(), new { user.Email, role.Code }, ct: ct);
        return Created(string.Empty, new { user.Id, user.FullName, user.Email, Role = role.Code });
    }

    [HttpGet("roles")]
    [RequirePermission(Security.Permissions.UsersManage)]
    public async Task<IActionResult> ListRoles(CancellationToken ct)
    {
        var roles = await db.Roles
            .Include(r => r.RolePermissions).ThenInclude(rp => rp.Permission)
            .OrderBy(r => r.Name)
            .Select(r => new
            {
                r.Id,
                r.Code,
                r.Name,
                r.Description,
                Permissions = r.RolePermissions.Where(rp => rp.Permission != null).Select(rp => rp.Permission!.Code).ToList()
            })
            .ToListAsync(ct);

        return Ok(roles);
    }

    [HttpGet("audit-logs")]
    [RequirePermission(Security.Permissions.AuditRead)]
    public async Task<IActionResult> ListAuditLogs([FromQuery] int take = 100, CancellationToken ct = default)
    {
        var logs = await db.AuditLogs
            .OrderByDescending(l => l.OccurredAtUtc)
            .Take(Math.Clamp(take, 1, 500))
            .ToListAsync(ct);

        return Ok(logs);
    }

    [HttpGet("agents/versions")]
    [RequirePermission(Security.Permissions.AgentsManage)]
    public async Task<IActionResult> ListAgentVersions(CancellationToken ct)
    {
        var versions = await db.AgentVersions.OrderByDescending(v => v.PublishedAtUtc).ToListAsync(ct);
        return Ok(versions);
    }

    [HttpPost("agents/versions")]
    [RequirePermission(Security.Permissions.AgentsManage)]
    public async Task<IActionResult> CreateAgentVersion([FromBody] CreateAgentVersionRequest request, CancellationToken ct)
    {
        var version = new AgentVersion
        {
            Version = request.Version.Trim(),
            DownloadUrl = request.DownloadUrl.Trim(),
            Sha256Checksum = request.Sha256Checksum.Trim().ToLowerInvariant(),
            FileSizeBytes = request.FileSizeBytes,
            IsMandatory = request.IsMandatory,
            ReleaseNotes = request.ReleaseNotes?.Trim(),
            IsActive = true,
            PublishedAtUtc = DateTimeOffset.UtcNow
        };

        db.AgentVersions.Add(version);
        await db.SaveChangesAsync(ct);
        await auditService.RecordAsync("AGENT_VERSION_PUBLISHED", nameof(AgentVersion), version.Id.ToString(), new { version.Version }, ct: ct);
        return Created(string.Empty, version);
    }

    [HttpGet("platform/observability")]
    [RequirePermission(Security.Permissions.AuditRead)]
    public async Task<IActionResult> GetObservability(CancellationToken ct)
    {
        var now = DateTimeOffset.UtcNow;
        var lastHour = now.AddHours(-1);

        return Ok(new
        {
            TimestampUtc = now,
            DatabaseProvider = db.Database.ProviderName,
            Counts = new
            {
                Devices = await db.Devices.CountAsync(ct),
                Sensors = await db.Sensors.CountAsync(ct),
                ReadingsLastHour = await db.SensorReadings.CountAsync(r => r.CollectedAtUtc >= lastHour, ct),
                HeartbeatsLastHour = await db.DeviceHeartbeats.CountAsync(h => h.ReceivedAtUtc >= lastHour, ct),
                PendingNotifications = await db.NotificationDeliveries.CountAsync(n => n.Status == "Pending", ct),
                FailedNotifications = await db.NotificationDeliveries.CountAsync(n => n.Status == "Failed" || n.Status == "Blocked", ct)
            }
        });
    }

    [HttpGet("settings")]
    [RequirePermission(Security.Permissions.SettingsManage)]
    public async Task<IActionResult> ListSettings(CancellationToken ct)
    {
        var settings = await db.SystemSettings
            .OrderBy(s => s.Category)
            .ThenBy(s => s.Key)
            .Select(s => new
            {
                s.Id,
                s.Key,
                Value = s.IsSecret ? "********" : s.Value,
                s.Category,
                s.Description,
                s.IsSecret,
                s.UpdatedAtUtc
            })
            .ToListAsync(ct);

        var channels = await db.NotificationChannels.OrderBy(c => c.Name).ToListAsync(ct);
        return Ok(new { Settings = settings, NotificationChannels = channels });
    }

    [HttpPut("settings")]
    [RequirePermission(Security.Permissions.SettingsManage)]
    public async Task<IActionResult> UpsertSetting([FromBody] UpsertSettingRequest request, CancellationToken ct)
    {
        if (!tenantContext.TenantId.HasValue)
            throw new DomainException("TENANT_REQUIRED", "Contexto de tenant obrigatório.");

        var key = request.Key.Trim();
        var existing = await db.SystemSettings.FirstOrDefaultAsync(s => s.Key == key, ct);
        if (existing is null)
        {
            existing = new SystemSetting
            {
                TenantId = tenantContext.TenantId.Value,
                Key = key,
                Value = request.Value,
                Category = request.Category.Trim(),
                Description = request.Description?.Trim(),
                IsSecret = request.IsSecret
            };
            db.SystemSettings.Add(existing);
        }
        else
        {
            existing.Value = request.Value;
            existing.Category = request.Category.Trim();
            existing.Description = request.Description?.Trim();
            existing.IsSecret = request.IsSecret;
        }

        await db.SaveChangesAsync(ct);
        await auditService.RecordAsync("SETTING_UPDATED", nameof(SystemSetting), existing.Id.ToString(), new { existing.Key }, ct: ct);
        return Ok(new { existing.Id, existing.Key, Value = existing.IsSecret ? "********" : existing.Value });
    }

    [HttpPost("settings/notification-channels")]
    [RequirePermission(Security.Permissions.SettingsManage)]
    public async Task<IActionResult> CreateNotificationChannel([FromBody] CreateNotificationChannelRequest request, CancellationToken ct)
    {
        if (!tenantContext.TenantId.HasValue)
            throw new DomainException("TENANT_REQUIRED", "Contexto de tenant obrigatório.");

        var channel = new NotificationChannel
        {
            TenantId = tenantContext.TenantId.Value,
            Name = request.Name.Trim(),
            ChannelType = request.ChannelType.Trim(),
            Target = request.Target?.Trim(),
            MinimumSeverity = request.MinimumSeverity,
            IsEnabled = true
        };

        db.NotificationChannels.Add(channel);
        await db.SaveChangesAsync(ct);
        return Created(string.Empty, channel);
    }
}
