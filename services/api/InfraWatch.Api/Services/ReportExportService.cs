using System.Net;
using System.Text;
using InfraWatch.Api.Data;
using InfraWatch.Api.Security;
using InfraWatch.Contracts.Enums;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Services;

public sealed record ExportedReport(string FileName, string ContentType, byte[] Content);

public sealed class ReportExportService(InfraWatchDbContext db, ITenantContext tenantContext)
{
    public async Task<ExportedReport> GenerateReportAsync(
        string reportType,
        string format,
        Guid? companyId = null,
        CancellationToken ct = default)
    {
        var scopedCompanyId = tenantContext.GetScopedCompanyId();
        if (scopedCompanyId.HasValue)
        {
            if (companyId.HasValue && companyId.Value != scopedCompanyId.Value)
                throw new DomainException("FORBIDDEN", "Acesso negado à empresa informada.", StatusCodes.Status403Forbidden);
            companyId = scopedCompanyId.Value;
        }

        var rawType = reportType.Trim().ToLowerInvariant();
        var normalizedType = rawType switch
        {
            "devices" => "health",
            "hardware-changes" => "changes",
            _ => rawType
        };
        var normalizedFormat = string.IsNullOrWhiteSpace(format) ? "csv" : format.Trim().ToLowerInvariant();

        var (title, headers, rows) = normalizedType switch
        {
            "inventory" => await BuildInventoryTableAsync(companyId, ct),
            "changes" => await BuildChangesTableAsync(companyId, ct),
            "health" => await BuildHealthTableAsync(companyId, ct),
            "alerts" => await BuildAlertsTableAsync(companyId, ct),
            "disks" => await BuildDisksTableAsync(companyId, ct),
            "warranties" => await BuildWarrantiesTableAsync(companyId, ct),
            "security" => await BuildSecurityTableAsync(companyId, ct),
            "software" => await BuildSoftwareTableAsync(companyId, ct),
            _ => throw new DomainException("INVALID_REPORT_TYPE",
                "Tipo de relatório inválido. Tipos suportados: inventory, changes, health, alerts, disks, warranties, security, software.")
        };

        var stamp = DateTimeOffset.UtcNow.ToString("yyyyMMdd-HHmm");
        return normalizedFormat switch
        {
            "csv" => new ExportedReport($"infrawatch-{normalizedType}-{stamp}.csv", "text/csv; charset=utf-8", BuildCsv(headers, rows)),
            "excel" or "xls" or "xlsx" => new ExportedReport($"infrawatch-{normalizedType}-{stamp}.xls", "application/vnd.ms-excel; charset=utf-8", BuildSpreadsheetMl(title, headers, rows)),
            "html" or "pdf" => new ExportedReport($"infrawatch-{normalizedType}-{stamp}.html", "text/html; charset=utf-8", BuildPrintableHtml(title, headers, rows)),
            _ => throw new DomainException("INVALID_REPORT_FORMAT", "Formato inválido. Formatos suportados: csv, excel, xlsx, html.")
        };
    }

    private async Task<(string Title, string[] Headers, List<string[]> Rows)> BuildInventoryTableAsync(Guid? companyId, CancellationToken ct)
    {
        var query = db.Devices.AsQueryable();
        if (companyId.HasValue) query = query.Where(d => d.CompanyId == companyId.Value);
        var devices = await query.OrderBy(d => d.Hostname).ToListAsync(ct);

        var headers = new[] { "Hostname", "Patrimônio", "Sistema Operacional", "Fabricante", "Modelo", "Serial", "IP", "Status", "Último Contato (UTC)" };
        var rows = devices.Select(d => new[]
        {
            d.Hostname, d.AssetTag ?? "-", d.OperatingSystem, d.Manufacturer ?? "-",
            d.Model ?? "-", d.SerialNumber ?? "-", d.PrimaryIpAddress ?? "-",
            d.Status.ToString(), d.LastSeenAtUtc?.ToString("yyyy-MM-dd HH:mm:ss") ?? "-"
        }).ToList();

        return ("Relatório de Inventário de Equipamentos", headers, rows);
    }

