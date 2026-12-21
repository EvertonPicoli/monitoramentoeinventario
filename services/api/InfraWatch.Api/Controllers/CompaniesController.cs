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
[Route("api/v1/companies")]
[Authorize]
public sealed class CompaniesController(
    InfraWatchDbContext db,
    ITenantContext tenantContext,
    AgentAuthService agentAuthService,
    AuditService auditService) : ControllerBase
{
    [HttpGet]
    [RequirePermission(Security.Permissions.CompaniesRead)]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.Companies
            .Include(c => c.Sites)
            .Include(c => c.Departments)
            .AsQueryable();

        if (scopedCompanyId.HasValue)
            query = query.Where(c => c.Id == scopedCompanyId.Value);

        var companies = await query
            .OrderBy(c => c.Name)
            .Select(c => new
            {
                c.Id,
                c.TenantId,
                c.Name,
                c.LegalName,
                c.TaxId,
                c.ContactEmail,
                c.ContactPhone,
                c.IsActive,
                c.CreatedAtUtc,
                c.UsbStorageBlocked,
                c.UsbUnlockDurationMinutes,
                HasUsbPassword = !string.IsNullOrEmpty(c.UsbUnlockPasswordHash),
                c.UsbPolicyUpdatedAtUtc,
                SitesCount = c.Sites.Count,
                DepartmentsCount = c.Departments.Count,
                DevicesCount = db.Devices.Count(d => d.CompanyId == c.Id)
            })
            .ToListAsync(ct);

        return Ok(companies);
    }

    [HttpPost]
    [RequirePermission(Security.Permissions.CompaniesManage)]
    public async Task<IActionResult> Create([FromBody] CreateCompanyRequest request, CancellationToken ct)
    {
        if (!tenantContext.TenantId.HasValue)
            throw new DomainException("TENANT_REQUIRED", "Contexto de tenant obrigatório.");

        if (tenantContext.GetScopedCompanyId().HasValue)
            return Forbid();

        var company = new Company
        {
            TenantId = tenantContext.TenantId.Value,
            Name = request.Name.Trim(),
            LegalName = request.LegalName?.Trim(),
            TaxId = request.TaxId?.Trim(),
            ContactEmail = request.ContactEmail?.Trim(),
            ContactPhone = request.ContactPhone?.Trim(),
            IsActive = true
        };

        db.Companies.Add(company);
        await db.SaveChangesAsync(ct);

        await auditService.RecordAsync("COMPANY_CREATED", nameof(Company), company.Id.ToString(), new { company.Name }, ct: ct);
        return CreatedAtAction(nameof(List), new { id = company.Id }, company);
    }

    [HttpGet("/api/v1/sites")]
    [RequirePermission(Security.Permissions.CompaniesRead)]
    public async Task<IActionResult> ListAllSites([FromQuery] Guid? companyId, CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var query = db.Sites.Include(s => s.Company).AsQueryable();

        if (scopedCompanyId.HasValue)
            query = query.Where(s => s.CompanyId == scopedCompanyId.Value);
        if (companyId.HasValue)
            query = query.Where(s => s.CompanyId == companyId.Value);

        var sites = await query
            .OrderBy(s => s.Name)
            .Select(s => new
            {
                s.Id,
                s.TenantId,
                s.CompanyId,
                CompanyName = s.Company != null ? s.Company.Name : null,
                s.Name,
                s.Code,
                s.Address,
                s.City,
                s.State,
                s.TimeZone,
                s.IsActive,
                s.CreatedAtUtc,
                DevicesCount = db.Devices.Count(d => d.SiteId == s.Id)
            })
            .ToListAsync(ct);

        return Ok(sites);
    }

    [HttpPost("/api/v1/sites")]
    [RequirePermission(Security.Permissions.CompaniesManage)]
    public async Task<IActionResult> CreateGlobalSite([FromBody] CreateGlobalSiteRequest request, CancellationToken ct)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        var targetCompanyId = request.CompanyId ?? scopedCompanyId;
        if (!targetCompanyId.HasValue)
            throw new DomainException("COMPANY_REQUIRED", "Informe o identificador da empresa (companyId).", StatusCodes.Status400BadRequest);

        if (!tenantContext.IsCompanyAllowed(targetCompanyId.Value))
            return Forbid();

        var company = await db.Companies.FirstOrDefaultAsync(c => c.Id == targetCompanyId.Value, ct)
            ?? throw new DomainException("COMPANY_NOT_FOUND", "Empresa não encontrada.", StatusCodes.Status404NotFound);

        var site = new Site
        {
            TenantId = company.TenantId,
            CompanyId = company.Id,
            Name = request.Name.Trim(),
            Code = request.Code?.Trim(),
            Address = request.Address?.Trim(),
            City = request.City?.Trim(),
            State = request.State?.Trim(),
            TimeZone = request.TimeZone
        };

        db.Sites.Add(site);
        await db.SaveChangesAsync(ct);
        await auditService.RecordAsync("SITE_CREATED", nameof(Site), site.Id.ToString(), new { site.Name, site.CompanyId }, ct: ct);
        return Created(string.Empty, site);
    }

    [HttpGet("{companyId:guid}/sites")]
    [RequirePermission(Security.Permissions.CompaniesRead)]
    public async Task<IActionResult> ListSites(Guid companyId, CancellationToken ct)
    {
        if (!tenantContext.IsCompanyAllowed(companyId))
            return Forbid();

        var sites = await db.Sites.Where(s => s.CompanyId == companyId).OrderBy(s => s.Name).ToListAsync(ct);
        return Ok(sites);
    }

    [HttpPost("{companyId:guid}/sites")]
    [RequirePermission(Security.Permissions.CompaniesManage)]
    public async Task<IActionResult> CreateSite(Guid companyId, [FromBody] CreateSiteRequest request, CancellationToken ct)
    {
        if (!tenantContext.IsCompanyAllowed(companyId))
            return Forbid();

        var company = await db.Companies.FirstOrDefaultAsync(c => c.Id == companyId, ct)
            ?? throw new DomainException("COMPANY_NOT_FOUND", "Empresa não encontrada.", StatusCodes.Status404NotFound);

        var site = new Site
        {
            TenantId = company.TenantId,
            CompanyId = company.Id,
            Name = request.Name.Trim(),
            Code = request.Code?.Trim(),
            Address = request.Address?.Trim(),
            City = request.City?.Trim(),
            State = request.State?.Trim(),
            TimeZone = request.TimeZone
        };

        db.Sites.Add(site);
        await db.SaveChangesAsync(ct);
        return Created(string.Empty, site);
    }

    [HttpGet("{companyId:guid}/departments")]
    [RequirePermission(Security.Permissions.CompaniesRead)]
    public async Task<IActionResult> ListDepartments(Guid companyId, CancellationToken ct)
    {
        if (!tenantContext.IsCompanyAllowed(companyId))
            return Forbid();

        var departments = await db.Departments.Where(d => d.CompanyId == companyId).OrderBy(d => d.Name).ToListAsync(ct);
        return Ok(departments);
    }

    [HttpPost("{companyId:guid}/departments")]
    [RequirePermission(Security.Permissions.CompaniesManage)]
    public async Task<IActionResult> CreateDepartment(Guid companyId, [FromBody] CreateDepartmentRequest request, CancellationToken ct)
    {
        if (!tenantContext.IsCompanyAllowed(companyId))
            return Forbid();

        var company = await db.Companies.FirstOrDefaultAsync(c => c.Id == companyId, ct)
            ?? throw new DomainException("COMPANY_NOT_FOUND", "Empresa não encontrada.", StatusCodes.Status404NotFound);

        if (request.SiteId.HasValue)
        {
            var validSite = await db.Sites.AnyAsync(s => s.Id == request.SiteId.Value && s.CompanyId == company.Id, ct);
            if (!validSite)
                throw new DomainException("INVALID_SITE", "Unidade informada não pertence à empresa.", StatusCodes.Status400BadRequest);
        }

        var dept = new Department
        {
            TenantId = company.TenantId,
            CompanyId = company.Id,
            SiteId = request.SiteId,
            Name = request.Name.Trim(),
            CostCenter = request.CostCenter?.Trim(),
            ManagerName = request.ManagerName?.Trim()
        };

        db.Departments.Add(dept);
        await db.SaveChangesAsync(ct);
        return Created(string.Empty, dept);
    }

    [HttpGet("{companyId:guid}/enrollment-tokens")]
    [RequirePermission(Security.Permissions.CompaniesManage)]
    public async Task<IActionResult> ListEnrollmentTokens(Guid companyId, CancellationToken ct)
    {
        if (!tenantContext.IsCompanyAllowed(companyId))
            return Forbid();

        var tokens = await db.EnrollmentTokens
            .Where(t => t.CompanyId == companyId)
            .OrderByDescending(t => t.CreatedAtUtc)
            .Select(t => new
            {
                t.Id,
                t.CompanyId,
                t.SiteId,
                t.DepartmentId,
                t.TokenPrefix,
                t.Description,
                t.DefaultProfile,
                t.MaxUses,
                t.UsedCount,
                t.ExpiresAtUtc,
                t.IsRevoked,
                t.LastUsedAtUtc,
                t.CreatedAtUtc
            })
            .ToListAsync(ct);

        return Ok(tokens);
    }

    [HttpPost("{companyId:guid}/enrollment-tokens")]
    [RequirePermission(Security.Permissions.CompaniesManage)]
    public async Task<ActionResult<EnrollmentTokenCreatedResponse>> CreateEnrollmentToken(
        Guid companyId,
        [FromBody] CreateEnrollmentTokenRequest request,
        CancellationToken ct)
    {
        if (!tenantContext.IsCompanyAllowed(companyId))
            return Forbid();

        var created = await agentAuthService.CreateEnrollmentTokenAsync(companyId, request, ct);
        return Created(string.Empty, created);
    }

    [HttpDelete("{companyId:guid}/enrollment-tokens/{tokenId:guid}")]
    [RequirePermission(Security.Permissions.CompaniesManage)]
    public async Task<IActionResult> RevokeEnrollmentToken(Guid companyId, Guid tokenId, CancellationToken ct)
    {
        if (!tenantContext.IsCompanyAllowed(companyId))
            return Forbid();

        var token = await db.EnrollmentTokens.FirstOrDefaultAsync(t => t.Id == tokenId && t.CompanyId == companyId, ct);
        if (token is null) return NotFound();
        token.IsRevoked = true;
        await db.SaveChangesAsync(ct);
        return NoContent();
    }

    [HttpPut("{id:guid}/usb-policy")]
    [RequirePermission(Security.Permissions.CompaniesManage)]
    public async Task<IActionResult> UpdateUsbPolicy(Guid id, [FromBody] UpdateUsbPolicyRequest request, CancellationToken ct)
    {
        if (!tenantContext.IsCompanyAllowed(id))
            return Forbid();

        var company = await db.Companies.FirstOrDefaultAsync(c => c.Id == id, ct)
            ?? throw new DomainException("COMPANY_NOT_FOUND", "Empresa não encontrada.", StatusCodes.Status404NotFound);

        if (request.ClearPassword == true)
        {
            company.UsbUnlockPasswordHash = null;
        }
        else if (!string.IsNullOrWhiteSpace(request.Password))
        {
            company.UsbUnlockPasswordHash = UsbPasswordHasher.HashUsbPassword(request.Password);
        }

        company.UsbStorageBlocked = request.UsbStorageBlocked;
        if (request.UsbUnlockDurationMinutes.HasValue)
        {
            company.UsbUnlockDurationMinutes = Math.Clamp(request.UsbUnlockDurationMinutes.Value, 5, 480);
        }
        company.UsbPolicyUpdatedAtUtc = DateTimeOffset.UtcNow;

        await db.SaveChangesAsync(ct);

        await auditService.RecordAsync(
            "COMPANY_USB_POLICY_UPDATED",
            nameof(Company),
            company.Id.ToString(),
            new
            {
                company.Name,
                company.UsbStorageBlocked,
                company.UsbUnlockDurationMinutes,
                HasUsbPassword = !string.IsNullOrEmpty(company.UsbUnlockPasswordHash),
                PasswordChanged = !string.IsNullOrWhiteSpace(request.Password),
                PasswordCleared = request.ClearPassword == true
            },
            company.TenantId,
            ct);

        return Ok(new
        {
            company.Id,
            company.UsbStorageBlocked,
            company.UsbUnlockDurationMinutes,
            HasUsbPassword = !string.IsNullOrEmpty(company.UsbUnlockPasswordHash),
            company.UsbPolicyUpdatedAtUtc
        });
    }
}

public sealed record UpdateUsbPolicyRequest(
    bool UsbStorageBlocked,
    int? UsbUnlockDurationMinutes,
    string? Password,
    bool? ClearPassword);
