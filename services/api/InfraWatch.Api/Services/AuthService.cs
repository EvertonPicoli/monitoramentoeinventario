using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using InfraWatch.Api.Configuration;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Security;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;

namespace InfraWatch.Api.Services;

public sealed class AuthService(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    IOptions<JwtOptions> jwtOptions,
    AuditService auditService,
    IHostEnvironment environment)
{
    private readonly JwtOptions _jwt = jwtOptions.Value;

    public async Task<AuthStatusResponse> GetStatusAsync(CancellationToken ct = default)
    {
        using (tenantContext.BeginBypassScope())
        {
            var hasUsers = await db.Users.AnyAsync(ct);
            return new AuthStatusResponse(hasUsers, true, "1.0.0-enterprise");
        }
    }

    public async Task<AuthTokenResponse> BootstrapAdminAsync(
        BootstrapAdminRequest request,
        string? ipAddress,
        string? userAgent,
        CancellationToken ct = default)
    {
        using (tenantContext.BeginBypassScope())
        {
            if (await db.Users.AnyAsync(ct))
            {
                throw new DomainException("BOOTSTRAP_ALREADY_COMPLETED",
                    "O administrador inicial já foi configurado. Este endpoint está desabilitado.",
                    StatusCodes.Status409Conflict);
            }

            var slug = GenerateSlug(request.OrganizationName);
            var tenant = new Tenant
            {
                Name = request.OrganizationName.Trim(),
                Slug = slug,
                IsActive = true,
                Plan = "Enterprise"
            };
            db.Tenants.Add(tenant);

            var company = new Company
            {
                TenantId = tenant.Id,
                Name = request.OrganizationName.Trim(),
                ContactEmail = request.Email.Trim().ToLowerInvariant(),
                IsActive = true
            };
            db.Companies.Add(company);

            var defaultSite = new Site
            {
                TenantId = tenant.Id,
                CompanyId = company.Id,
                Name = "Matriz",
                Code = "HQ",
                TimeZone = "America/Sao_Paulo",
                IsActive = true
            };
            db.Sites.Add(defaultSite);

            var normalizedEmail = request.Email.Trim().ToLowerInvariant();
            var user = new User
            {
                TenantId = tenant.Id,
                CompanyId = company.Id,
                FullName = request.FullName.Trim(),
                Email = normalizedEmail,
                NormalizedEmail = normalizedEmail,
                PasswordHash = PasswordHasher.HashPassword(request.Password),
                IsActive = true,
                IsSuperAdmin = true,
                LastLoginAtUtc = DateTimeOffset.UtcNow
            };
            db.Users.Add(user);

            var superAdminRole = await db.Roles.FirstOrDefaultAsync(r => r.Code == RoleCodes.SuperAdmin, ct);
            if (superAdminRole is not null)
            {
                db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = superAdminRole.Id });
            }

            // Regras padrão de alerta para o novo tenant
            SeedDefaultAlertRules(tenant.Id);

            await db.SaveChangesAsync(ct);

            await auditService.RecordAsync("BOOTSTRAP_ADMIN", nameof(User), user.Id.ToString(),
                new { user.Email, tenant.Name }, tenant.Id, ct);

            return await IssueTokensForUserAsync(user, ipAddress, userAgent, ct);
        }
    }

    public async Task<AuthTokenResponse> LoginAsync(
        LoginRequest request,
        string? ipAddress,
        string? userAgent,
        CancellationToken ct = default)
    {
        using (tenantContext.BeginBypassScope())
        {
            var normalizedEmail = request.Email.Trim().ToLowerInvariant();
            var user = await db.Users
                .Include(u => u.UserRoles)
                    .ThenInclude(ur => ur.Role)
                        .ThenInclude(r => r!.RolePermissions)
                            .ThenInclude(rp => rp.Permission)
                .FirstOrDefaultAsync(u => u.NormalizedEmail == normalizedEmail, ct);

            if (user is null || !user.IsActive)
                throw new DomainException("INVALID_CREDENTIALS", "E-mail ou senha inválidos.", StatusCodes.Status401Unauthorized);

            if (user.LockoutEndUtc.HasValue && user.LockoutEndUtc > DateTimeOffset.UtcNow)
                throw new DomainException("ACCOUNT_LOCKED", "Conta temporariamente bloqueada por excesso de tentativas. Tente novamente mais tarde.", StatusCodes.Status423Locked);

            if (!PasswordHasher.VerifyPassword(request.Password, user.PasswordHash))
            {
                user.FailedLoginAttempts++;
                if (user.FailedLoginAttempts >= 5)
                {
                    user.LockoutEndUtc = DateTimeOffset.UtcNow.AddMinutes(15);
                    user.FailedLoginAttempts = 0;
                }
                await db.SaveChangesAsync(ct);
                throw new DomainException("INVALID_CREDENTIALS", "E-mail ou senha inválidos.", StatusCodes.Status401Unauthorized);
            }

            if (user.MfaEnabled)
            {
                if (string.IsNullOrWhiteSpace(request.MfaCode))
                {
                    return new AuthTokenResponse { RequiresMfa = true };
                }

                if (string.IsNullOrWhiteSpace(user.MfaSecretBase32) || !TotpHelper.VerifyCode(user.MfaSecretBase32, request.MfaCode))
                {
                    user.FailedLoginAttempts++;
                    if (user.FailedLoginAttempts >= 5)
                    {
                        user.LockoutEndUtc = DateTimeOffset.UtcNow.AddMinutes(15);
                        user.FailedLoginAttempts = 0;
                    }
                    await db.SaveChangesAsync(ct);
                    throw new DomainException("INVALID_MFA_CODE", "Código MFA inválido ou expirado.", StatusCodes.Status401Unauthorized);
                }
            }

            user.FailedLoginAttempts = 0;
            user.LockoutEndUtc = null;
            user.LastLoginAtUtc = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync(ct);

            await auditService.RecordAsync("USER_LOGIN", nameof(User), user.Id.ToString(),
                new { user.Email, IpAddress = ipAddress }, user.TenantId, ct);

            return await IssueTokensForUserAsync(user, ipAddress, userAgent, ct);
        }
    }

    public async Task<UserProfileDto> GetProfileAsync(Guid userId, CancellationToken ct = default)
    {
        using (tenantContext.BeginBypassScope())
        {
            var user = await db.Users
                .Include(u => u.UserRoles)
                    .ThenInclude(ur => ur.Role)
                        .ThenInclude(r => r!.RolePermissions)
                            .ThenInclude(rp => rp.Permission)
                .FirstOrDefaultAsync(u => u.Id == userId, ct)
                ?? throw new DomainException("USER_NOT_FOUND", "Usuário não encontrado.", StatusCodes.Status404NotFound);

            var companyName = user.CompanyId.HasValue
                ? await db.Companies
                    .AsNoTracking()
                    .Where(c => c.Id == user.CompanyId.Value)
                    .Select(c => c.Name)
                    .FirstOrDefaultAsync(ct)
                : null;

            return BuildProfile(user, companyName);
        }
    }

    public async Task LogoutAsync(Guid userId, string? refreshToken, CancellationToken ct = default)
    {
        using (tenantContext.BeginBypassScope())
        {
            if (!string.IsNullOrWhiteSpace(refreshToken))
            {
                var hash = PasswordHasher.ComputeSha256Hex(refreshToken);
                var session = await db.UserSessions.FirstOrDefaultAsync(s => s.UserId == userId && s.RefreshTokenHash == hash, ct);
                if (session is not null)
                {
                    session.RevokedAtUtc = DateTimeOffset.UtcNow;
                    session.RevokedReason = "Logout explícito";
                }
            }
            else
            {
                var sessions = await db.UserSessions.Where(s => s.UserId == userId && s.RevokedAtUtc == null).ToListAsync(ct);
                foreach (var s in sessions)
                {
                    s.RevokedAtUtc = DateTimeOffset.UtcNow;
                    s.RevokedReason = "Logout global";
                }
            }

            await db.SaveChangesAsync(ct);
        }
    }

    public async Task<MfaSetupResponse> SetupMfaAsync(Guid userId, MfaSetupRequest? request = null, CancellationToken ct = default)
    {
        using (tenantContext.BeginBypassScope())
        {
            var user = await db.Users.FirstOrDefaultAsync(u => u.Id == userId, ct)
                ?? throw new DomainException("USER_NOT_FOUND", "Usuário não encontrado.", StatusCodes.Status404NotFound);

            if (user.MfaEnabled)
            {
                var passwordValid = !string.IsNullOrWhiteSpace(request?.CurrentPassword) &&
                                    PasswordHasher.VerifyPassword(request.CurrentPassword, user.PasswordHash);
                var totpValid = !string.IsNullOrWhiteSpace(request?.CurrentMfaCode) &&
                                !string.IsNullOrWhiteSpace(user.MfaSecretBase32) &&
                                TotpHelper.VerifyCode(user.MfaSecretBase32, request.CurrentMfaCode);

                if (!passwordValid && !totpValid)
                {
                    throw new DomainException("MFA_ALREADY_ENABLED",
                        "O MFA já está habilitado. Informe a senha atual ou o código TOTP vigente para reconfigurar.",
                        StatusCodes.Status400BadRequest);
                }
            }

            var secret = TotpHelper.GenerateSecretBase32();
            user.MfaSecretBase32 = secret;
            await db.SaveChangesAsync(ct);

            var uri = TotpHelper.BuildOtpAuthUri("InfraWatch Enterprise", user.Email, secret);
            return new MfaSetupResponse(secret, uri);
        }
    }

    public async Task VerifyAndEnableMfaAsync(Guid userId, string code, CancellationToken ct = default)
    {
        using (tenantContext.BeginBypassScope())
        {
            var user = await db.Users.FirstOrDefaultAsync(u => u.Id == userId, ct)
                ?? throw new DomainException("USER_NOT_FOUND", "Usuário não encontrado.", StatusCodes.Status404NotFound);

            if (string.IsNullOrWhiteSpace(user.MfaSecretBase32))
                throw new DomainException("MFA_NOT_INITIALIZED", "Configure o MFA antes de validar o código.", StatusCodes.Status400BadRequest);

            if (!TotpHelper.VerifyCode(user.MfaSecretBase32, code))
                throw new DomainException("INVALID_MFA_CODE", "Código TOTP inválido.", StatusCodes.Status400BadRequest);

            user.MfaEnabled = true;
            await db.SaveChangesAsync(ct);

            await auditService.RecordAsync("MFA_ENABLED", nameof(User), user.Id.ToString(), null, user.TenantId, ct);
        }
    }

    public byte[] GetSigningKeyBytes()
    {
        if (!string.IsNullOrWhiteSpace(_jwt.Secret) && _jwt.Secret.Length >= 32)
            return Encoding.UTF8.GetBytes(_jwt.Secret);

        if (environment.IsDevelopment())
        {
            // Chave efêmera somente em ambiente de desenvolvimento local quando não configurada
            return DevEphemeralKey;
        }

        throw new InvalidOperationException("Jwt:Secret deve estar configurado com pelo menos 32 caracteres em ambiente não-desenvolvimento.");
    }

    public static byte[] GetDevEphemeralKeyBytes() => DevEphemeralKey;

    private static readonly byte[] DevEphemeralKey = System.Security.Cryptography.RandomNumberGenerator.GetBytes(64);

    private async Task<AuthTokenResponse> IssueTokensForUserAsync(
        User user,
        string? ipAddress,
        string? userAgent,
        CancellationToken ct)
    {
        var loadedUser = await db.Users
            .Include(u => u.UserRoles)
                .ThenInclude(ur => ur.Role)
                    .ThenInclude(r => r!.RolePermissions)
                        .ThenInclude(rp => rp.Permission)
            .FirstAsync(u => u.Id == user.Id, ct);

        var companyName = loadedUser.CompanyId.HasValue
            ? await db.Companies
                .AsNoTracking()
                .Where(c => c.Id == loadedUser.CompanyId.Value)
                .Select(c => c.Name)
                .FirstOrDefaultAsync(ct)
            : null;

        var profile = BuildProfile(loadedUser, companyName);
        var now = DateTimeOffset.UtcNow;
        var expires = now.AddMinutes(Math.Max(5, _jwt.AccessTokenMinutes));

        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, loadedUser.Id.ToString()),
            new(ClaimTypes.NameIdentifier, loadedUser.Id.ToString()),
            new(ClaimTypes.Name, loadedUser.FullName),
            new(ClaimTypes.Email, loadedUser.Email),
            new("tenant_id", loadedUser.TenantId.ToString()),
            new("is_super_admin", loadedUser.IsSuperAdmin ? "true" : "false")
        };

        if (loadedUser.CompanyId.HasValue)
            claims.Add(new Claim("company_id", loadedUser.CompanyId.Value.ToString()));

        foreach (var role in profile.Roles)
            claims.Add(new Claim(ClaimTypes.Role, role));

        foreach (var perm in profile.Permissions)
            claims.Add(new Claim("perm", perm));

        var key = new SymmetricSecurityKey(GetSigningKeyBytes());
        var creds = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);

        var jwtToken = new JwtSecurityToken(
            issuer: _jwt.Issuer,
            audience: _jwt.Audience,
            claims: claims,
            notBefore: now.UtcDateTime,
            expires: expires.UtcDateTime,
            signingCredentials: creds);

        var accessToken = new JwtSecurityTokenHandler().WriteToken(jwtToken);
        var refreshToken = PasswordHasher.GenerateSecureToken(48);

        var session = new UserSession
        {
            TenantId = loadedUser.TenantId,
            UserId = loadedUser.Id,
            RefreshTokenHash = PasswordHasher.ComputeSha256Hex(refreshToken),
            IpAddress = ipAddress,
            UserAgent = userAgent?.Length > 300 ? userAgent[..300] : userAgent,
            ExpiresAtUtc = now.AddDays(Math.Max(1, _jwt.RefreshTokenDays))
        };
        db.UserSessions.Add(session);
        await db.SaveChangesAsync(ct);

        return new AuthTokenResponse
        {
            AccessToken = accessToken,
            RefreshToken = refreshToken,
            ExpiresAtUtc = expires,
            RequiresMfa = false,
            User = profile
        };
    }

    private static UserProfileDto BuildProfile(User user, string? companyName)
    {
        var roles = user.UserRoles
            .Where(ur => ur.Role is not null)
            .Select(ur => ur.Role!.Code)
            .Distinct()
            .ToArray();

        var permissions = user.IsSuperAdmin
            ? Security.Permissions.All.Select(p => p.Code).ToArray()
            : user.UserRoles
                .Where(ur => ur.Role is not null)
                .SelectMany(ur => ur.Role!.RolePermissions)
                .Where(rp => rp.Permission is not null)
                .Select(rp => rp.Permission!.Code)
                .Distinct()
                .ToArray();

        return new UserProfileDto
        {
            Id = user.Id,
            TenantId = user.TenantId,
            CompanyId = user.CompanyId,
            CompanyName = companyName,
            FullName = user.FullName,
            Email = user.Email,
            IsSuperAdmin = user.IsSuperAdmin,
            MfaEnabled = user.MfaEnabled,
            Roles = roles,
            Permissions = permissions
        };
    }

    private void SeedDefaultAlertRules(Guid tenantId)
    {
        db.AlertRules.AddRange(
            new AlertRule
            {
                TenantId = tenantId,
                Name = "Temperatura de CPU Crítica",
                Description = "Dispara quando a temperatura da CPU ultrapassa 88 °C.",
                RuleType = "ThresholdUpper",
                SensorCategory = InfraWatch.Contracts.Enums.SensorCategory.Cpu,
                SensorType = InfraWatch.Contracts.Enums.SensorType.Temperature,
                ThresholdValue = 88,
                HysteresisValue = 3,
                CooldownMinutes = 15,
                Severity = InfraWatch.Contracts.Enums.AlertSeverity.Critical
            },
            new AlertRule
            {
                TenantId = tenantId,
                Name = "Uso de Disco Elevado",
                Description = "Dispara quando o uso de disco ultrapassa 90%.",
                RuleType = "ThresholdUpper",
                SensorCategory = InfraWatch.Contracts.Enums.SensorCategory.Storage,
                SensorType = InfraWatch.Contracts.Enums.SensorType.Percentage,
                ThresholdValue = 90,
                HysteresisValue = 2,
                CooldownMinutes = 30,
                Severity = InfraWatch.Contracts.Enums.AlertSeverity.Warning
            },
            new AlertRule
            {
                TenantId = tenantId,
                Name = "Uso de Memória Crítico",
                Description = "Dispara quando o uso de memória RAM ultrapassa 92%.",
                RuleType = "ThresholdUpper",
                SensorCategory = InfraWatch.Contracts.Enums.SensorCategory.Memory,
                SensorType = InfraWatch.Contracts.Enums.SensorType.Load,
                ThresholdValue = 92,
                HysteresisValue = 3,
                CooldownMinutes = 15,
                Severity = InfraWatch.Contracts.Enums.AlertSeverity.Warning
            },
            new AlertRule
            {
                TenantId = tenantId,
                Name = "Equipamento Offline",
                Description = "Dispara quando o agente para de enviar heartbeat.",
                RuleType = "DeviceOffline",
                CooldownMinutes = 30,
                Severity = InfraWatch.Contracts.Enums.AlertSeverity.Critical
            },
            new AlertRule
            {
                TenantId = tenantId,
                Name = "Alteração de Hardware Detectada",
                Description = "Notifica quando há divergência entre hardware detectado e inventário oficial.",
                RuleType = "HardwareChange",
                CooldownMinutes = 5,
                Severity = InfraWatch.Contracts.Enums.AlertSeverity.Warning
            }
        );
    }

    private static string GenerateSlug(string name)
    {
        var clean = new string(name.ToLowerInvariant().Where(c => char.IsLetterOrDigit(c) || c == '-' || c == ' ').ToArray())
            .Trim()
            .Replace(' ', '-');
        return string.IsNullOrWhiteSpace(clean) ? $"tenant-{Guid.NewGuid():N}"[..16] : clean;
    }
}