    private async Task<(string Title, string[] Headers, List<string[]> Rows)> BuildChangesTableAsync(Guid? companyId, CancellationToken ct)
    {
        var query = db.InventoryChanges.Include(c => c.Device).AsQueryable();
        if (companyId.HasValue) query = query.Where(c => c.Device != null && c.Device.CompanyId == companyId.Value);
        var changes = await query.OrderByDescending(c => c.DetectedAtUtc).Take(1000).ToListAsync(ct);

        var headers = new[] { "Equipamento", "Resumo", "Status", "Motivo", "Confiança", "Responsável", "Aprovador", "Detectado Em (UTC)" };
        var rows = changes.Select(c => new[]
        {
            c.Device?.Hostname ?? c.DeviceId.ToString(),
            c.Summary,
            c.Status.ToString(),
            c.Reason?.ToString() ?? "-",
            $"{c.ConfidenceScore * 100:0}%",
            c.ResponsiblePerson ?? "-",
            c.ReviewedByName ?? "-",
            c.DetectedAtUtc.ToString("yyyy-MM-dd HH:mm:ss")
        }).ToList();

        return ("Relatório de Alterações de Hardware", headers, rows);
    }

    private async Task<(string Title, string[] Headers, List<string[]> Rows)> BuildHealthTableAsync(Guid? companyId, CancellationToken ct)
    {
        var query = db.Devices.AsQueryable();
        if (companyId.HasValue) query = query.Where(d => d.CompanyId == companyId.Value);
        var devices = await query.OrderBy(d => d.LastHealthScore ?? 100).ToListAsync(ct);

        var headers = new[] { "Hostname", "Status", "Saúde Operacional", "Conformidade Patrimonial", "CPU (%)", "RAM (%)", "Disco Máx (%)", "Reinício Pendente" };
        var rows = devices.Select(d => new[]
        {
            d.Hostname, d.Status.ToString(),
            d.LastHealthScore?.ToString() ?? "N/D",
            d.LastComplianceScore?.ToString() ?? "N/D",
            d.LastCpuUsagePercent?.ToString("0.0") ?? "-",
            d.LastMemoryUsagePercent?.ToString("0.0") ?? "-",
            d.LastHighestDiskUsagePercent?.ToString("0.0") ?? "-",
            d.PendingReboot ? "Sim" : "Não"
        }).ToList();

        return ("Relatório de Saúde Operacional e Conformidade", headers, rows);
    }

    private async Task<(string Title, string[] Headers, List<string[]> Rows)> BuildAlertsTableAsync(Guid? companyId, CancellationToken ct)
    {
        var query = db.AlertInstances.Include(a => a.Device).AsQueryable();
        if (companyId.HasValue) query = query.Where(a => a.Device != null && a.Device.CompanyId == companyId.Value);
        var alerts = await query.OrderByDescending(a => a.OpenedAtUtc).Take(1000).ToListAsync(ct);

        var headers = new[] { "Equipamento", "Severidade", "Status", "Categoria", "Título", "Valor Atual", "Aberto Em (UTC)", "Resolvido Em (UTC)" };
        var rows = alerts.Select(a => new[]
        {
            a.Device?.Hostname ?? a.DeviceId.ToString(),
            a.Severity.ToString(), a.Status.ToString(), a.Category, a.Title,
            a.CurrentValue?.ToString("0.##") ?? "-",
            a.OpenedAtUtc.ToString("yyyy-MM-dd HH:mm:ss"),
            a.ResolvedAtUtc?.ToString("yyyy-MM-dd HH:mm:ss") ?? "-"
        }).ToList();

        return ("Relatório de Alertas", headers, rows);
    }

    private async Task<(string Title, string[] Headers, List<string[]> Rows)> BuildDisksTableAsync(Guid? companyId, CancellationToken ct)
    {
        var query = db.Sensors.Include(s => s.Device)
            .Where(s => s.Category == SensorCategory.Storage);
        if (companyId.HasValue) query = query.Where(s => s.Device != null && s.Device.CompanyId == companyId.Value);
        var sensors = await query.OrderBy(s => s.Device!.Hostname).ThenBy(s => s.Name).ToListAsync(ct);

        var headers = new[] { "Equipamento", "Sensor", "Tipo", "Último Valor", "Unidade", "Disponibilidade", "Coletado Em (UTC)" };
        var rows = sensors.Select(s => new[]
        {
            s.Device?.Hostname ?? s.DeviceId.ToString(),
            s.Name, s.SensorType.ToString(),
            s.LastNumericValue?.ToString("0.##") ?? s.LastTextValue ?? "-",
            s.Unit ?? "-", s.LastAvailabilityState.ToString(),
            s.LastCollectedAtUtc?.ToString("yyyy-MM-dd HH:mm:ss") ?? "-"
        }).ToList();

        return ("Relatório de Discos e Armazenamento", headers, rows);
    }

