using InfraWatch.Api.Data;
using InfraWatch.Api.Services;
using InfraWatch.Contracts.Api;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace InfraWatch.Api.Security;

[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class AgentAuthAttribute : TypeFilterAttribute
{
    public AgentAuthAttribute() : base(typeof(AgentAuthenticationFilter)) { }
}

public sealed class AgentAuthenticationFilter(AgentAuthService agentAuthService, ITenantContext tenantContext) : IAsyncActionFilter
{
    public const string AgentContextItemKey = "AuthenticatedAgentContext";

    public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        var headers = context.HttpContext.Request.Headers;
        var agentId = headers["X-Agent-Id"].FirstOrDefault();
        var credential = headers["X-Agent-Credential"].FirstOrDefault();

        // Também aceita Authorization: Bearer <credential> combinada com X-Agent-Id
        if (string.IsNullOrWhiteSpace(credential))
        {
            var authHeader = headers.Authorization.FirstOrDefault();
            if (!string.IsNullOrWhiteSpace(authHeader) && authHeader.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
            {
                credential = authHeader["Bearer ".Length..].Trim();
            }
        }

        var authContext = await agentAuthService.AuthenticateAgentAsync(agentId, credential, context.HttpContext.RequestAborted);
        if (authContext is null)
        {
            context.Result = new UnauthorizedObjectResult(new ApiErrorResponse
            {
                Code = "AGENT_UNAUTHORIZED",
                Message = "Credenciais de agente ausentes, inválidas ou revogadas.",
                StatusCode = StatusCodes.Status401Unauthorized,
                TraceId = context.HttpContext.TraceIdentifier
            });
            return;
        }

        // Deriva obrigatoriamente TenantId/CompanyId/DeviceId da credencial autenticada
        tenantContext.SetContext(authContext.TenantId, authContext.CompanyId, null, $"Agent:{authContext.DeviceId:N}", false);
        context.HttpContext.Items[AgentContextItemKey] = authContext;

        await next();
    }
}
