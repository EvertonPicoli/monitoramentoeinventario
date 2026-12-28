import { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AppWindow,
  ArrowRight,
  Bell,
  BrainCircuit,
  Building2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Cpu,
  FileCheck2,
  GitCompareArrows,
  HardDrive,
  Headset,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Radio,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  Stethoscope,
  Sun,
  User,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { TICKET_ALERT_EVENT_NAME, useTelemetryHub } from '@/lib/signalr';
import { cn } from '@/lib/format';
import { useAuth } from '@/contexts/AuthContext';
import { useTheme } from '@/contexts/ThemeContext';
import type { Company, SupportTicketRealtimeAlert, SupportTicketSummary } from '@/types/api';

interface NavItem {
  label: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: string;
  distributorOnly?: boolean;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Monitoramento',
    items: [
      { label: 'Visão Geral', to: '/', icon: LayoutDashboard, distributorOnly: true },
      { label: 'Equipamentos', to: '/devices', icon: Monitor },
      { label: 'Monitoramento', to: '/monitoring', icon: Activity, distributorOnly: true },
      { label: 'Sensores', to: '/sensors', icon: Cpu, distributorOnly: true },
      { label: 'Processos', to: '/processes', icon: Layers, distributorOnly: true },
      { label: 'Alertas', to: '/alerts', icon: Bell, distributorOnly: true },
      { label: 'Chamados', to: '/tickets', icon: Headset, distributorOnly: true },
      { label: 'Eventos', to: '/events', icon: ScrollText, distributorOnly: true },
      { label: 'Diagnósticos', to: '/diagnostics', icon: Stethoscope, distributorOnly: true },
      { label: 'IA & Aprendizado', to: '/ai-knowledge', icon: BrainCircuit, distributorOnly: true },
    ],
  },
  {
    title: 'Patrimônio & Inventário',
    items: [
      { label: 'Empresas', to: '/companies', icon: Building2, permission: 'companies.manage', distributorOnly: true },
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
      { label: 'Agentes', to: '/agents', icon: Radio, permission: 'agents.manage', distributorOnly: true },
    ],
  },
  {
    title: 'Administração',
    items: [
      { label: 'Usuários', to: '/users', icon: Users, permission: 'users.manage', distributorOnly: true },
      { label: 'Auditoria', to: '/audit', icon: ClipboardList, permission: 'audit.read', distributorOnly: true },
      { label: 'Configurações', to: '/settings', icon: Settings, permission: 'settings.manage', distributorOnly: true },
    ],
  },
];