    private async Task<(string Title, string[] Headers, List<string[]> Rows)> BuildWarrantiesTableAsync(Guid? companyId, CancellationToken ct)
    {
        var query = db.WarrantyRecords.Include(w => w.Device).AsQueryable();
        if (companyId.HasValue) query = query.Where(w => w.Device != null && w.Device.CompanyId == companyId.Value);
        var warranties = await query.OrderBy(w => w.EndDateUtc).ToListAsync(ct);

        var headers = new[] { "Equipamento", "Fornecedor", "Contrato", "Nota Fiscal", "Início", "Vencimento", "Situação" };
        var now = DateTimeOffset.UtcNow;
        var rows = warranties.Select(w => new[]
        {
            w.Device?.Hostname ?? w.DeviceId.ToString(),
            w.Provider, w.ContractNumber ?? "-", w.InvoiceNumber ?? "-",
            w.StartDateUtc.ToString("yyyy-MM-dd"),
            w.EndDateUtc.ToString("yyyy-MM-dd"),
            w.EndDateUtc < now ? "Expirada" : (w.EndDateUtc <= now.AddDays(30) ? "Vencendo em 30 dias" : "Vigente")
        }).ToList();

        return ("Relatório de Garantias e Contratos", headers, rows);
    }

    private async Task<(string Title, string[] Headers, List<string[]> Rows)> BuildSecurityTableAsync(Guid? companyId, CancellationToken ct)
    {
        var query = db.SecurityPostureRecords.Include(s => s.Device).AsQueryable();
        if (companyId.HasValue) query = query.Where(s => s.Device != null && s.Device.CompanyId == companyId.Value);
        var all = await query.OrderByDescending(s => s.CollectedAtUtc).ToListAsync(ct);
        var latestPerDevice = all.GroupBy(s => s.DeviceId).Select(g => g.First()).ToList();

        var headers = new[] { "Equipamento", "Antivírus", "Produto AV", "BitLocker", "Firewall Domínio", "Secure Boot", "TPM", "Updates Pendentes" };
        var rows = latestPerDevice.Select(s => new[]
        {
            s.Device?.Hostname ?? s.DeviceId.ToString(),
            FormatBool(s.AntivirusEnabled), s.AntivirusProduct ?? "-",
            FormatBool(s.BitLockerEnabled), FormatBool(s.FirewallDomainEnabled),
            FormatBool(s.SecureBootEnabled), s.TpmPresent == true ? (s.TpmVersion ?? "Sim") : FormatBool(s.TpmPresent),
            s.PendingWindowsUpdatesCount?.ToString() ?? "-"
        }).ToList();

        return ("Relatório de Postura de Segurança", headers, rows);
    }

    private async Task<(string Title, string[] Headers, List<string[]> Rows)> BuildSoftwareTableAsync(Guid? companyId, CancellationToken ct)
    {
        var snapshotQuery = db.SoftwareSnapshots.Include(s => s.Device).AsQueryable();
        if (companyId.HasValue) snapshotQuery = snapshotQuery.Where(s => s.Device != null && s.Device.CompanyId == companyId.Value);

        var snapshots = await snapshotQuery
            .OrderByDescending(s => s.CollectedAtUtc)
            .ToListAsync(ct);

        var latestSnapshots = snapshots.GroupBy(s => s.DeviceId).Select(g => g.First()).ToList();
        var latestIds = latestSnapshots.Select(s => s.Id).ToHashSet();
        var deviceNames = latestSnapshots.ToDictionary(s => s.DeviceId, s => s.Device?.Hostname ?? s.DeviceId.ToString());

        var items = latestIds.Count == 0
            ? new List<InfraWatch.Api.Domain.Entities.SoftwareInventoryItem>()
            : await db.SoftwareInventoryItems
                .Where(i => latestIds.Contains(i.SoftwareSnapshotId) && !i.IsSystemComponent)
                .OrderBy(i => i.Name)
                .Take(2000)
                .ToListAsync(ct);

        var headers = new[] { "Equipamento", "Software", "Versão", "Fabricante", "Arquitetura", "Instalado Em (UTC)" };
        var rows = items.Select(i => new[]
        {
            deviceNames.TryGetValue(i.DeviceId, out var host) ? host : i.DeviceId.ToString(),
            i.Name,
            i.Version ?? "-",
            i.Publisher ?? "-",
            i.Architecture ?? "-",
            i.InstalledAtUtc?.ToString("yyyy-MM-dd") ?? "-"
        }).ToList();

        return ("Relatório de Softwares Instalados", headers, rows);
    }

