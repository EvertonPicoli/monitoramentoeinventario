namespace InfraWatch.Api.Data;

public interface ITenantContext
{
    Guid? TenantId { get; }
    Guid? CompanyId { get; }
    Guid? UserId { get; }
    string? UserName { get; }
    bool IsSuperAdmin { get; }
    bool BypassTenantFilter { get; }
    IReadOnlySet<string> Permissions { get; }

    void SetContext(
        Guid? tenantId,
        Guid? companyId = null,
        Guid? userId = null,
        string? userName = null,
        bool isSuperAdmin = false,
        IEnumerable<string>? permissions = null,
        bool bypassTenantFilter = false);

    IDisposable BeginBypassScope();
    IDisposable BeginTenantScope(Guid tenantId);
}

public static class TenantContextExtensions
{
    public static Guid? GetScopedCompanyId(this ITenantContext ctx)
        => ctx.CompanyId.HasValue && !ctx.IsSuperAdmin ? ctx.CompanyId.Value : null;

    public static bool IsCompanyAllowed(this ITenantContext ctx, Guid companyId)
        => !ctx.CompanyId.HasValue || ctx.IsSuperAdmin || ctx.CompanyId.Value == companyId;
}

public sealed class TenantContext : ITenantContext
{
    private readonly Stack<(Guid? TenantId, bool Bypass)> _scopes = new();

    public Guid? TenantId { get; private set; }
    public Guid? CompanyId { get; private set; }
    public Guid? UserId { get; private set; }
    public string? UserName { get; private set; }
    public bool IsSuperAdmin { get; private set; }
    public bool BypassTenantFilter { get; private set; }
    public IReadOnlySet<string> Permissions { get; private set; } = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

    public void SetContext(
        Guid? tenantId,
        Guid? companyId = null,
        Guid? userId = null,
        string? userName = null,
        bool isSuperAdmin = false,
        IEnumerable<string>? permissions = null,
        bool bypassTenantFilter = false)
    {
        TenantId = tenantId;
        CompanyId = companyId;
        UserId = userId;
        UserName = userName;
        IsSuperAdmin = isSuperAdmin;
        BypassTenantFilter = bypassTenantFilter;
        Permissions = permissions is null
            ? new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            : new HashSet<string>(permissions, StringComparer.OrdinalIgnoreCase);
    }

    public IDisposable BeginBypassScope()
    {
        _scopes.Push((TenantId, BypassTenantFilter));
        BypassTenantFilter = true;
        return new ScopeHandle(this);
    }

    public IDisposable BeginTenantScope(Guid tenantId)
    {
        _scopes.Push((TenantId, BypassTenantFilter));
        TenantId = tenantId;
        BypassTenantFilter = false;
        return new ScopeHandle(this);
    }

    private void PopScope()
    {
        if (_scopes.Count > 0)
        {
            var prev = _scopes.Pop();
            TenantId = prev.TenantId;
            BypassTenantFilter = prev.Bypass;
        }
    }

    private sealed class ScopeHandle(TenantContext owner) : IDisposable
    {
        private bool _disposed;
        public void Dispose()
        {
            if (!_disposed)
            {
                _disposed = true;
                owner.PopScope();
            }
        }
    }
}
