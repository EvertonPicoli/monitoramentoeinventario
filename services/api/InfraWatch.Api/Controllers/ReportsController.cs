using InfraWatch.Api.Security;
using InfraWatch.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace InfraWatch.Api.Controllers;

[ApiController]
[Route("api/v1/reports")]
[Authorize]
public sealed class ReportsController(ReportExportService reportService, AuditService auditService) : ControllerBase
{
    [HttpGet("{type}")]
    [RequirePermission(Security.Permissions.ReportsExport)]
    public async Task<IActionResult> Export(
        string type,
        [FromQuery] string format = "csv",
        [FromQuery] Guid? companyId = null,
        CancellationToken ct = default)
    {
        var exported = await reportService.GenerateReportAsync(type, format, companyId, ct);
        await auditService.RecordAsync("REPORT_EXPORTED", "Report", type, new { format, companyId, exported.FileName }, ct: ct);
        return File(exported.Content, exported.ContentType, exported.FileName);
    }
}
