import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bell,
  Building2,
  CheckCircle2,
  ChevronsDownUp,
  ChevronsUpDown,
  GitCompareArrows,
  HardDrive,
  Headset,
  HeartPulse,
  Lock,
  Monitor,
  RefreshCw,
  Search,
  ShieldAlert,
  User,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { cn, formatBytes, formatRelativeTime, healthScoreColor } from '@/lib/format';
import { KpiCard } from '@/components/ui/KpiCard';
import {
  AlertSeverityBadge,
  AlertStatusBadge,
  BitLockerStatusBadge,
  DiskRiskBadge,
} from '@/components/ui/StatusBadge';
import { diskScoreColors } from '@/components/storage/DiskHealthPanel';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import { ExecutiveChartsRow } from '@/components/dashboard/ExecutiveChartsRow';
import { CompanyNocSection } from '@/components/dashboard/CompanyNocSection';
import type {
  CompanyNocGroup,
  DiskHealthListResponse,
  EnrichedDevice,
} from '@/components/dashboard/types';
import type {
  Company,
  DashboardSummary,
  DeviceSummary,
  DiskHealthItem,
  PagedResult,
} from '@/types/api';

type CompanyFilterMode = 'all' | 'risk' | 'healthy';

const RISK_PRIORITY: Record<string, number> = {
  Critical: 4,
  Warning: 3,
  Attention: 2,
  Unknown: 1,
  Healthy: 0,
};

function diskBadBlocksSum(disk: DiskHealthItem): number {
  return (
    (disk.reallocatedSectorCount ?? 0) +
    (disk.currentPendingSectorCount ?? 0) +
    (disk.offlineUncorrectableCount ?? 0)
  );
}

function deviceSortRank(device: EnrichedDevice): number {
  if (device.status === 'Critical' || device.deviceBadBlocks > 0) return 0;
  if (device.status === 'Warning' || (device.openAlertsCount ?? 0) > 0) return 1;
  if (device.status === 'Online') return 2;
  if (device.status === 'PendingApproval') return 3;
  return 4; // Offline
}