    private static string FormatBool(bool? val) => val.HasValue ? (val.Value ? "Ativo" : "Inativo") : "N/D";

    private static byte[] BuildCsv(string[] headers, List<string[]> rows)
    {
        var sb = new StringBuilder();
        sb.AppendLine(string.Join(";", headers.Select(EscapeCsv)));
        foreach (var row in rows)
            sb.AppendLine(string.Join(";", row.Select(EscapeCsv)));
        return Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(sb.ToString())).ToArray();
    }

    private static string EscapeCsv(string? value)
    {
        var v = value ?? string.Empty;
        if (v.Length > 0 && v[0] is '=' or '+' or '-' or '@' or '\t' or '\r')
        {
            v = "'" + v;
        }
        if (v.Contains(';') || v.Contains('"') || v.Contains('\n') || v.Contains('\r'))
            return $"\"{v.Replace("\"", "\"\"")}\"";
        return v;
    }

    private static byte[] BuildSpreadsheetMl(string title, string[] headers, List<string[]> rows)
    {
        var sb = new StringBuilder();
        sb.AppendLine("<?xml version=\"1.0\" encoding=\"UTF-8\"?>");
        sb.AppendLine("<?mso-application progid=\"Excel.Sheet\"?>");
        sb.AppendLine("<Workbook xmlns=\"urn:schemas-microsoft-com:office:spreadsheet\" xmlns:ss=\"urn:schemas-microsoft-com:office:spreadsheet\">");
        sb.AppendLine($"<Worksheet ss:Name=\"{WebUtility.HtmlEncode(title.Length > 30 ? title[..30] : title)}\"><Table>");
        sb.Append("<Row>");
        foreach (var h in headers)
            sb.Append($"<Cell><Data ss:Type=\"String\">{WebUtility.HtmlEncode(h)}</Data></Cell>");
        sb.AppendLine("</Row>");
        foreach (var row in rows)
        {
            sb.Append("<Row>");
            foreach (var cell in row)
                sb.Append($"<Cell><Data ss:Type=\"String\">{WebUtility.HtmlEncode(cell ?? string.Empty)}</Data></Cell>");
            sb.AppendLine("</Row>");
        }
        sb.AppendLine("</Table></Worksheet></Workbook>");
        return Encoding.UTF8.GetBytes(sb.ToString());
    }

    private static byte[] BuildPrintableHtml(string title, string[] headers, List<string[]> rows)
    {
        var sb = new StringBuilder();
        sb.AppendLine("<!DOCTYPE html><html lang=\"pt-BR\"><head><meta charset=\"UTF-8\"/>");
        sb.AppendLine($"<title>{WebUtility.HtmlEncode(title)} — InfraWatch Enterprise</title>");
        sb.AppendLine("<style>body{font-family:Segoe UI,Arial,sans-serif;margin:24px;color:#111827}h1{font-size:20px;margin-bottom:4px}.meta{color:#6b7280;font-size:12px;margin-bottom:16px}table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #d1d5db;padding:6px 8px;text-align:left}th{background:#f3f4f6}@media print{button{display:none}}</style>");
        sb.AppendLine("</head><body>");
        sb.AppendLine($"<h1>{WebUtility.HtmlEncode(title)}</h1>");
        sb.AppendLine($"<div class=\"meta\">InfraWatch Enterprise — Gerado em {DateTimeOffset.UtcNow:yyyy-MM-dd HH:mm:ss} UTC — Total de registros: {rows.Count}</div>");
        sb.AppendLine("<table><thead><tr>");
        foreach (var h in headers)
            sb.Append($"<th>{WebUtility.HtmlEncode(h)}</th>");
        sb.AppendLine("</tr></thead><tbody>");
        foreach (var row in rows)
        {
            sb.Append("<tr>");
            foreach (var cell in row)
                sb.Append($"<td>{WebUtility.HtmlEncode(cell ?? string.Empty)}</td>");
            sb.AppendLine("</tr>");
        }
        sb.AppendLine("</tbody></table></body></html>");
        return Encoding.UTF8.GetBytes(sb.ToString());
    }
}
