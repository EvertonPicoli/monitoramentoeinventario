using System.Runtime.Versioning;
using System.ServiceProcess;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Contracts.Agent;
using Microsoft.Extensions.Logging;

namespace InfraWatch.Agent.Collectors.Server;

[SupportedOSPlatform("windows")]
public sealed class WindowsServerRoleCollector : IServerRoleCollector
{
    private static readonly (string RoleName, string DisplayName, string ServicePrefix, bool ExactMatch)[] KnownRoles =
    [
        ("AD-Domain-Services", "Active Directory Domain Services (NTDS)", "NTDS", true),
        ("DNS", "Windows DNS Server", "DNS", true),
        ("DHCP", "Windows DHCP Server", "DHCPServer", true),
        ("IIS", "Internet Information Services (W3SVC)", "W3SVC", true),
        ("SQL-Server", "Microsoft SQL Server", "MSSQLSERVER", true),
        ("SQL-Server-Named", "Microsoft SQL Server (Named Instance)", "MSSQL$", false),
        ("Hyper-V", "Hyper-V Virtual Machine Management (vmms)", "vmms", true)
    ];

    private readonly ILogger<WindowsServerRoleCollector> _logger;

    public WindowsServerRoleCollector(ILogger<WindowsServerRoleCollector> logger)
    {
        _logger = logger;
    }

    public Task<IReadOnlyList<ServerRoleStatusDto>> CollectAsync(CancellationToken cancellationToken = default)
    {
        var results = new List<ServerRoleStatusDto>();
        var checkedAt = DateTimeOffset.UtcNow;

        ServiceController[] services;
        try
        {
            services = ServiceController.GetServices();
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Falha ao enumerar serviços Windows para detecção de Server Roles.");
            return Task.FromResult<IReadOnlyList<ServerRoleStatusDto>>(results);
        }

        try
        {
            foreach (var role in KnownRoles)
            {
                cancellationToken.ThrowIfCancellationRequested();

                var matched = services.Where(s =>
                    role.ExactMatch
                        ? s.ServiceName.Equals(role.ServicePrefix, StringComparison.OrdinalIgnoreCase)
                        : s.ServiceName.StartsWith(role.ServicePrefix, StringComparison.OrdinalIgnoreCase))
                    .ToList();

                foreach (var svc in matched)
                {
                    var statusText = SafeGetStatus(svc);
                    var roleKey = role.ExactMatch ? role.RoleName : $"{role.RoleName}:{svc.ServiceName}";
                    var display = role.ExactMatch ? role.DisplayName : $"{role.DisplayName} ({svc.ServiceName})";

                    results.Add(new ServerRoleStatusDto
                    {
                        RoleName = roleKey,
                        DisplayName = display,
                        IsInstalled = true,
                        Status = statusText,
                        HealthSummary = statusText == "Running"
                            ? $"Serviço '{svc.ServiceName}' em execução."
                            : $"Serviço '{svc.ServiceName}' no estado '{statusText}'.",
                        CheckedAtUtc = checkedAt,
                        Metrics = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
                        {
                            ["serviceName"] = svc.ServiceName,
                            ["serviceDisplayName"] = svc.DisplayName,
                            ["startType"] = SafeGetStartType(svc)
                        }
                    });
                }
            }
        }
        finally
        {
            foreach (var svc in services)
            {
                svc.Dispose();
            }
        }

        return Task.FromResult<IReadOnlyList<ServerRoleStatusDto>>(results);
    }

    private static string SafeGetStatus(ServiceController svc)
    {
        try { return svc.Status.ToString(); }
        catch { return "Unknown"; }
    }

    private static string SafeGetStartType(ServiceController svc)
    {
        try { return svc.StartType.ToString(); }
        catch { return "Unknown"; }
    }
}
