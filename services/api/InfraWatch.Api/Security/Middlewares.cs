using System.Security.Claims;
using System.Text.Json;
using InfraWatch.Api.Data;
using InfraWatch.Contracts.Api;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Security;

public sealed class CorrelationIdMiddleware(RequestDelegate next)
{
    public const string HeaderName = "X-Correlation-Id";

    public async Task InvokeAsync(HttpContext context)
    {
        var correlationId = context.Request.Headers[HeaderName].FirstOrDefault();
        if (string.IsNullOrWhiteSpace(correlationId))
            correlationId = Guid.NewGuid().ToString("N");

        context.TraceIdentifier = correlationId;
        context.Response.OnStarting(() =>
        {
            context.Response.Headers[HeaderName] = correlationId;
            return Task.CompletedTask;
        });

        await next(context);
    }
}

public sealed class SecurityHeadersMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext context)
    {
        context.Response.OnStarting(() =>
        {
            var headers = context.Response.Headers;
            headers["X-Content-Type-Options"] = "nosniff";
            headers["X-Frame-Options"] = "DENY";
            headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
            headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()";
            if (context.Request.Path.StartsWithSegments("/api"))
            {
                headers["Cache-Control"] = "no-store";
            }
            return Task.CompletedTask;
        });

        await next(context);
    }
}

public sealed class TenantContextMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext context, ITenantContext tenantContext)
    {
        if (context.User.Identity?.IsAuthenticated == true)
        {
            var tenantClaim = context.User.FindFirstValue("tenant_id");
            var companyClaim = context.User.FindFirstValue("company_id");
            var userIdClaim = context.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? context.User.FindFirstValue("sub");
            var userName = context.User.FindFirstValue(ClaimTypes.Name) ?? context.User.FindFirstValue("name");
            var isSuperAdmin = string.Equals(context.User.FindFirstValue("is_super_admin"), "true", StringComparison.OrdinalIgnoreCase);
            var permissions = context.User.FindAll("perm").Select(c => c.Value);

            Guid? tenantId = Guid.TryParse(tenantClaim, out var tid) ? tid : null;
            Guid? companyId = Guid.TryParse(companyClaim, out var cid) ? cid : null;
            Guid? userId = Guid.TryParse(userIdClaim, out var uid) ? uid : null;

            // SuperAdmin pode cruzar tenant explicitamente via header X-Tenant-Id
            var bypass = false;
            if (isSuperAdmin)
            {
                var requestedTenant = context.Request.Headers["X-Tenant-Id"].FirstOrDefault();
                if (string.Equals(requestedTenant, "*", StringComparison.Ordinal))
                {
                    bypass = true;
                }
                else if (Guid.TryParse(requestedTenant, out var overrideTenantId))
                {
                    tenantId = overrideTenantId;
                }
            }

            tenantContext.SetContext(tenantId, companyId, userId, userName, isSuperAdmin, permissions, bypass);
        }

        await next(context);
    }
}

public sealed class DomainException(string code, string message, int statusCode = 400) : Exception(message)
{
    public string Code { get; } = code;
    public int StatusCode { get; } = statusCode;
}

public sealed class GlobalExceptionMiddleware(RequestDelegate next, ILogger<GlobalExceptionMiddleware> logger)
{
    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await next(context);
        }
        catch (DomainException dex)
        {
            await WriteErrorAsync(context, dex.StatusCode, dex.Code, dex.Message);
        }
        catch (DbUpdateConcurrencyException)
        {
            await WriteErrorAsync(context, StatusCodes.Status409Conflict, "CONCURRENCY_CONFLICT",
                "O registro foi alterado por outro usuário. Recarregue os dados e tente novamente.");
        }
        catch (UnauthorizedAccessException uex)
        {
            await WriteErrorAsync(context, StatusCodes.Status403Forbidden, "FORBIDDEN",
                string.IsNullOrWhiteSpace(uex.Message) ? "Acesso negado." : uex.Message);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Erro não tratado na requisição {Method} {Path} TraceId={TraceId}",
                context.Request.Method, context.Request.Path, context.TraceIdentifier);
            await WriteErrorAsync(context, StatusCodes.Status500InternalServerError, "INTERNAL_ERROR",
                "Ocorreu um erro interno ao processar a solicitação.");
        }
    }

    private static async Task WriteErrorAsync(HttpContext context, int statusCode, string code, string message)
    {
        if (context.Response.HasStarted)
            return;

        context.Response.StatusCode = statusCode;
        context.Response.ContentType = "application/json; charset=utf-8";

        var payload = new ApiErrorResponse
        {
            Code = code,
            Message = message,
            StatusCode = statusCode,
            TraceId = context.TraceIdentifier,
            TimestampUtc = DateTimeOffset.UtcNow
        };

        await context.Response.WriteAsync(JsonSerializer.Serialize(payload, new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase
        }));
    }
}

[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method, AllowMultiple = true)]
public sealed class RequirePermissionAttribute(string permission) : Attribute, IAuthorizationFilter
{
    public void OnAuthorization(AuthorizationFilterContext context)
    {
        var user = context.HttpContext.User;
        if (user.Identity?.IsAuthenticated != true)
        {
            context.Result = new UnauthorizedObjectResult(new ApiErrorResponse
            {
                Code = "UNAUTHORIZED",
                Message = "Autenticação obrigatória.",
                StatusCode = StatusCodes.Status401Unauthorized,
                TraceId = context.HttpContext.TraceIdentifier
            });
            return;
        }

        var isSuperAdmin = string.Equals(user.FindFirstValue("is_super_admin"), "true", StringComparison.OrdinalIgnoreCase);
        if (isSuperAdmin)
            return;

        var hasPerm = user.FindAll("perm").Any(c => string.Equals(c.Value, permission, StringComparison.OrdinalIgnoreCase));
        if (!hasPerm)
        {
            context.Result = new ObjectResult(new ApiErrorResponse
            {
                Code = "FORBIDDEN",
                Message = $"Permissão necessária: {permission}.",
                StatusCode = StatusCodes.Status403Forbidden,
                TraceId = context.HttpContext.TraceIdentifier
            })
            {
                StatusCode = StatusCodes.Status403Forbidden
            };
        }
    }
}
