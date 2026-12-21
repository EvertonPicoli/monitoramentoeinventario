// Centraliza os imports dinâmicos das rotas para compartilhar entre React.lazy e prefetch no hover.
export const routeLoaders = {
  dashboard: () => import('@/pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
  devices: () => import('@/pages/DevicesPage').then((m) => ({ default: m.DevicesPage })),
  deviceDetail: () => import('@/pages/DeviceDetailPage').then((m) => ({ default: m.DeviceDetailPage })),
  remoteAccess: () => import('@/pages/RemoteAccessPage').then((m) => ({ default: m.RemoteAccessPage })),
  monitoring: () => import('@/pages/MonitoringPage').then((m) => ({ default: m.MonitoringPage })),
  sensors: () => import('@/pages/SensorsPage').then((m) => ({ default: m.SensorsPage })),
  processes: () => import('@/pages/ProcessesPage').then((m) => ({ default: m.ProcessesPage })),
  alerts: () => import('@/pages/AlertsPage').then((m) => ({ default: m.AlertsPage })),
  tickets: () => import('@/pages/TicketsPage').then((m) => ({ default: m.TicketsPage })),
  events: () => import('@/pages/EventsPage').then((m) => ({ default: m.EventsPage })),
  diagnostics: () => import('@/pages/DiagnosticsPage').then((m) => ({ default: m.DiagnosticsPage })),
  aiKnowledge: () => import('@/pages/AiKnowledgePage').then((m) => ({ default: m.AiKnowledgePage })),
  companies: () => import('@/pages/CompaniesPage').then((m) => ({ default: m.CompaniesPage })),
  inventory: () => import('@/pages/InventoryPage').then((m) => ({ default: m.InventoryPage })),
  changes: () => import('@/pages/ChangesPage').then((m) => ({ default: m.ChangesPage })),
  software: () => import('@/pages/SoftwarePage').then((m) => ({ default: m.SoftwarePage })),
  maintenances: () => import('@/pages/MaintenancesPage').then((m) => ({ default: m.MaintenancesPage })),
  warranties: () => import('@/pages/WarrantiesPage').then((m) => ({ default: m.WarrantiesPage })),
  services: () => import('@/pages/ServicesPage').then((m) => ({ default: m.ServicesPage })),
  backups: () => import('@/pages/BackupsPage').then((m) => ({ default: m.BackupsPage })),
  reports: () => import('@/pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
  agents: () => import('@/pages/AgentsPage').then((m) => ({ default: m.AgentsPage })),
  users: () => import('@/pages/UsersPage').then((m) => ({ default: m.UsersPage })),
  audit: () => import('@/pages/AuditPage').then((m) => ({ default: m.AuditPage })),
  settings: () => import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
} as const;

const pathToLoader: Record<string, () => Promise<unknown>> = {
  '/': routeLoaders.dashboard,
  '/devices': routeLoaders.devices,
  '/monitoring': routeLoaders.monitoring,
  '/sensors': routeLoaders.sensors,
  '/processes': routeLoaders.processes,
  '/alerts': routeLoaders.alerts,
  '/tickets': routeLoaders.tickets,
  '/events': routeLoaders.events,
  '/diagnostics': routeLoaders.diagnostics,
  '/ai-knowledge': routeLoaders.aiKnowledge,
  '/companies': routeLoaders.companies,
  '/inventory': routeLoaders.inventory,
  '/changes': routeLoaders.changes,
  '/software': routeLoaders.software,
  '/maintenances': routeLoaders.maintenances,
  '/warranties': routeLoaders.warranties,
  '/services': routeLoaders.services,
  '/backups': routeLoaders.backups,
  '/reports': routeLoaders.reports,
  '/agents': routeLoaders.agents,
  '/users': routeLoaders.users,
  '/audit': routeLoaders.audit,
  '/settings': routeLoaders.settings,
};

const prefetched = new Set<string>();

/** Pré-carrega o chunk JS da rota no hover/focus do link lateral (executa no máximo uma vez). */
export function prefetchRoute(path: string): void {
  if (prefetched.has(path)) return;
  const loader = pathToLoader[path];
  if (!loader) return;
  prefetched.add(path);
  void loader();
}

/** Pré-carrega silenciosamente todas as rotas em segundo plano para eliminar qualquer flash no primeiro clique. */
export function prefetchAllRoutes(): void {
  const run = () => {
    for (const [path, loader] of Object.entries(pathToLoader)) {
      if (prefetched.has(path)) continue;
      prefetched.add(path);
      void loader();
    }
  };

  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    (window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number })
      .requestIdleCallback(run, { timeout: 1500 });
  } else {
    setTimeout(run, 800);
  }
}
