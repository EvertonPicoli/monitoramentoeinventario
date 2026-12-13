import { useMemo, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AppWindow,
  Bell,
  Building2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Cpu,
  DatabaseBackup,
  FileBarChart2,
  FileCheck2,
  GitCompareArrows,
  HardDrive,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Monitor,
  Moon,
  Radio,
  ScrollText,
  Search,
  ServerCog,
  Settings,
  ShieldCheck,
  Stethoscope,
  Sun,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useTelemetryHub } from '@/lib/signalr';
import { cn } from '@/lib/format';
import { useAuth } from '@/contexts/AuthContext';
import { useTheme } from '@/contexts/ThemeContext';
import type { Company } from '@/types/api';

interface NavItem {
  label: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Monitoramento',
    items: [
      { label: 'Visão Geral', to: '/', icon: LayoutDashboard },
      { label: 'Equipamentos', to: '/devices', icon: Monitor },
      { label: 'Monitoramento', to: '/monitoring', icon: Activity },
      { label: 'Sensores', to: '/sensors', icon: Cpu },
      { label: 'Alertas', to: '/alerts', icon: Bell },
      { label: 'Eventos', to: '/events', icon: ScrollText },
      { label: 'Diagnósticos', to: '/diagnostics', icon: Stethoscope },
    ],
  },
  {
    title: 'Patrimônio & Inventário',
    items: [
      { label: 'Empresas', to: '/companies', icon: Building2 },
      { label: 'Unidades', to: '/sites', icon: MapPin },
      { label: 'Inventário', to: '/inventory', icon: HardDrive },
      { label: 'Alterações de Hardware', to: '/changes', icon: GitCompareArrows },
      { label: 'Software', to: '/software', icon: AppWindow },
      { label: 'Manutenções', to: '/maintenances', icon: Wrench },
      { label: 'Garantias', to: '/warranties', icon: FileCheck2 },
    ],
  },
  {
    title: 'Operações',
    items: [
      { label: 'Serviços', to: '/services', icon: ServerCog },
      { label: 'Backups', to: '/backups', icon: DatabaseBackup },
      { label: 'Relatórios', to: '/reports', icon: FileBarChart2 },
      { label: 'Agentes', to: '/agents', icon: Radio },
    ],
  },
  {
    title: 'Administração',
    items: [
      { label: 'Usuários', to: '/users', icon: Users },
      { label: 'Auditoria', to: '/audit', icon: ClipboardList },
      { label: 'Configurações', to: '/settings', icon: Settings },
    ],
  },
];

