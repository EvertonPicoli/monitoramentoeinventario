using InfraWatch.Api.Data;
using InfraWatch.Api.Dtos;
using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1/auth")]
public sealed class AuthController(AuthService authService, InfraWatchDbContext db, ITenantContext tenantContext) : ControllerBase
{
    [HttpGet("status")]
    [AllowAnonymous]
    public async Task<ActionResult<AuthStatusResponse>> GetStatus(CancellationToken ct)
        => Ok(await authService.GetStatusAsync(ct));

    [HttpPost("bootstrap-admin")]
    [AllowAnonymous]
    [EnableRateLimiting("AuthPolicy")]
    public async Task<ActionResult<AuthTokenResponse>> BootstrapAdmin([FromBody] BootstrapAdminRequest request, CancellationToken ct)
    {
        var ip = HttpContext.Connection.RemoteIpAddress?.ToString();
        var ua = Request.Headers.UserAgent.FirstOrDefault();
        var result = await authService.BootstrapAdminAsync(request, ip, ua, ct);
        return Created(string.Empty, result);
    }

    [HttpPost("login")]
    [AllowAnonymous]
    [EnableRateLimiting("AuthPolicy")]
    public async Task<ActionResult<AuthTokenResponse>> Login([FromBody] LoginRequest request, CancellationToken ct)
    {
        var ip = HttpContext.Connection.RemoteIpAddress?.ToString();
        var ua = Request.Headers.UserAgent.FirstOrDefault();
        return Ok(await authService.LoginAsync(request, ip, ua, ct));
    }

    [HttpPost("logout")]
    [Authorize]
    public async Task<IActionResult> Logout([FromBody] LogoutRequest? request, CancellationToken ct)
    {
        if (!tenantContext.UserId.HasValue) return Unauthorized();
        await authService.LogoutAsync(tenantContext.UserId.Value, request?.RefreshToken, ct);
        return NoContent();
    }

    [HttpGet("me")]
    [Authorize]
    public async Task<ActionResult<UserProfileDto>> Me(CancellationToken ct)
    {
        if (!tenantContext.UserId.HasValue) return Unauthorized();
        return Ok(await authService.GetProfileAsync(tenantContext.UserId.Value, ct));
    }

    [HttpGet("sessions")]
    [Authorize]
    public async Task<IActionResult> Sessions(CancellationToken ct)
    {
        if (!tenantContext.UserId.HasValue) return Unauthorized();
        var sessions = await db.UserSessions
            .Where(s => s.UserId == tenantContext.UserId.Value)
            .OrderByDescending(s => s.CreatedAtUtc)
            .Take(25)
            .Select(s => new
            {
                s.Id,
                s.IpAddress,
                s.UserAgent,
                s.CreatedAtUtc,
                s.ExpiresAtUtc,
                s.RevokedAtUtc,
                s.RevokedReason,
                IsActive = s.RevokedAtUtc == null && s.ExpiresAtUtc > DateTimeOffset.UtcNow
            })
            .ToListAsync(ct);

        return Ok(sessions);
    }

    [HttpDelete("sessions/{sessionId:guid}")]
    [Authorize]
    public async Task<IActionResult> RevokeSession(Guid sessionId, CancellationToken ct)
    {
        if (!tenantContext.UserId.HasValue) return Unauthorized();
        var session = await db.UserSessions.FirstOrDefaultAsync(
            s => s.Id == sessionId && s.UserId == tenantContext.UserId.Value, ct);
        if (session is null) return NotFound();

        session.RevokedAtUtc = DateTimeOffset.UtcNow;
        session.RevokedReason = "Revogada pelo usuário";
        await db.SaveChangesAsync(ct);
        return NoContent();
    }

    [HttpPost("mfa/setup")]
    [Authorize]
    public async Task<ActionResult<MfaSetupResponse>> SetupMfa([FromBody] MfaSetupRequest? request = null, CancellationToken ct = default)
    {
        if (!tenantContext.UserId.HasValue) return Unauthorized();
        return Ok(await authService.SetupMfaAsync(tenantContext.UserId.Value, request, ct));
    }

    [HttpPost("mfa/verify")]
    [Authorize]
    public async Task<IActionResult> VerifyMfa([FromBody] MfaVerifyRequest request, CancellationToken ct)
    {
        if (!tenantContext.UserId.HasValue) return Unauthorized();
        await authService.VerifyAndEnableMfaAsync(tenantContext.UserId.Value, request.Code, ct);
        return Ok(new { message = "MFA habilitado com sucesso." });
    }
}
