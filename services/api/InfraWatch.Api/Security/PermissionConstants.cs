namespace InfraWatch.Api.Security;

public static class RoleCodes
{
    public const string SuperAdmin = "SUPER_ADMIN";
    public const string CompanyAdmin = "COMPANY_ADMIN";
    public const string ItManager = "IT_MANAGER";
    public const string Technician = "TECHNICIAN";
    public const string AssetManager = "ASSET_MANAGER";
    public const string Auditor = "AUDITOR";
    public const string Viewer = "VIEWER";
    public const string ClientPortal = "CLIENT_PORTAL";
}

public static class Permissions
{
    public const string DashboardView = "dashboard.view";
    public const string CompaniesRead = "companies.read";
    public const string CompaniesManage = "companies.manage";
    public const string DevicesRead = "devices.read";
    public const string DevicesManage = "devices.manage";
    public const string SensorsRead = "sensors.read";
    public const string SensorsManage = "sensors.manage";
    public const string InventoryRead = "inventory.read";
    public const string InventoryApprove = "inventory.approve";
    public const string InventoryManualManage = "inventory.manual.manage";
    public const string ChangesRead = "changes.read";
    public const string ChangesApprove = "changes.approve";
    public const string AlertsRead = "alerts.read";
    public const string AlertsManage = "alerts.manage";
    public const string MaintenanceRead = "maintenance.read";
    public const string MaintenanceManage = "maintenance.manage";
    public const string ReportsExport = "reports.export";
    public const string UsersManage = "users.manage";
    public const string AuditRead = "audit.read";
    public const string SettingsManage = "settings.manage";
    public const string AgentsManage = "agents.manage";
    public const string RemoteConnect = "remote.connect";

    public static readonly IReadOnlyList<(string Code, string Name, string Category)> All = new[]
    {
        (DashboardView, "Visualizar Dashboard Executivo", "Dashboard"),
        (CompaniesRead, "Consultar Empresas e Unidades", "Organização"),
        (CompaniesManage, "Gerenciar Empresas, Unidades e Tokens de Enrollment", "Organização"),
        (DevicesRead, "Visualizar Equipamentos e Telemetria", "Equipamentos"),
        (DevicesManage, "Gerenciar Equipamentos e Perfis", "Equipamentos"),
        (SensorsRead, "Visualizar Sensores e Séries Temporais", "Telemetria"),
        (SensorsManage, "Configurar Limites e Favoritos de Sensores", "Telemetria"),
        (InventoryRead, "Consultar Inventário Detectado e Oficial", "Inventário"),
        (InventoryApprove, "Aprovar Inventário Oficial Inicial", "Inventário"),
        (InventoryManualManage, "Gerenciar Componentes Manuais e Garantias", "Inventário"),
        (ChangesRead, "Visualizar Alterações de Hardware", "Alterações"),
        (ChangesApprove, "Aprovar, Contestar e Investigar Alterações", "Alterações"),
        (AlertsRead, "Visualizar Alertas e Regras", "Alertas"),
        (AlertsManage, "Reconhecer, Resolver, Silenciar e Criar Regras de Alerta", "Alertas"),
        (MaintenanceRead, "Consultar Prontuário e Manutenções", "Prontuário"),
        (MaintenanceManage, "Registrar Manutenções e Agendamentos", "Prontuário"),
        (ReportsExport, "Exportar Relatórios CSV/Excel/HTML", "Relatórios"),
        (UsersManage, "Gerenciar Usuários e Perfis", "Administração"),
        (AuditRead, "Consultar Logs de Auditoria", "Auditoria"),
        (SettingsManage, "Configurar Plataforma e Canais de Notificação", "Administração"),
        (AgentsManage, "Gerenciar Versões e Credenciais de Agentes", "Agentes"),
        (RemoteConnect, "Acesso Remoto Gráfico a Equipamentos", "Acesso Remoto")
    };
}