export function AppLayout() {
  const { user, logout, selectedCompanyId, setSelectedCompanyId } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const realtime = useTelemetryHub(true, user?.tenantId);

  const companiesQuery = useQuery({
    queryKey: ['companies', 'selector'],
    queryFn: async () => {
      const res = await api.get<Company[] | { items: Company[] }>('/api/v1/companies');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    staleTime: 60_000,
    retry: 1,
  });

  const companies = companiesQuery.data ?? [];

  const handleGlobalSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const term = globalSearch.trim();
    if (!term) return;
    navigate(`/devices?search=${encodeURIComponent(term)}`);
    setGlobalSearch('');
  };

  const realtimeBadge = useMemo(() => {
    if (realtime.status === 'connected') {
      return {
        dot: 'bg-emerald-500',
        text: 'Tempo real ativo',
        classes: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-300',
      };
    }
    if (realtime.status === 'reconnecting') {
      return {
        dot: 'bg-amber-500 animate-pulse',
        text: 'Reconectando...',
        classes: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-300',
      };
    }
    return {
      dot: 'bg-slate-400',
      text: 'Tempo real offline',
      classes: 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400',
    };
  }, [realtime.status]);

  const initials = (user?.fullName || user?.email || 'IW')
    .split(' ')
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-900 text-slate-200 dark:bg-slate-950">
      {/* Brand */}
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-slate-800 px-4">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-white shadow-sm">
            <ShieldCheck className="h-5 w-5" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="truncate text-sm font-bold tracking-tight text-white">InfraWatch</p>
              <p className="truncate text-[10px] font-medium uppercase tracking-widest text-slate-400">
                Enterprise
              </p>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="hidden rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:inline-flex"
          title={collapsed ? 'Expandir menu' : 'Recolher menu'}
          aria-label={collapsed ? 'Expandir menu' : 'Recolher menu'}
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>

        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
          aria-label="Fechar menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="Navegação principal">
        {NAV_GROUPS.map((group) => (
          <div key={group.title}>
            {!collapsed && (
              <p className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {group.title}
              </p>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.to === '/'}
                      onClick={() => setMobileOpen(false)}
                      title={collapsed ? item.label : undefined}
                      className={({ isActive }) =>
                        cn(
                          'flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium transition',
                          collapsed && 'justify-center px-2',
                          isActive
                            ? 'bg-brand-600 text-white shadow-sm'
                            : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                        )
                      }
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Footer Info */}
      {!collapsed && (
        <div className="border-t border-slate-800 px-4 py-3 text-[11px] text-slate-500">
          <p className="font-medium text-slate-400">InfraWatch Enterprise v1.0</p>
          <p>Monitoramento &amp; Patrimônio TI</p>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50 dark:bg-slate-950">
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          'hidden shrink-0 border-r border-slate-800 transition-all duration-200 lg:block',
          collapsed ? 'w-[72px]' : 'w-64'
        )}
      >
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-slate-950/60" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 w-64 max-w-[85vw]">{sidebarContent}</div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Header */}
        <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95 lg:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
              aria-label="Abrir menu"
            >
              <Menu className="h-5 w-5" />
            </button>

            <form onSubmit={handleGlobalSearchSubmit} className="relative hidden max-w-md flex-1 sm:block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Pesquisar equipamento, IP, serial ou patrimônio..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-100 dark:focus:bg-slate-900"
              />
            </form>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Global Company Filter */}
            <div className="hidden items-center gap-1.5 md:flex">
              <Building2 className="h-4 w-4 text-slate-400" />
              <select
                aria-label="Filtrar por empresa"
                value={selectedCompanyId}
                onChange={(e) => setSelectedCompanyId(e.target.value)}
                className="max-w-[200px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-brand-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <option value="">Todas as empresas</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* SignalR Indicator */}
            <div
              className={cn(
                'hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium xl:inline-flex',
                realtimeBadge.classes
              )}
              title={
                realtime.lastEventAt
                  ? `Último evento em tempo real: ${realtime.lastEventAt.toLocaleTimeString('pt-BR')}`
                  : 'Conexão SignalR (/hubs/telemetry)'
              }
            >
              <span className={cn('h-2 w-2 rounded-full', realtimeBadge.dot)} />
              <span>{realtimeBadge.text}</span>
            </div>

            {/* Theme Toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              title={theme === 'dark' ? 'Mudar para tema claro' : 'Mudar para tema escuro'}
              aria-label="Alternar tema"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {/* User Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white py-1 pl-1.5 pr-2.5 text-left hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-brand-600 text-xs font-semibold text-white">
                  {initials}
                </span>
                <div className="hidden max-w-[140px] sm:block">
                  <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {user?.fullName || 'Usuário'}
                  </p>
                  <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                    {user?.isSuperAdmin
                      ? 'Superadministrador'
                      : user?.roles?.[0] || user?.role || 'Usuário'}
                  </p>
                </div>
              </button>

              {userMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setUserMenuOpen(false)} />
                  <div className="absolute right-0 z-50 mt-2 w-60 rounded-xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                    <div className="border-b border-slate-100 px-3 py-2 dark:border-slate-800">
                      <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {user?.fullName}
                      </p>
                      <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                        {user?.email}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        navigate('/settings');
                      }}
                      className="mt-1 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Settings className="h-4 w-4" />
                      Configurações
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        logout();
                        navigate('/login');
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50"
                    >
                      <LogOut className="h-4 w-4" />
                      Sair da sessão
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Page Body */}
        <main className="flex-1 p-4 lg:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
