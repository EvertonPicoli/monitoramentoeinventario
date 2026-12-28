import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type * as echarts from 'echarts';
import {
  Activity,
  BarChart3,
  Cpu,
  Flame,
  HardDrive,
  LayoutGrid,
  MemoryStick,
  Monitor,
  MonitorPlay,
  Search,
  Thermometer,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { cn, formatPercent, formatRelativeTime, formatTemp, healthScoreColor } from '@/lib/format';
import { DeviceStatusBadge } from '@/components/ui/StatusBadge';
import { EChart } from '@/components/ui/EChart';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import {
  CompanySelectorGrid,
  HierarchyBreadcrumb,
  type CompanyCardItem,
} from '@/components/hierarchy/CompanySelectorGrid';
import { GrafanaNocPanel } from '@/components/GrafanaNocPanel';
import type { Company, DeviceSummary, PagedResult } from '@/types/api';

type StatusFilter = 'all' | 'Online' | 'Offline' | 'Alert';

function getDeviceDisplayName(d: DeviceSummary): string {
  return (d.displayName && d.displayName.trim()) || d.hostname;
}

function getCpu(d: DeviceSummary): number | null {
  return d.lastCpuUsagePercent ?? d.cpuUsagePercent ?? null;
}

function getRam(d: DeviceSummary): number | null {
  return d.lastMemoryUsagePercent ?? d.memoryUsagePercent ?? null;
}

function getDisk(d: DeviceSummary): number | null {
  return d.lastHighestDiskUsagePercent ?? d.diskUsagePercent ?? null;
}

function getHealth(d: DeviceSummary): number | null {
  return d.lastHealthScore ?? d.healthScore ?? null;
}

function progressBarTone(value: number | null, warnAt = 75, critAt = 90): string {
  if (value === null || value === undefined) return 'bg-slate-300 dark:bg-slate-700';
  if (value >= critAt) return 'bg-red-500';
  if (value >= warnAt) return 'bg-amber-500';
  return 'bg-brand-600';
}

export function MonitoringPage() {
  const { selectedCompanyId, hasPermission } = useAuth();
  const navigate = useNavigate();
  const canConnectRemote = hasPermission('remote.connect');

  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [viewMode, setViewMode] = useState<'grafana' | 'standard'>('grafana');

  useEffect(() => {
    setActiveCompanyId(null);
    setSearch('');
    setStatusFilter('all');
  }, [selectedCompanyId]);

  const companiesQuery = useQuery({
    queryKey: ['companies', 'monitoring-hierarchy'],
    queryFn: async () => {
      const res = await api.get<PagedResult<Company> | Company[]>('/api/v1/companies');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    staleTime: 60_000,
  });

  const devicesQuery = useQuery({
    queryKey: ['devices', 'monitoring', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<PagedResult<DeviceSummary> | DeviceSummary[]>('/api/v1/devices', {
        companyId: selectedCompanyId || undefined,
        pageSize: 500,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    refetchInterval: 15_000,
  });

  const companies = useMemo(() => {
    const all = companiesQuery.data ?? [];
    return selectedCompanyId ? all.filter((c) => c.id === selectedCompanyId) : all;
  }, [companiesQuery.data, selectedCompanyId]);

  const allDevices = devicesQuery.data ?? [];

  const companyCards = useMemo<CompanyCardItem[]>(() => {
    return companies.map((company) => {
      const list = allDevices.filter((d) => d.companyId === company.id);
      const onlineCount = list.filter((d) => d.status === 'Online').length;
      const alertCriticalCount = list.filter(
        (d) => d.status === 'Warning' || d.status === 'Critical'
      ).length;
      const openAlertsCount = list.reduce((sum, d) => sum + (d.openAlertsCount ?? 0), 0);
      const healthScores = list
        .map((d) => getHealth(d))
        .filter((v): v is number => v !== null && v !== undefined);
      const avgHealth =
        healthScores.length > 0
          ? Math.round(healthScores.reduce((a, b) => a + b, 0) / healthScores.length)
          : null;

      return {
        id: company.id,
        name: company.name,
        legalName: company.legalName,
        taxId: company.taxId,
        badgeText:
          openAlertsCount > 0
            ? `${openAlertsCount} ${openAlertsCount === 1 ? 'alerta aberto' : 'alertas abertos'}`
            : null,
        badgeTone: openAlertsCount > 0 ? 'danger' : undefined,
        footerHint:
          list.length === 0
            ? 'Nenhum computador vinculado'
            : avgHealth !== null
              ? `Saúde média ${avgHealth}/100`
              : `${list.length} ${list.length === 1 ? 'computador monitorado' : 'computadores monitorados'}`,
        metrics: [
          { label: 'Computadores', value: list.length },
          {
            label: 'Online',
            value: onlineCount,
            tone: onlineCount > 0 ? 'success' : 'muted',
          },
          {
            label: 'Alertas / Críticos',
            value: alertCriticalCount,
            tone: alertCriticalCount > 0 ? 'danger' : 'muted',
          },
        ],
      };
    });
  }, [companies, allDevices]);

  const activeCompany = useMemo(
    () => companies.find((c) => c.id === activeCompanyId) ?? null,
    [companies, activeCompanyId]
  );

  const companyDevices = useMemo(
    () => (activeCompanyId ? allDevices.filter((d) => d.companyId === activeCompanyId) : []),
    [allDevices, activeCompanyId]
  );

  const statusCounts = useMemo(() => {
    const online = companyDevices.filter((d) => d.status === 'Online').length;
    const offline = companyDevices.filter((d) => d.status === 'Offline').length;
    const alert = companyDevices.filter(
      (d) => d.status === 'Warning' || d.status === 'Critical'
    ).length;
    return { all: companyDevices.length, online, offline, alert };
  }, [companyDevices]);

  const filteredDevices = useMemo(() => {
    const term = search.trim().toLowerCase();
    return companyDevices.filter((d) => {
      if (statusFilter === 'Online' && d.status !== 'Online') return false;
      if (statusFilter === 'Offline' && d.status !== 'Offline') return false;
      if (statusFilter === 'Alert' && d.status !== 'Warning' && d.status !== 'Critical') {
        return false;
      }
      if (!term) return true;
      const hay = [
        d.displayName,
        d.hostname,
        d.primaryIpAddress,
        d.ipAddress,
        d.operatingSystem,
        d.loggedInUser,
        d.assignedUser,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(term);
    });
  }, [companyDevices, search, statusFilter]);

  const topResourcesOption = useMemo<echarts.EChartsOption>(() => {
    const top = [...filteredDevices]
      .sort((a, b) => (getCpu(b) ?? 0) - (getCpu(a) ?? 0))
      .slice(0, 10);
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { top: 0 },
      grid: { left: 12, right: 16, top: 32, bottom: 24, containLabel: true },
      xAxis: {
        type: 'category',
        data: top.map((d) => getDeviceDisplayName(d)),
        axisLabel: { rotate: 20 },
      },
      yAxis: { type: 'value', max: 100, axisLabel: { formatter: '{value}%' } },
      series: [
        {
          name: 'CPU %',
          type: 'bar',
          data: top.map((d) => getCpu(d) ?? 0),
          itemStyle: { color: '#2563eb' },
        },
        {
          name: 'Memória %',
          type: 'bar',
          data: top.map((d) => getRam(d) ?? 0),
          itemStyle: { color: '#10b981' },
        },
        {
          name: 'Disco %',
          type: 'bar',
          data: top.map((d) => getDisk(d) ?? 0),
          itemStyle: { color: '#f97316' },
        },
      ],
    };
  }, [filteredDevices]);

  const hotDevices = useMemo(
    () => filteredDevices.filter((d) => (d.maxTemperatureC ?? 0) >= 75),
    [filteredDevices]
  );

  const criticalDisk = useMemo(
    () => filteredDevices.filter((d) => (getDisk(d) ?? 0) >= 85),
    [filteredDevices]
  );

  const handleBackToCompanies = () => {
    setActiveCompanyId(null);
    setSearch('');
    setStatusFilter('all');
  };

  if (companiesQuery.isLoading || devicesQuery.isLoading) {
    return <LoadingState message="Carregando telemetria em tempo real..." />;
  }
  if (companiesQuery.isError) {
    return <ErrorState error={companiesQuery.error} onRetry={() => void companiesQuery.refetch()} />;
  }
  if (devicesQuery.isError) {
    return <ErrorState error={devicesQuery.error} onRetry={() => void devicesQuery.refetch()} />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Monitoramento em Tempo Real
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {activeCompanyId === null
            ? 'Selecione uma empresa para acompanhar a telemetria em tempo real de CPU, memória, disco e temperatura.'
            : `Telemetria em tempo real dos computadores de ${activeCompany?.name ?? 'Empresa selecionada'}.`}
        </p>
      </div>

      {activeCompanyId === null ? (
        <CompanySelectorGrid
          companies={companyCards}
          onSelectCompany={(id) => {
            setActiveCompanyId(id);
            setSearch('');
            setStatusFilter('all');
          }}
          actionLabel="Ver computadores"
          emptyTitle="Nenhuma empresa encontrada"
          emptyDescription="Cadastre uma empresa ou ajuste o filtro de busca para visualizar o monitoramento."
        />
      ) : (
        <>
          <HierarchyBreadcrumb
            crumbs={[
              { label: 'Monitoramento', onClick: handleBackToCompanies },
              { label: activeCompany?.name ?? 'Empresa' },
            ]}
            backLabel="Voltar às Empresas"
            onBack={handleBackToCompanies}
            rightSlot={
              <div className="flex flex-wrap items-center gap-3">
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
                  <button
                    type="button"
                    onClick={() => setViewMode('grafana')}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition',
                      viewMode === 'grafana'
                        ? 'bg-[#141619] text-[#73bf69] shadow-sm'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    )}
                  >
                    <Activity className="h-3.5 w-3.5" />
                    Grafana / NOC
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('standard')}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition',
                      viewMode === 'standard'
                        ? 'bg-brand-600 text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    )}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    Padrão
                  </button>
                </div>
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {statusCounts.online} online · {statusCounts.all}{' '}
                  {statusCounts.all === 1 ? 'computador' : 'computadores'}
                </span>
              </div>
            }
          />

          {/* Busca + Filtro por Status */}
          <div className="iw-card flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="relative min-w-[240px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar computador por nome, hostname, IP ou usuário..."
                className="iw-input pl-9"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'Todos', count: statusCounts.all },
                  { id: 'Online', label: 'Online', count: statusCounts.online },
                  { id: 'Offline', label: 'Offline', count: statusCounts.offline },
                  { id: 'Alert', label: 'Alerta/Crítico', count: statusCounts.alert },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition',
                    statusFilter === tab.id
                      ? 'border-brand-600 bg-brand-600 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                  )}
                >
                  <span>{tab.label}</span>
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-0.5 font-mono text-[10px]',
                      statusFilter === tab.id
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    )}
                  >
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {filteredDevices.length === 0 ? (
            <EmptyState
              title="Nenhum equipamento encontrado"
              description={
                companyDevices.length === 0
                  ? 'Esta empresa ainda não possui agentes Windows conectados para monitoramento em tempo real.'
                  : 'Nenhum equipamento corresponde aos filtros aplicados.'
              }
              icon={<Activity className="h-6 w-6" />}
            />
          ) : viewMode === 'grafana' ? (
            <GrafanaNocPanel
              companyName={activeCompany?.name ?? 'Empresa'}
              devices={filteredDevices}
              onOpenDevice={(id) => navigate(`/devices/${id}`)}
            />
          ) : (
            <>
              <div className="iw-card p-5">
                <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">
                  Top 10 Equipamentos por Consumo de Recursos
                </h2>
                <EChart option={topResourcesOption} height={280} />
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="iw-card p-5">
                  <div className="mb-3 flex items-center gap-2">
                    <Flame className="h-4 w-4 text-orange-500" />
                    <h2 className="text-sm font-semibold">
                      Equipamentos com Temperatura Elevada (&ge; 75 °C)
                    </h2>
                  </div>
                  {hotDevices.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Nenhum equipamento acima do limiar térmico.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {hotDevices.map((d) => {
                        const label = getDeviceDisplayName(d);
                        return (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() => navigate(`/devices/${d.id}`)}
                            className="flex w-full items-center justify-between py-2.5 text-left text-sm hover:text-brand-600"
                          >
                            <span className="truncate font-medium">
                              {label}
                              {d.displayName && d.displayName !== d.hostname && (
                                <span className="ml-2 font-mono text-xs text-slate-400">
                                  ({d.hostname})
                                </span>
                              )}
                            </span>
                            <span className="font-mono font-bold text-orange-600">
                              {formatTemp(d.maxTemperatureC)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="iw-card p-5">
                  <div className="mb-3 flex items-center gap-2">
                    <HardDrive className="h-4 w-4 text-red-500" />
                    <h2 className="text-sm font-semibold">Armazenamento Crítico (&ge; 85%)</h2>
                  </div>
                  {criticalDisk.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Nenhum equipamento com disco próximo do limite.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {criticalDisk.map((d) => {
                        const label = getDeviceDisplayName(d);
                        return (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() => navigate(`/devices/${d.id}`)}
                            className="flex w-full items-center justify-between py-2.5 text-left text-sm hover:text-brand-600"
                          >
                            <span className="truncate font-medium">
                              {label}
                              {d.displayName && d.displayName !== d.hostname && (
                                <span className="ml-2 font-mono text-xs text-slate-400">
                                  ({d.hostname})
                                </span>
                              )}
                            </span>
                            <span className="font-mono font-bold text-red-600">
                              {formatPercent(getDisk(d))}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Cards de Monitoramento em Tempo Real por Computador */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {filteredDevices.map((dev) => {
                  const displayName = getDeviceDisplayName(dev);
                  const isRenamed = Boolean(dev.displayName && dev.displayName.trim() && dev.displayName !== dev.hostname);
                  const cpu = getCpu(dev);
                  const ram = getRam(dev);
                  const disk = getDisk(dev);
                  const health = getHealth(dev);
                  const ip = dev.primaryIpAddress || dev.ipAddress;

                  return (
                    <div
                      key={dev.id}
                      className="iw-card flex flex-col justify-between p-4 transition hover:border-brand-300 dark:hover:border-brand-700"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-start gap-2.5">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-brand-600 dark:bg-slate-800 dark:text-brand-400">
                              <Monitor className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                                {displayName}
                              </h3>
                              {isRenamed && (
                                <p className="truncate font-mono text-[11px] text-slate-400">
                                  {dev.hostname}
                                </p>
                              )}
                              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                                {[ip, dev.operatingSystem].filter(Boolean).join(' · ') || 'Windows'}
                              </p>
                            </div>
                          </div>
                          <DeviceStatusBadge status={dev.status} />
                        </div>

                        {/* Saúde + Última Coleta */}
                        <div className="mt-3 flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-800/60">
                          <span className="text-slate-500 dark:text-slate-400">Saúde Operacional</span>
                          <span
                            className={cn(
                              'font-mono font-bold tabular-nums',
                              healthScoreColor(health ?? 100)
                            )}
                          >
                            {health !== null ? `${health}/100` : '—'}
                          </span>
                        </div>

                        {/* Métricas CPU, RAM, Disco, Temp */}
                        <div className="mt-3 space-y-2.5">
                          <div>
                            <div className="mb-1 flex items-center justify-between text-xs">
                              <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                                <Cpu className="h-3.5 w-3.5" />
                                CPU
                              </span>
                              <span className="font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                                {formatPercent(cpu)}
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              <div
                                className={cn('h-full rounded-full transition-all', progressBarTone(cpu))}
                                style={{ width: `${Math.min(100, Math.max(0, cpu ?? 0))}%` }}
                              />
                            </div>
                          </div>

                          <div>
                            <div className="mb-1 flex items-center justify-between text-xs">
                              <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                                <MemoryStick className="h-3.5 w-3.5" />
                                RAM
                              </span>
                              <span className="font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                                {formatPercent(ram)}
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              <div
                                className={cn('h-full rounded-full transition-all', progressBarTone(ram))}
                                style={{ width: `${Math.min(100, Math.max(0, ram ?? 0))}%` }}
                              />
                            </div>
                          </div>

                          <div>
                            <div className="mb-1 flex items-center justify-between text-xs">
                              <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                                <HardDrive className="h-3.5 w-3.5" />
                                Disco
                              </span>
                              <span className="font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                                {formatPercent(disk)}
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              <div
                                className={cn('h-full rounded-full transition-all', progressBarTone(disk, 80, 90))}
                                style={{ width: `${Math.min(100, Math.max(0, disk ?? 0))}%` }}
                              />
                            </div>
                          </div>

                          <div className="flex items-center justify-between pt-0.5 text-xs">
                            <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                              <Thermometer className="h-3.5 w-3.5" />
                              Temperatura Máx.
                            </span>
                            <span
                              className={cn(
                                'font-mono font-semibold tabular-nums',
                                (dev.maxTemperatureC ?? 0) >= 75
                                  ? 'text-orange-600 dark:text-orange-400'
                                  : 'text-slate-800 dark:text-slate-200'
                              )}
                            >
                              {formatTemp(dev.maxTemperatureC)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
                        <p className="mb-2.5 text-[11px] text-slate-400">
                          Última coleta: {formatRelativeTime(dev.lastSeenAtUtc ?? dev.lastSeenUtc)}
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => navigate(`/devices/${dev.id}`)}
                            className="iw-btn-primary flex-1 justify-center py-1.5 text-xs"
                          >
                            <BarChart3 className="h-3.5 w-3.5" />
                            Detalhes &amp; Gráficos
                          </button>
                          {canConnectRemote && (
                            <button
                              type="button"
                              onClick={() => window.open(`/devices/${dev.id}/remote`, '_blank', 'noopener,noreferrer')}
                              className="iw-btn-secondary justify-center py-1.5 text-xs"
                              title="Abrir acesso remoto"
                            >
                              <MonitorPlay className="h-3.5 w-3.5" />
                              Conectar
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