export function AppLayout() {
  const { user, logout, selectedCompanyId, setSelectedCompanyId, hasPermission, isClientPortal } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const hasFixedCompany = Boolean(user && !user.isSuperAdmin && user.companyId);

  const visibleNavGroups = useMemo(() => {
    return NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        if (isClientPortal && item.distributorOnly) return false;
        if (item.permission && !hasPermission(item.permission)) return false;
        return true;
      }),
    })).filter((group) => group.items.length > 0);
  }, [isClientPortal, hasPermission]);

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [ticketAlerts, setTicketAlerts] = useState<SupportTicketRealtimeAlert[]>([]);

  const location = useLocation();
  const realtime = useTelemetryHub(true, user?.tenantId);

  const companiesQuery = useQuery({
    queryKey: ['companies', 'selector'],
    queryFn: async () => {
      const res = await api.get<Company[] | { items: Company[] }>('/api/v1/companies');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: !hasFixedCompany || !user?.companyName,
    staleTime: 60_000,
    retry: 1,
  });

  const ticketsBadgeQuery = useQuery({
    queryKey: ['tickets', 'nav-badge', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<SupportTicketSummary[] | { items?: SupportTicketSummary[] }>(
        '/api/v1/tickets',
        { companyId: selectedCompanyId || undefined }
      );
      if (Array.isArray(res)) return res;
      return Array.isArray(res?.items) ? res.items : [];
    },
    refetchInterval: 15_000,
    retry: 1,
  });

  const { pendingTicketsBadgeCount, openTicketsCount, unreadTicketMessagesCount } = useMemo(() => {
    const list = ticketsBadgeQuery.data ?? [];
    const open = list.filter((t) => t.status === 'Open').length;
    const unreadMsgs = list.reduce((sum, t) => sum + (t.unreadForTechCount || 0), 0);
    const needingAttention = list.filter(
      (t) => t.status === 'Open' || (t.unreadForTechCount || 0) > 0
    ).length;
    return {
      pendingTicketsBadgeCount: Math.max(needingAttention, unreadMsgs > 0 ? unreadMsgs : open),
      openTicketsCount: open,
      unreadTicketMessagesCount: unreadMsgs,
    };
  }, [ticketsBadgeQuery.data]);

  useEffect(() => {
    const handleTicketAlert = (event: Event) => {
      const customEvent = event as CustomEvent<SupportTicketRealtimeAlert>;
      const detail = customEvent.detail;
      if (!detail || !detail.ticketId) return;

      setTicketAlerts((prev) => {
        const withoutSameTicket = prev.filter((item) => item.ticketId !== detail.ticketId);
        return [detail, ...withoutSameTicket].slice(0, 3);
      });
    };

    window.addEventListener(TICKET_ALERT_EVENT_NAME, handleTicketAlert);
    return () => {
      window.removeEventListener(TICKET_ALERT_EVENT_NAME, handleTicketAlert);
    };
  }, []);

  const dismissTicketAlert = (alertId: string) => {
    setTicketAlerts((prev) => prev.filter((item) => item.id !== alertId));
  };

  const handleAttendTicketAlert = (alertItem: SupportTicketRealtimeAlert) => {
    dismissTicketAlert(alertItem.id);
    navigate(`/tickets?ticketId=${encodeURIComponent(alertItem.ticketId)}`);
  };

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
    <div className="flex h-full flex-col bg-[#182433] text-[#c3cdd9] dark:bg-[#151f2c]">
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
                {isClientPortal ? 'Portal do Cliente' : 'Enterprise'}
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
        {visibleNavGroups.map((group) => (
          <div key={group.title}>
            {!collapsed && (
              <p className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {group.title}
              </p>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isTicketsItem = item.to === '/tickets';
                const showTicketBadge = isTicketsItem && pendingTicketsBadgeCount > 0;
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.to === '/'}
                      onClick={() => setMobileOpen(false)}
                      title={
                        collapsed
                          ? showTicketBadge
                            ? `${item.label} (${openTicketsCount} abertos · ${unreadTicketMessagesCount} não lidas)`
                            : item.label
                          : undefined
                      }
                      className={({ isActive }) =>
                        cn(
                          'relative flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors',
                          collapsed && 'justify-center px-2',
                          isActive
                            ? 'text-white'
                            : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive && (
                            <motion.span
                              layoutId="iw-sidebar-active"
                              className="absolute inset-0 rounded-lg bg-brand-600 shadow-sm"
                              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                              aria-hidden="true"
                            />
                          )}
                          <Icon className="relative z-10 h-4 w-4 shrink-0" />
                          {!collapsed && <span className="relative z-10 flex-1 truncate">{item.label}</span>}
                          {showTicketBadge && !collapsed && (
                            <span
                              className="relative z-10 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-600 px-1.5 font-mono text-[10px] font-bold text-white shadow-sm"
                              title={`${openTicketsCount} chamado(s) aberto(s) · ${unreadTicketMessagesCount} mensagem(ns) não lida(s)`}
                        >
                          <span className="absolute inset-0 animate-ping rounded-full bg-red-500 opacity-50" />
                          <span className="relative">
                            {pendingTicketsBadgeCount > 99 ? '99+' : pendingTicketsBadgeCount}
                          </span>
                        </span>
                      )}
                      {showTicketBadge && collapsed && (
                        <span className="absolute right-2 top-1.5 z-10 flex h-2.5 w-2.5">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75" />
                          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-600" />
                        </span>
                      )}
                        </>
                      )}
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
          'hidden shrink-0 border-r border-[#243044] bg-[#182433] transition-all duration-200 lg:block dark:bg-[#151f2c]',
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
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#dce1e7] bg-white px-4 shadow-[0_1px_2px_rgba(24,36,51,0.03)] dark:border-[#243044] dark:bg-[#1b2434] lg:px-6">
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
                className="w-full rounded border border-[#dce1e7] bg-[#f6f8fb] py-1.5 pl-9 pr-3 text-sm text-[#182433] placeholder:text-[#86919e] focus:border-[#0054a6] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0054a6]/15 dark:border-[#243044] dark:bg-[#151f2c] dark:text-[#eef1f4] dark:focus:bg-[#151f2c]"
              />
            </form>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Global Company Filter or Fixed Client Company Badge */}
            {hasFixedCompany ? (
              <div
                className="hidden items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 dark:border-slate-700 dark:bg-slate-800/80 md:flex"
                title={user?.companyName || companies[0]?.name || 'Minha Empresa'}
              >
                <Building2 className="h-4 w-4 shrink-0 text-brand-600 dark:text-brand-400" />
                <div className="min-w-0 leading-tight">
                  <p className="max-w-[200px] truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {user?.companyName || companies[0]?.name || 'Minha Empresa'}
                  </p>
                  {isClientPortal && (
                    <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                      Portal do Cliente
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="hidden items-center gap-1.5 md:flex">
                <Building2 className="h-4 w-4 text-slate-400" />
                <select
                  aria-label="Filtrar por empresa"
                  value={selectedCompanyId}
                  onChange={(e) => setSelectedCompanyId(e.target.value)}
                  className="max-w-[200px] rounded border border-[#dce1e7] bg-white px-2.5 py-1.5 text-xs font-medium text-[#182433] focus:border-[#0054a6] focus:outline-none dark:border-[#243044] dark:bg-[#151f2c] dark:text-[#eef1f4]"
                >
                  <option value="">Todas as empresas</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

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
                className="flex items-center gap-2 rounded border border-[#dce1e7] bg-white py-1 pl-1.5 pr-2.5 text-left hover:bg-[#f6f8fb] dark:border-[#243044] dark:bg-[#151f2c] dark:hover:bg-[#243044]"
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
                      : isClientPortal
                        ? 'Portal do Cliente'
                        : user?.roles?.[0] || user?.role || 'Usuário'}
                  </p>
                </div>
              </button>

              {userMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setUserMenuOpen(false)} />
                  <div className="absolute right-0 z-50 mt-2 w-60 rounded-md border border-[#dce1e7] bg-white p-2 shadow-lg dark:border-[#243044] dark:bg-[#1b2434]">
                    <div className="border-b border-slate-100 px-3 py-2 dark:border-slate-800">
                      <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {user?.fullName}
                      </p>
                      <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                        {user?.email}
                      </p>
                    </div>
                    {hasPermission('settings.manage') && (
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
                    )}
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
        <main className="flex-1 bg-[#f6f8fb] p-4 dark:bg-[#151f2c] lg:p-6">
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0.94, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          >
            <Outlet />
          </motion.div>
        </main>
      </div>

      {/* Alertas Flutuantes Globais de Chamados em Tempo Real */}
      {ticketAlerts.length > 0 && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed right-4 top-20 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-3 sm:right-6"
        >
          {ticketAlerts.map((alertItem) => (
            <div
              key={alertItem.id}
              role="alert"
              className="pointer-events-auto overflow-hidden rounded-xl border border-red-200 bg-white shadow-2xl ring-1 ring-red-500/15 dark:border-red-900/70 dark:bg-slate-900 dark:ring-red-500/20"
            >
              <div className="flex items-start gap-3 p-4">
                <div className="relative mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-600 dark:bg-red-950/70 dark:text-red-400">
                  <span className="absolute -right-0.5 -top-0.5 flex h-2.5 w-2.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75" />
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-600" />
                  </span>
                  <Headset className="h-4 w-4" />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wide text-red-600 dark:text-red-400">
                        {alertItem.eventType === 'opened'
                          ? 'Novo Chamado Aberto'
                          : 'Nova Mensagem no Chamado'}
                      </p>
                      {alertItem.ticketNumber && (
                        <p className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          {alertItem.ticketNumber}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => dismissTicketAlert(alertItem.id)}
                      className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                      aria-label="Fechar alerta"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-700 dark:text-slate-200">
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <User className="h-3.5 w-3.5 text-slate-400" />
                      {alertItem.requesterName}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-brand-700 dark:bg-slate-800 dark:text-brand-400">
                      <Monitor className="h-3 w-3" />
                      {alertItem.deviceHostname}
                    </span>
                  </div>

                  {(alertItem.messagePreview || alertItem.subject) && (
                    <p className="mt-1.5 line-clamp-2 text-xs text-slate-600 dark:text-slate-400">
                      {alertItem.messagePreview || alertItem.subject}
                    </p>
                  )}

                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleAttendTicketAlert(alertItem)}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700"
                    >
                      <span>Atender Agora</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => dismissTicketAlert(alertItem.id)}
                      className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      Dispensar
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