export function DashboardPage() {
  const { selectedCompanyId, setSelectedCompanyId, hasPermission } = useAuth();
  const navigate = useNavigate();

  const [searchTerm, setSearchTerm] = useState('');
  const [filterMode, setFilterMode] = useState<CompanyFilterMode>('all');
  const [collapsedCompanies, setCollapsedCompanies] = useState<Record<string, boolean>>({});

  const canConnectRemote = hasPermission('remote.connect');

  const summaryQuery = useQuery({
    queryKey: ['dashboard', 'summary', selectedCompanyId],
    queryFn: () =>
      api.get<DashboardSummary>('/api/v1/dashboard/summary', {
        companyId: selectedCompanyId || undefined,
      }),
    refetchInterval: 20_000,
  });

  const companiesQuery = useQuery({
    queryKey: ['dashboard', 'companies'],
    queryFn: async () => {
      const res = await api.get<Company[] | { items: Company[] }>('/api/v1/companies');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    refetchInterval: 60_000,
  });

  const devicesQuery = useQuery({
    queryKey: ['dashboard', 'devices', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<PagedResult<DeviceSummary> | DeviceSummary[]>('/api/v1/devices', {
        pageSize: 500,
        companyId: selectedCompanyId || undefined,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    refetchInterval: 15_000,
  });

  const disksHealthQuery = useQuery({
    queryKey: ['dashboard', 'disks-health', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<DiskHealthListResponse | DiskHealthItem[]>('/api/v1/disks/health', {
        companyId: selectedCompanyId || undefined,
      });
      if (Array.isArray(res)) {
        return { disks: res } as DiskHealthListResponse;
      }
      return res ?? { disks: [] };
    },
    refetchInterval: 30_000,
  });

  const data = summaryQuery.data;
  const companies = companiesQuery.data ?? [];
  const devices = devicesQuery.data ?? [];
  const disksHealthList = disksHealthQuery.data?.disks ?? [];

  const isRefreshing =
    summaryQuery.isFetching ||
    companiesQuery.isFetching ||
    devicesQuery.isFetching ||
    disksHealthQuery.isFetching;

  const handleRefreshAll = () => {
    void Promise.all([
      summaryQuery.refetch(),
      companiesQuery.refetch(),
      devicesQuery.refetch(),
      disksHealthQuery.refetch(),
    ]);
  };

  // Mapeia discos por deviceId (guardando o pior disco e total de bad blocks por computador)
  const disksByDeviceMap = useMemo(() => {
    const map = new Map<
      string,
      { worstDisk: DiskHealthItem; totalBadBlocks: number; count: number }
    >();

    for (const disk of disksHealthList) {
      if (!disk.deviceId) continue;
      const bad = diskBadBlocksSum(disk);
      const existing = map.get(disk.deviceId);
      if (!existing) {
        map.set(disk.deviceId, { worstDisk: disk, totalBadBlocks: bad, count: 1 });
        continue;
      }

      const prevWorst = existing.worstDisk;
      const prevRisk = RISK_PRIORITY[prevWorst.riskLevel] ?? 0;
      const nextRisk = RISK_PRIORITY[disk.riskLevel] ?? 0;
      const prevBad = diskBadBlocksSum(prevWorst);

      const isWorse =
        bad > prevBad ||
        (bad === prevBad && nextRisk > prevRisk) ||
        (bad === prevBad && nextRisk === prevRisk && (disk.healthScore ?? 100) < (prevWorst.healthScore ?? 100));

      map.set(disk.deviceId, {
        worstDisk: isWorse ? disk : prevWorst,
        totalBadBlocks: existing.totalBadBlocks + bad,
        count: existing.count + 1,
      });
    }
    return map;
  }, [disksHealthList]);

  // Agrupa dispositivos enriquecidos por empresa e calcula métricas NOC reais por empresa
  const allCompanyGroups = useMemo<CompanyNocGroup[]>(() => {
    const companyMap = new Map<string, Company>();

    const visibleCompanies = selectedCompanyId
      ? companies.filter((c) => c.id === selectedCompanyId)
      : companies;

    for (const comp of visibleCompanies) {
      companyMap.set(comp.id, comp);
    }

    const devicesByCompany = new Map<string, EnrichedDevice[]>();
    for (const comp of visibleCompanies) {
      devicesByCompany.set(comp.id, []);
    }

    for (const dev of devices) {
      if (selectedCompanyId && dev.companyId !== selectedCompanyId) continue;
      const diskInfo = disksByDeviceMap.get(dev.id);
      const enriched: EnrichedDevice = {
        ...dev,
        worstDisk: diskInfo?.worstDisk ?? null,
        deviceBadBlocks: diskInfo?.totalBadBlocks ?? 0,
        disksCount: diskInfo?.count ?? 0,
      };

      const compId = dev.companyId || 'unassigned';
      if (!companyMap.has(compId)) {
        companyMap.set(compId, {
          id: compId,
          name: dev.companyName || 'Empresa não identificada',
          isActive: true,
        });
      }
      const list = devicesByCompany.get(compId) ?? [];
      list.push(enriched);
      devicesByCompany.set(compId, list);
    }

    const groups: CompanyNocGroup[] = [];

    for (const [compId, company] of companyMap.entries()) {
      const compDevices = [...(devicesByCompany.get(compId) ?? [])].sort((a, b) => {
        const rankDiff = deviceSortRank(a) - deviceSortRank(b);
        if (rankDiff !== 0) return rankDiff;
        const aName = (a.displayName || a.hostname).toLowerCase();
        const bName = (b.displayName || b.hostname).toLowerCase();
        return aName.localeCompare(bName);
      });

      const totalDevices = compDevices.length;
      const onlineCount = compDevices.filter((d) => d.status === 'Online').length;
      const warningCount = compDevices.filter((d) => d.status === 'Warning').length;
      const criticalCount = compDevices.filter((d) => d.status === 'Critical').length;
      const offlineCount = compDevices.filter(
        (d) => d.status === 'Offline' || d.status === 'PendingApproval'
      ).length;

      const healthValues = compDevices
        .map((d) => d.lastHealthScore ?? d.healthScore)
        .filter((v): v is number => v != null && !Number.isNaN(v));
      const avgHealthScore =
        healthValues.length > 0
          ? Math.round(healthValues.reduce((acc, v) => acc + v, 0) / healthValues.length)
          : totalDevices === 0
            ? 100
            : 0;

      const cpuValues = compDevices
        .map((d) => d.lastCpuUsagePercent ?? d.cpuUsagePercent)
        .filter((v): v is number => v != null && !Number.isNaN(v));
      const avgCpuPercent =
        cpuValues.length > 0
          ? cpuValues.reduce((acc, v) => acc + v, 0) / cpuValues.length
          : null;

      const ramValues = compDevices
        .map((d) => d.lastMemoryUsagePercent ?? d.memoryUsagePercent)
        .filter((v): v is number => v != null && !Number.isNaN(v));
      const avgMemoryPercent =
        ramValues.length > 0
          ? ramValues.reduce((acc, v) => acc + v, 0) / ramValues.length
          : null;

      const tempValues = compDevices
        .map((d) => d.maxTemperatureC)
        .filter((v): v is number => v != null && !Number.isNaN(v));
      const maxTemperatureC = tempValues.length > 0 ? Math.max(...tempValues) : null;

      const totalOpenAlerts = compDevices.reduce((acc, d) => acc + (d.openAlertsCount ?? 0), 0);
      const totalPendingChanges = compDevices.reduce(
        (acc, d) => acc + (d.pendingChangesCount ?? 0),
        0
      );
      const totalBadBlocks = compDevices.reduce((acc, d) => acc + d.deviceBadBlocks, 0);
      const disksAtRiskCount = compDevices.filter(
        (d) =>
          d.worstDisk &&
          (d.worstDisk.riskLevel === 'Critical' ||
            d.worstDisk.riskLevel === 'Warning' ||
            d.worstDisk.riskLevel === 'Attention')
      ).length;

      const hasRisk =
        criticalCount > 0 ||
        warningCount > 0 ||
        totalOpenAlerts > 0 ||
        totalBadBlocks > 0 ||
        disksAtRiskCount > 0 ||
        (totalDevices > 0 && avgHealthScore < 70);

      groups.push({
        company,
        devices: compDevices,
        totalDevices,
        onlineCount,
        warningCount,
        criticalCount,
        offlineCount,
        avgHealthScore,
        avgCpuPercent,
        avgMemoryPercent,
        maxTemperatureC,
        totalOpenAlerts,
        totalPendingChanges,
        totalBadBlocks,
        disksAtRiskCount,
        hasRisk,
      });
    }

    // Ordenação: críticos / bad blocks primeiro, depois alertas/risco, depois por nome
    return groups.sort((a, b) => {
      const aCrit = a.criticalCount + (a.totalBadBlocks > 0 ? 10 : 0);
      const bCrit = b.criticalCount + (b.totalBadBlocks > 0 ? 10 : 0);
      if (bCrit !== aCrit) return bCrit - aCrit;
      if (Number(b.hasRisk) !== Number(a.hasRisk)) return Number(b.hasRisk) - Number(a.hasRisk);
      if (b.totalOpenAlerts !== a.totalOpenAlerts) return b.totalOpenAlerts - a.totalOpenAlerts;
      return a.company.name.localeCompare(b.company.name);
    });
  }, [companies, devices, disksByDeviceMap, selectedCompanyId]);

  // Aplica busca rápida (empresa, apelido/hostname ou IP) e pílulas de filtro
  const filteredCompanyGroups = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();

    return allCompanyGroups
      .filter((group) => {
        if (filterMode === 'risk') return group.hasRisk;
        if (filterMode === 'healthy') return !group.hasRisk;
        return true;
      })
      .map((group) => {
        if (!query) return group;

        const companyMatches =
          group.company.name.toLowerCase().includes(query) ||
          (group.company.legalName?.toLowerCase().includes(query) ?? false) ||
          (group.company.taxId?.toLowerCase().includes(query) ?? false);

        if (companyMatches) return group;

        const matchingDevices = group.devices.filter((dev) => {
          const name = (dev.displayName || '').toLowerCase();
          const host = (dev.hostname || '').toLowerCase();
          const ip = (dev.primaryIpAddress || dev.ipAddress || '').toLowerCase();
          return name.includes(query) || host.includes(query) || ip.includes(query);
        });

        if (matchingDevices.length === 0) return null;
        return { ...group, devices: matchingDevices };
      })
      .filter((g): g is CompanyNocGroup => g !== null);
  }, [allCompanyGroups, filterMode, searchTerm]);

  const riskCompaniesCount = useMemo(
    () => allCompanyGroups.filter((g) => g.hasRisk).length,
    [allCompanyGroups]
  );
  const healthyCompaniesCount = allCompanyGroups.length - riskCompaniesCount;

  const allExpanded = useMemo(() => {
    if (filteredCompanyGroups.length === 0) return true;
    return filteredCompanyGroups.every((g) => !collapsedCompanies[g.company.id]);
  }, [filteredCompanyGroups, collapsedCompanies]);

  const handleToggleAllCompanies = () => {
    if (allExpanded) {
      const next: Record<string, boolean> = {};
      for (const g of filteredCompanyGroups) {
        next[g.company.id] = true;
      }
      setCollapsedCompanies(next);
    } else {
      setCollapsedCompanies({});
    }
  };

  const handleQuickNavigateCompany = (path: string, companyId: string) => {
    if (companyId && companyId !== 'unassigned') {
      setSelectedCompanyId(companyId);
    }
    navigate(path);
  };

  if (summaryQuery.isLoading) {
    return <LoadingState message="Carregando painel NOC corporativo..." />;
  }

  if (summaryQuery.isError || !data) {
    return <ErrorState error={summaryQuery.error} onRetry={handleRefreshAll} />;
  }

  // Métricas consolidadas do topo
  const totalDevices = data.fleet?.totalDevices ?? devices.length;
  const onlineDevices = data.fleet?.online ?? 0;
  const serversCount = data.fleet?.servers ?? 0;
  const workstationsCount = data.fleet?.workstations ?? 0;

  const avgOperationalHealth = data.scores?.averageOperationalHealth ?? 0;
  const avgPatrimonialCompliance = data.scores?.averagePatrimonialCompliance ?? 0;

  const totalOpenAlerts = data.alerts?.totalOpen ?? 0;
  const criticalAlerts = data.alerts?.critical ?? 0;
  const warningAlerts = data.alerts?.warning ?? 0;

  const pendingHardwareChanges = data.inventory?.pendingHardwareChangesCount ?? 0;
  const recentIncidents = data.recentIncidents ?? [];

  const supportTickets = data.supportTickets;
  const openTicketsCount = supportTickets?.openCount ?? 0;
  const inProgressTicketsCount = supportTickets?.inProgressCount ?? 0;
  const unreadTicketMessagesCount = supportTickets?.unreadMessagesCount ?? 0;
  const recentOpenTickets = supportTickets?.recentOpenTickets ?? [];
  const hasActiveTicketAlert = openTicketsCount > 0 || unreadTicketMessagesCount > 0;

  const storageHealth = data.storageHealth;
  const worstDisks = storageHealth?.worstDisks ?? [];
  const totalMonitoredDisks =
    storageHealth?.totalDisks ?? disksHealthQuery.data?.totalDisks ?? disksHealthList.length;
  const healthyDisksCount =
    storageHealth?.healthyDisks ?? disksHealthQuery.data?.healthyCount ?? 0;
  const atRiskDisksCount =
    storageHealth?.disksAtRisk ??
    (storageHealth?.attentionDisks ?? 0) +
      (storageHealth?.warningDisks ?? 0) +
      (storageHealth?.criticalDisks ?? 0);
  const criticalDisksCount =
    storageHealth?.criticalDisks ?? disksHealthQuery.data?.criticalCount ?? 0;
  const totalBadBlocksCount =
    storageHealth?.totalBadBlocks ??
    (storageHealth?.totalReallocatedSectors ?? 0) +
      (storageHealth?.totalPendingSectors ?? 0) +
      (storageHealth?.totalUncorrectableSectors ?? 0);
  const disksWithBadBlocks = storageHealth?.disksWithBadBlocks ?? 0;
  const totalReadWriteErrors =
    storageHealth?.totalReadWriteErrors ??
    (storageHealth?.totalReadErrorsUncorrected ?? 0) +
      (storageHealth?.totalWriteErrorsUncorrected ?? 0);
  const disksWithRwErrors = storageHealth?.disksWithReadWriteErrors ?? 0;
  const encryptedDisksCount =
    storageHealth?.encryptedDisks ?? disksHealthQuery.data?.protectedBitLockerCount ?? 0;
  const unencryptedDisksCount =
    storageHealth?.unencryptedDisks ?? disksHealthQuery.data?.unprotectedBitLockerCount ?? 0;

  const monitoredCompaniesCount = allCompanyGroups.length;
  const companiesWithOnlineCount = allCompanyGroups.filter((g) => g.onlineCount > 0).length;

  return (
    <div className="space-y-6">
      {/* Cabeçalho da Página */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Visão Geral NOC Corporativa
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Monitoramento setorizado por empresa com telemetria de sensores em tempo real, saúde SMART e governança do parque.
          </p>
        </div>
        <button
          type="button"
          onClick={handleRefreshAll}
          className="iw-btn-secondary"
          disabled={isRefreshing}
        >
          <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
          Atualizar
        </button>
      </div>

      {/* Banner Pulsante de Chamados Abertos (Preservado) */}
      {hasActiveTicketAlert && (
        <div
          role="region"
          aria-label="Alerta de chamados de suporte abertos"
          className="overflow-hidden rounded-xl border-2 border-red-300 bg-gradient-to-r from-red-50 via-amber-50/70 to-white shadow-sm dark:border-red-800/80 dark:from-red-950/50 dark:via-amber-950/30 dark:to-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <div className="flex items-start gap-3.5">
              <div className="relative mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-600 text-white shadow-sm">
                <span className="absolute -right-1 -top-1 flex h-3.5 w-3.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-80" />
                  <span className="relative inline-flex h-3.5 w-3.5 rounded-full border-2 border-white bg-red-500 dark:border-slate-900" />
                </span>
                <Headset className="h-5 w-5" />
              </div>

              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-red-950 dark:text-red-100">
                    {openTicketsCount > 0
                      ? `${openTicketsCount} ${
                          openTicketsCount === 1
                            ? 'chamado aguardando atendimento'
                            : 'chamados aguardando atendimento'
                        }`
                      : 'Novas mensagens de usuários em chamados'}
                  </h2>
                  {unreadTicketMessagesCount > 0 && (
                    <span className="inline-flex items-center rounded-full bg-red-600 px-2.5 py-0.5 font-mono text-[11px] font-bold text-white">
                      {unreadTicketMessagesCount}{' '}
                      {unreadTicketMessagesCount === 1 ? 'mensagem não lida' : 'mensagens não lidas'}
                    </span>
                  )}
                  {inProgressTicketsCount > 0 && (
                    <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-100/80 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                      {inProgressTicketsCount} em atendimento
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-red-900/80 dark:text-red-200/80">
                  Usuários solicitaram suporte diretamente pela estação de trabalho. Clique em um chamado abaixo para iniciar o chat ao vivo ou o acesso remoto.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigate('/tickets')}
              className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-500/30"
            >
              <span>Abrir Chamados</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          {recentOpenTickets.length > 0 && (
            <div className="grid grid-cols-1 gap-2 border-t border-red-200/80 bg-white/75 px-5 py-3 dark:border-red-900/50 dark:bg-slate-900/60 md:grid-cols-2 xl:grid-cols-4">
              {recentOpenTickets.slice(0, 4).map((ticket) => (
                <button
                  key={ticket.id}
                  type="button"
                  onClick={() => navigate(`/tickets?ticketId=${encodeURIComponent(ticket.id)}`)}
                  className="group flex flex-col items-start rounded-lg border border-red-200/70 bg-white px-3 py-2 text-left transition hover:border-red-400 hover:bg-red-50/40 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-red-700/70 dark:hover:bg-red-950/20"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold text-red-700 dark:text-red-400">
                      {ticket.ticketNumber}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {formatRelativeTime(ticket.lastMessageAtUtc || ticket.openedAtUtc)}
                    </span>
                  </div>
                  <p className="mt-0.5 w-full truncate text-xs font-semibold text-slate-900 group-hover:text-brand-700 dark:text-slate-100 dark:group-hover:text-brand-400">
                    {ticket.subject}
                  </p>
                  <div className="mt-1 flex w-full items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                    <span className="inline-flex min-w-0 items-center gap-1 truncate">
                      <User className="h-3 w-3 shrink-0 text-slate-400" />
                      <span className="truncate">{ticket.requesterName}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] font-semibold text-brand-700 dark:text-brand-400">
                      {ticket.deviceHostname}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Faixa de 6 KPIs Executivos Compactos */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <KpiCard
          title="Empresas Monitoradas"
          value={monitoredCompaniesCount}
          subtitle={`${companiesWithOnlineCount} com máquinas online`}
          icon={<Building2 className="h-5 w-5" />}
          tone="info"
          onClick={() => navigate('/companies')}
        />
        <KpiCard
          title="Equipamentos Online"
          value={`${onlineDevices} / ${totalDevices}`}
          subtitle={`${workstationsCount} estações · ${serversCount} servidores`}
          icon={<Monitor className="h-5 w-5" />}
          tone={onlineDevices > 0 ? 'normal' : 'default'}
          onClick={() => navigate('/devices')}
        />
        <KpiCard
          title="Saúde Média da Frota"
          value={`${Math.round(avgOperationalHealth)}/100`}
          subtitle={
            avgOperationalHealth >= 80
              ? 'Operação saudável'
              : avgOperationalHealth >= 50
                ? 'Atenção operacional'
                : 'Risco crítico'
          }
          icon={<HeartPulse className="h-5 w-5" />}
          tone={
            avgOperationalHealth >= 80
              ? 'normal'
              : avgOperationalHealth >= 50
                ? 'attention'
                : 'critical'
          }
        />
        <KpiCard
          title="Alertas Abertos"
          value={totalOpenAlerts}
          subtitle={`${criticalAlerts} críticos · ${warningAlerts} alertas`}
          icon={<Bell className="h-5 w-5" />}
          tone={criticalAlerts > 0 ? 'critical' : totalOpenAlerts > 0 ? 'warning' : 'normal'}
          onClick={() => navigate('/alerts')}
        />
        <KpiCard
          title="Discos em Risco"
          value={atRiskDisksCount}
          subtitle={
            totalBadBlocksCount > 0
              ? `${totalBadBlocksCount.toLocaleString('pt-BR')} bad blocks`
              : `${totalMonitoredDisks} discos monitorados`
          }
          icon={<HardDrive className="h-5 w-5" />}
          tone={
            criticalDisksCount > 0 || totalBadBlocksCount > 0
              ? 'critical'
              : atRiskDisksCount > 0
                ? 'warning'
                : 'normal'
          }
        />
        <KpiCard
          title="Alterações Pendentes"
          value={pendingHardwareChanges}
          subtitle="Auditoria de hardware"
          icon={<GitCompareArrows className="h-5 w-5" />}
          tone={pendingHardwareChanges > 0 ? 'warning' : 'normal'}
          onClick={() => navigate('/changes')}
        />
      </div>

      {/* Linha de Gráficos Executivos ECharts (8 + 4 cols) */}
      <ExecutiveChartsRow
        companyGroups={allCompanyGroups}
        avgOperationalHealth={avgOperationalHealth}
        avgPatrimonialCompliance={avgPatrimonialCompliance}
        encryptedDisksCount={encryptedDisksCount}
        totalMonitoredDisks={totalMonitoredDisks}
        onNavigate={(path) => navigate(path)}
      />

      {/* Coração do Dashboard: Setorização por Empresa ("Painel NOC por Empresa") */}
      <div className="space-y-4">
        {/* Barra de Controle da Seção */}
        <div className="iw-card flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
                Situação por Empresa & Sensores em Tempo Real
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {filteredCompanyGroups.length}{' '}
                {filteredCompanyGroups.length === 1 ? 'empresa exibida' : 'empresas exibidas'} · CPU, RAM, Temperatura e Saúde SMART ao vivo
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Busca Rápida */}
            <div className="relative min-w-[230px] flex-1 sm:w-64 sm:flex-initial">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar empresa, máquina ou IP..."
                aria-label="Buscar empresa, máquina ou IP"
                className="iw-input py-1.5 pl-9 pr-8 text-xs"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  aria-label="Limpar busca"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Pílulas de Filtro Rápido */}
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition',
                  filterMode === 'all'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                )}
              >
                Todas ({allCompanyGroups.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('risk')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition',
                  filterMode === 'risk'
                    ? 'bg-red-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                )}
              >
                Com Alertas / Risco ({riskCompaniesCount})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('healthy')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition',
                  filterMode === 'healthy'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                )}
              >
                Saudáveis ({healthyCompaniesCount})
              </button>
            </div>

            {/* Expandir Todas / Recolher */}
            {filteredCompanyGroups.length > 0 && (
              <button
                type="button"
                onClick={handleToggleAllCompanies}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {allExpanded ? (
                  <>
                    <ChevronsDownUp className="h-3.5 w-3.5" />
                    <span>Recolher</span>
                  </>
                ) : (
                  <>
                    <ChevronsUpDown className="h-3.5 w-3.5" />
                    <span>Expandir Todas</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Lista de Blocos Setorizados por Empresa */}
        {devicesQuery.isLoading && companiesQuery.isLoading ? (
          <LoadingState message="Carregando empresas e sensores em tempo real..." />
        ) : filteredCompanyGroups.length === 0 ? (
          <div className="iw-card p-8">
            <EmptyState
              title="Nenhuma empresa ou equipamento encontrado"
              description={
                searchTerm || filterMode !== 'all'
                  ? 'Ajuste a busca ou limpe o filtro para visualizar todas as empresas monitoradas.'
                  : 'Cadastre empresas e conecte agentes Windows para acompanhar os computadores e sensores em tempo real.'
              }
            />
          </div>
        ) : (
          <div className="space-y-4">
            {filteredCompanyGroups.map((group) => (
              <CompanyNocSection
                key={group.company.id}
                group={group}
                isExpanded={!collapsedCompanies[group.company.id]}
                onToggleExpand={() =>
                  setCollapsedCompanies((prev) => ({
                    ...prev,
                    [group.company.id]: !prev[group.company.id],
                  }))
                }
                canConnectRemote={canConnectRemote}
                onOpenDevice={(deviceId) => navigate(`/devices/${deviceId}`)}
                onConnectRemote={(deviceId) => window.open(`/devices/${deviceId}/remote`, '_blank', 'noopener,noreferrer')}
                onQuickNavigate={handleQuickNavigateCompany}
              />
            ))}
          </div>
        )}
      </div>

      {/* Rodapé Consolidado: Saúde dos Discos (SMART / Bad Blocks / BitLocker) */}
      <div className="iw-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400">
              <HardDrive className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Saúde dos Discos (SMART, Bad Blocks, Leitura/Gravação e Segurança)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Monitoramento preditivo de integridade física, erros de mídia, desgaste e criptografia BitLocker
              </p>
            </div>
          </div>
          {storageHealth?.averageHealthScore != null && totalMonitoredDisks > 0 && (
            <span
              className={cn(
                'rounded-full border border-slate-200 bg-slate-50 px-3 py-1 font-mono text-xs font-bold dark:border-slate-700 dark:bg-slate-800',
                healthScoreColor(storageHealth.averageHealthScore)
              )}
            >
              Saúde Média: {storageHealth.averageHealthScore.toFixed(0)}%
            </span>
          )}
        </div>

        {/* Mini-cards de Indicadores de Armazenamento */}
        <div className="grid grid-cols-1 gap-3 border-b border-slate-200 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-900/40 sm:grid-cols-2 xl:grid-cols-4">
          <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Discos Monitorados</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {totalMonitoredDisks}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">{healthyDisksCount} saudáveis</span>
                {' · '}
                <span className={cn(atRiskDisksCount > 0 ? 'font-semibold text-orange-600 dark:text-orange-400' : '')}>
                  {atRiskDisksCount} em risco{criticalDisksCount > 0 ? ` (${criticalDisksCount} críticos)` : ''}
                </span>
              </p>
            </div>
            <div
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                criticalDisksCount > 0
                  ? 'bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400'
                  : atRiskDisksCount > 0
                    ? 'bg-orange-50 text-orange-600 dark:bg-orange-950/60 dark:text-orange-400'
                    : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400'
              )}
            >
              <HardDrive className="h-4 w-4" />
            </div>
          </div>

          <div
            className={cn(
              'flex items-start justify-between gap-3 rounded-xl border p-3.5',
              totalBadBlocksCount > 0
                ? 'border-red-200 bg-red-50/70 dark:border-red-900/70 dark:bg-red-950/30'
                : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
            )}
          >
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Bad Blocks Detectados</p>
              <p
                className={cn(
                  'mt-1 font-mono text-2xl font-bold tabular-nums',
                  totalBadBlocksCount > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-white'
                )}
              >
                {totalBadBlocksCount.toLocaleString('pt-BR')}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {totalBadBlocksCount > 0
                  ? `${disksWithBadBlocks} disco(s) com setores defeituosos`
                  : 'Realocados, pendentes e incorrigíveis'}
              </p>
            </div>
            <div
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                totalBadBlocksCount > 0
                  ? 'bg-red-100 text-red-600 dark:bg-red-900/60 dark:text-red-400'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
              )}
            >
              <AlertTriangle className="h-4 w-4" />
            </div>
          </div>

          <div
            className={cn(
              'flex items-start justify-between gap-3 rounded-xl border p-3.5',
              totalReadWriteErrors > 0
                ? 'border-orange-200 bg-orange-50/70 dark:border-orange-900/70 dark:bg-orange-950/30'
                : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
            )}
          >
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Erros de Leitura / Gravação</p>
              <p
                className={cn(
                  'mt-1 font-mono text-2xl font-bold tabular-nums',
                  totalReadWriteErrors > 0 ? 'text-orange-600 dark:text-orange-400' : 'text-slate-900 dark:text-white'
                )}
              >
                {totalReadWriteErrors.toLocaleString('pt-BR')}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {totalReadWriteErrors > 0
                  ? `${disksWithRwErrors} disco(s) com erros R/W não corrigidos`
                  : 'Sem erros R/W não corrigidos'}
              </p>
            </div>
            <div
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                totalReadWriteErrors > 0
                  ? 'bg-orange-100 text-orange-600 dark:bg-orange-900/60 dark:text-orange-400'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
              )}
            >
              <Activity className="h-4 w-4" />
            </div>
          </div>

          <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Segurança BitLocker</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {encryptedDisksCount} / {totalMonitoredDisks}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">{encryptedDisksCount} protegidos</span>
                {' · '}
                <span className={cn(unencryptedDisksCount > 0 ? 'font-semibold text-amber-600 dark:text-amber-400' : '')}>
                  {unencryptedDisksCount} sem criptografia
                </span>
              </p>
            </div>
            <div
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                unencryptedDisksCount > 0
                  ? 'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400'
                  : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400'
              )}
            >
              <Lock className="h-4 w-4" />
            </div>
          </div>
        </div>

        {/* Tabela de Discos Monitorados (worstDisks) */}
        {worstDisks.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="Nenhuma leitura SMART de disco recebida ainda"
              description="Assim que os agentes Windows concluírem o primeiro ciclo de coleta SMART e BitLocker, os discos físicos e predições de falha aparecerão aqui."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-semibold">Equipamento</th>
                  <th className="px-4 py-3 font-semibold">Disco</th>
                  <th className="px-4 py-3 font-semibold">Saúde Geral</th>
                  <th className="px-4 py-3 font-semibold">Bad Blocks (R / P / I)</th>
                  <th className="px-4 py-3 font-semibold">Erros R/W</th>
                  <th className="px-4 py-3 font-semibold">Desgaste / Temp.</th>
                  <th className="px-4 py-3 font-semibold">Segurança</th>
                  <th className="px-4 py-3 font-semibold">Predição / Diagnóstico</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {worstDisks.map((disk) => {
                  const score = Math.max(0, Math.min(100, Math.round(disk.healthScore ?? 0)));
                  const scoreStyle = diskScoreColors(score, disk.riskLevel);
                  const reallocated = disk.reallocatedSectorCount ?? 0;
                  const pending = disk.currentPendingSectorCount ?? 0;
                  const uncorrectable = disk.offlineUncorrectableCount ?? 0;
                  const badSum = reallocated + pending + uncorrectable;
                  const readErr = disk.readErrorsUncorrected ?? 0;
                  const writeErr = disk.writeErrorsUncorrected ?? 0;
                  const rwSum = readErr + writeErr;
                  const driveType =
                    disk.mediaType && disk.mediaType !== 'Unknown'
                      ? disk.mediaType
                      : disk.interfaceType && disk.interfaceType !== 'Unknown'
                        ? disk.interfaceType
                        : null;

                  return (
                    <tr
                      key={disk.id || `${disk.deviceId}-${disk.diskIndex}-${disk.serialNumber || disk.model}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => navigate(`/devices/${disk.deviceId}`)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          navigate(`/devices/${disk.deviceId}`);
                        }
                      }}
                      className="cursor-pointer transition hover:bg-slate-50 focus:bg-slate-50 focus:outline-none dark:hover:bg-slate-800/50 dark:focus:bg-slate-800/50"
                    >
                      <td className="px-4 py-3">
                        <span className="font-mono text-xs font-semibold text-brand-600 dark:text-brand-400">
                          {disk.deviceHostname || disk.deviceId.slice(0, 8)}
                        </span>
                        {disk.companyName && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">{disk.companyName}</p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="max-w-[200px] truncate text-xs font-semibold text-slate-900 dark:text-slate-100"
                            title={disk.model}
                          >
                            {disk.model || `Disco #${disk.diskIndex}`}
                          </span>
                          {driveType && (
                            <span className="shrink-0 rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                              {driveType}
                            </span>
                          )}
                        </div>
                        {disk.capacityBytes != null && (
                          <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {formatBytes(disk.capacityBytes)}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center gap-2">
                            <div className="h-2 w-16 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                              <div
                                className={cn('h-full rounded-full', scoreStyle.bar)}
                                style={{ width: `${score}%` }}
                              />
                            </div>
                            <span className={cn('font-mono text-xs font-bold tabular-nums', scoreStyle.text)}>
                              {score}%
                            </span>
                          </div>
                          <div>
                            <DiskRiskBadge riskLevel={disk.riskLevel} className="px-2 py-0 text-[11px]" />
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">
                        <span
                          className={cn(
                            badSum > 0
                              ? 'font-bold text-red-600 dark:text-red-400'
                              : 'text-slate-600 dark:text-slate-400'
                          )}
                          title={`Realocados: ${reallocated} | Pendentes: ${pending} | Incorrigíveis: ${uncorrectable}`}
                        >
                          {reallocated} / {pending} / {uncorrectable}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">
                        <span
                          className={cn(
                            rwSum > 0
                              ? 'font-bold text-orange-600 dark:text-orange-400'
                              : 'text-slate-600 dark:text-slate-400'
                          )}
                          title={`Leitura não corrigidos: ${readErr} | Gravação não corrigidos: ${writeErr}`}
                        >
                          {readErr} / {writeErr}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs tabular-nums">
                        <span className="text-slate-700 dark:text-slate-300">
                          {disk.wearPercentage != null ? `${disk.wearPercentage.toFixed(0)}%` : '—'}
                        </span>
                        <span className="mx-1 text-slate-400">·</span>
                        <span
                          className={cn(
                            disk.temperatureC != null && disk.temperatureC >= 60
                              ? 'font-bold text-red-600 dark:text-red-400'
                              : disk.temperatureC != null && disk.temperatureC >= 50
                                ? 'font-semibold text-orange-600 dark:text-orange-400'
                                : 'text-slate-700 dark:text-slate-300'
                          )}
                        >
                          {disk.temperatureC != null ? `${disk.temperatureC.toFixed(0)} °C` : '—'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-0.5">
                          <BitLockerStatusBadge status={disk.bitLockerStatus} className="px-2 py-0 text-[11px]" />
                          {disk.encryptionMethod && (
                            <span className="font-mono text-[10px] text-slate-400">
                              {disk.encryptionMethod}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <p
                          className={cn(
                            'max-w-[240px] truncate text-xs',
                            disk.riskLevel === 'Critical' || disk.predictFailure
                              ? 'font-semibold text-red-600 dark:text-red-400'
                              : disk.riskLevel === 'Warning'
                                ? 'font-medium text-orange-600 dark:text-orange-400'
                                : 'text-slate-600 dark:text-slate-400'
                          )}
                          title={disk.estimatedFailureSummary || undefined}
                        >
                          {disk.estimatedFailureSummary || 'Operando dentro dos parâmetros normais'}
                        </p>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Incidentes Recentes */}
      <div className="iw-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-brand-600 dark:text-brand-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Incidentes e Alertas Recentes
            </h2>
          </div>
          <button
            type="button"
            onClick={() => navigate('/alerts')}
            className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-400"
          >
            Ver todos os alertas
          </button>
        </div>

        {recentIncidents.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="Nenhum incidente recente registrado"
              description="Quando regras de alerta forem disparadas ou alterações críticas forem detectadas, elas aparecerão aqui."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-3 font-semibold">Incidente</th>
                  <th className="px-5 py-3 font-semibold">Equipamento</th>
                  <th className="px-5 py-3 font-semibold">Empresa</th>
                  <th className="px-5 py-3 font-semibold">Severidade</th>
                  <th className="px-5 py-3 font-semibold">Status</th>
                  <th className="px-5 py-3 font-semibold">Ocorrência</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {recentIncidents.map((inc) => (
                  <tr key={inc.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                      {inc.title}
                    </td>
                    <td className="px-5 py-3">
                      {inc.deviceId ? (
                        <button
                          type="button"
                          onClick={() => navigate(`/devices/${inc.deviceId}`)}
                          className="font-mono text-xs font-medium text-brand-600 hover:underline dark:text-brand-400"
                        >
                          {inc.deviceHostname || inc.deviceName || '—'}
                        </button>
                      ) : (
                        <span className="font-mono text-xs">{inc.deviceHostname || inc.deviceName || '—'}</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-slate-600 dark:text-slate-400">
                      {inc.companyName || '—'}
                    </td>
                    <td className="px-5 py-3">
                      <AlertSeverityBadge severity={inc.severity} />
                    </td>
                    <td className="px-5 py-3">
                      <AlertStatusBadge status={inc.status} />
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-500 dark:text-slate-400">
                      {formatRelativeTime(inc.occurredAtUtc || inc.openedAtUtc)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
