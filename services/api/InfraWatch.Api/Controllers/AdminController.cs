using System.ComponentModel.DataAnnotations;
using InfraWatch.Api.Configuration;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1")]
[Authorize]
public sealed class AdminController(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    AuditService auditService,
    IOptions<WebhookOptions> webhookOptions,
    VirusTotalScanService virusTotalScanService,
    EventAiAnalysisService eventAiAnalysisService) : ControllerBase
{
    private static readonly Dictionary<string, string> AllowedChannelTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Internal"] = "Internal",
        ["Email"] = "Email",
        ["Webhook"] = "Webhook"
    };

    [HttpGet("users")]
    [RequirePermission(Security.Permissions.UsersManage)]
    public async Task<IActionResult> ListUsers(CancellationToken ct)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.Users
            .Include(u => u.UserRoles).ThenInclude(ur => ur.Role)
            .AsQueryable();

        if (scopedCompanyId.HasValue)
            query = query.Where(u => u.CompanyId == scopedCompanyId.Value);

        var now = DateTimeOffset.UtcNow;
        var onlineUserIds = await db.UserSessions
            .Where(s => s.RevokedAtUtc == null && s.ExpiresAtUtc > now)
            .Select(s => s.UserId)
            .Distinct()
            .ToListAsync(ct);
        var onlineSet = onlineUserIds.ToHashSet();

        var users = await query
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
                IsOnline = onlineSet.Contains(u.Id),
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

        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        Guid? effectiveCompanyId = request.CompanyId ?? tenantContext.CompanyId;
        if (scopedCompanyId.HasValue)
        {
            if (request.CompanyId.HasValue && request.CompanyId.Value != scopedCompanyId.Value)
                return Forbid();
            effectiveCompanyId = scopedCompanyId.Value;
        }
        else if (effectiveCompanyId.HasValue)
        {
            var companyExists = await db.Companies.AnyAsync(c => c.Id == effectiveCompanyId.Value, ct);
            if (!companyExists)
                throw new DomainException("COMPANY_NOT_FOUND", "Empresa informada não encontrada.", StatusCodes.Status404NotFound);
        }

        if (role.Code == RoleCodes.ClientPortal && !effectiveCompanyId.HasValue)
            throw new DomainException("COMPANY_REQUIRED", "Usuários do Portal do Cliente devem estar vinculados a uma empresa.", StatusCodes.Status400BadRequest);

        var user = new User
        {
            TenantId = tenantContext.TenantId.Value,
            CompanyId = effectiveCompanyId,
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
        if (!tenantContext.IsSuperAdmin)
            return Forbid();

        var downloadUrl = request.DownloadUrl.Trim();
        if (!Uri.TryCreate(downloadUrl, UriKind.Absolute, out var parsedUrl) ||
            !string.Equals(parsedUrl.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            throw new DomainException("INVALID_DOWNLOAD_URL",
                "A URL de download da versão do agente deve ser uma URL absoluta com esquema HTTPS.",
                StatusCodes.Status400BadRequest);
        }

        var version = new AgentVersion
        {
            Version = request.Version.Trim(),
            DownloadUrl = downloadUrl,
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

        var rawType = request.ChannelType.Trim();
        if (!AllowedChannelTypes.TryGetValue(rawType, out var canonicalType))
        {
            throw new DomainException("INVALID_CHANNEL_TYPE",
                "Tipo de canal inválido. Valores permitidos: Internal, Email, Webhook.",
                StatusCodes.Status400BadRequest);
        }

        var target = request.Target?.Trim();
        if (canonicalType == "Webhook")
        {
            if (string.IsNullOrWhiteSpace(target) ||
                !Uri.TryCreate(target, UriKind.Absolute, out var uri) ||
                (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp))
            {
                throw new DomainException("INVALID_WEBHOOK_URL",
                    "Informe uma URL HTTP/HTTPS válida para o canal Webhook.",
                    StatusCodes.Status400BadRequest);
            }

            if (!webhookOptions.Value.AllowPrivateNetworks)
            {
                try
                {
                    await NotificationService.ValidateHostNotPrivateAsync(uri.Host, ct);
                }
                catch (NotificationService.SsrfBlockedException ex)
                {
                    throw new DomainException("WEBHOOK_URL_BLOCKED", ex.Message, StatusCodes.Status400BadRequest);
                }
                catch (Exception)
                {
                    throw new DomainException("INVALID_WEBHOOK_HOST",
                        "Não foi possível resolver ou validar o host informado para o Webhook.",
                        StatusCodes.Status400BadRequest);
                }
            }
        }
        else if (canonicalType == "Email")
        {
            if (string.IsNullOrWhiteSpace(target) || !new EmailAddressAttribute().IsValid(target))
            {
                throw new DomainException("INVALID_EMAIL_TARGET",
                    "Informe um endereço de e-mail válido para o canal Email.",
                    StatusCodes.Status400BadRequest);
            }
        }

        var channel = new NotificationChannel
        {
            TenantId = tenantContext.TenantId.Value,
            Name = request.Name.Trim(),
            ChannelType = canonicalType,
            Target = target,
            MinimumSeverity = request.MinimumSeverity,
            IsEnabled = true
        };

        db.NotificationChannels.Add(channel);
        await db.SaveChangesAsync(ct);
        return Created(string.Empty, channel);
    }

    [HttpGet("settings/virustotal")]
    [RequirePermission(Security.Permissions.SettingsManage)]
    public async Task<IActionResult> GetVirusTotalSettings(CancellationToken ct)
    {
        var (apiKey, source) = await virusTotalScanService.ResolveApiKeyAsync(ct);
        return Ok(new
        {
            configured = !string.IsNullOrWhiteSpace(apiKey),
            source,
            maskedKey = VirusTotalScanService.MaskApiKey(apiKey)
        });
    }

    public sealed record UpdateVirusTotalSettingsRequest(string? ApiKey);

    [HttpPut("settings/virustotal")]
    [RequirePermission(Security.Permissions.SettingsManage)]
    public async Task<IActionResult> UpdateVirusTotalSettings([FromBody] UpdateVirusTotalSettingsRequest request, CancellationToken ct)
    {
        if (!tenantContext.TenantId.HasValue)
            throw new DomainException("TENANT_REQUIRED", "Contexto de tenant obrigatório.");

        var sanitizedKey = request.ApiKey?.Trim() ?? string.Empty;
        var existing = await db.SystemSettings.FirstOrDefaultAsync(s => s.Key == VirusTotalScanService.SettingKey, ct);

        if (string.IsNullOrWhiteSpace(sanitizedKey))
        {
            if (existing is not null)
            {
                db.SystemSettings.Remove(existing);
                await db.SaveChangesAsync(ct);
                await auditService.RecordAsync("VIRUSTOTAL_API_KEY_REMOVED", nameof(SystemSetting), existing.Id.ToString(), new { Key = VirusTotalScanService.SettingKey }, ct: ct);
            }

            var (fallbackKey, fallbackSource) = await virusTotalScanService.ResolveApiKeyAsync(ct);
            return Ok(new
            {
                configured = !string.IsNullOrWhiteSpace(fallbackKey),
                source = fallbackSource,
                maskedKey = VirusTotalScanService.MaskApiKey(fallbackKey)
            });
        }

        if (existing is null)
        {
            existing = new SystemSetting
            {
                TenantId = tenantContext.TenantId.Value,
                Key = VirusTotalScanService.SettingKey,
                Value = sanitizedKey,
                Category = "Integrations",
                Description = "Chave da API v3 do VirusTotal para verificação de hashes SHA-256 de processos.",
                IsSecret = true
            };
            db.SystemSettings.Add(existing);
        }
        else
        {
            existing.Value = sanitizedKey;
            existing.Category = "Integrations";
            existing.Description = "Chave da API v3 do VirusTotal para verificação de hashes SHA-256 de processos.";
            existing.IsSecret = true;
        }

        await db.SaveChangesAsync(ct);
        await auditService.RecordAsync("VIRUSTOTAL_API_KEY_UPDATED", nameof(SystemSetting), existing.Id.ToString(), new { existing.Key }, ct: ct);

        return Ok(new
        {
            configured = true,
            source = "Database",
            maskedKey = VirusTotalScanService.MaskApiKey(sanitizedKey)
        });
    }

    [HttpGet("settings/ai")]
    [RequirePermission(Security.Permissions.SettingsManage)]
    public async Task<IActionResult> GetAiSettings(CancellationToken ct)
    {
        var resolved = await eventAiAnalysisService.ResolveSettingsAsync(ct);
        return Ok(new
        {
            configured = !string.IsNullOrWhiteSpace(resolved.ApiKey),
            provider = resolved.Provider,
            model = resolved.Model,
            maskedKey = EventAiAnalysisService.MaskApiKey(resolved.ApiKey),
            source = resolved.Source
        });
    }

    public sealed record UpdateAiSettingsRequest(
        string? Provider,
        string? Model,
        string? ApiKey,
        bool ClearApiKey = false);

    [HttpPut("settings/ai")]
    [RequirePermission(Security.Permissions.SettingsManage)]
    public async Task<IActionResult> UpdateAiSettings([FromBody] UpdateAiSettingsRequest request, CancellationToken ct)
    {
        if (!tenantContext.TenantId.HasValue)
            throw new DomainException("TENANT_REQUIRED", "Contexto de tenant obrigatório.");

        var tenantId = tenantContext.TenantId.Value;
        var provider = EventAiAnalysisService.NormalizeProvider(request.Provider);
        var model = string.IsNullOrWhiteSpace(request.Model)
            ? EventAiAnalysisService.GetDefaultModel(provider)
            : request.Model.Trim();

        await UpsertSystemSettingAsync(
            tenantId,
            EventAiAnalysisService.ProviderSettingKey,
            provider,
            "AI",
            "Provedor de Inteligência Artificial generativa para análise de eventos (Gemini, OpenAI ou Grok).",
            isSecret: false,
            ct);

        await UpsertSystemSettingAsync(
            tenantId,
            EventAiAnalysisService.ModelSettingKey,
            model,
            "AI",
            "Modelo de IA utilizado na análise de eventos do Windows.",
            isSecret: false,
            ct);

        var apiKeyChanged = false;
        var apiKeyRemoved = false;

        if (request.ClearApiKey)
        {
            var existingKey = await db.SystemSettings
                .FirstOrDefaultAsync(s => s.Key == EventAiAnalysisService.ApiKeySettingKey, ct);
            if (existingKey is not null)
            {
                db.SystemSettings.Remove(existingKey);
                apiKeyRemoved = true;
            }
        }
        else if (!string.IsNullOrWhiteSpace(request.ApiKey))
        {
            await UpsertSystemSettingAsync(
                tenantId,
                EventAiAnalysisService.ApiKeySettingKey,
                request.ApiKey.Trim(),
                "AI",
                "Chave de API do provedor de Inteligência Artificial.",
                isSecret: true,
                ct);
            apiKeyChanged = true;
        }

        await db.SaveChangesAsync(ct);

        await auditService.RecordAsync(
            "AI_SETTINGS_UPDATED",
            nameof(SystemSetting),
            EventAiAnalysisService.ProviderSettingKey,
            new { provider, model, apiKeyChanged, apiKeyRemoved },
            ct: ct);

        var resolved = await eventAiAnalysisService.ResolveSettingsAsync(ct);
        return Ok(new
        {
            configured = !string.IsNullOrWhiteSpace(resolved.ApiKey),
            provider = resolved.Provider,
            model = resolved.Model,
            maskedKey = EventAiAnalysisService.MaskApiKey(resolved.ApiKey),
            source = resolved.Source
        });
    }

    private async Task UpsertSystemSettingAsync(
        Guid tenantId,
        string key,
        string value,
        string category,
        string description,
        bool isSecret,
        CancellationToken ct)
    {
        var existing = await db.SystemSettings.FirstOrDefaultAsync(s => s.Key == key, ct);
        if (existing is null)
        {
            db.SystemSettings.Add(new SystemSetting
            {
                TenantId = tenantId,
                Key = key,
                Value = value,
                Category = category,
                Description = description,
                IsSecret = isSecret
            });
        }
        else
        {
            existing.Value = value;
            existing.Category = category;
            existing.Description = description;
            existing.IsSecret = isSecret;
        }
    }
}
