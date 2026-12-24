import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  ExternalLink,
  Monitor,
  MonitorPlay,
  Search,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { formatBytes, formatPercent, formatRelativeTime } from '@/lib/format';
import { DeviceStatusBadge } from '@/components/ui/StatusBadge';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import {
  CompanySelectorGrid,
  HierarchyBreadcrumb,
  type CompanyCardItem,
} from '@/components/hierarchy/CompanySelectorGrid';
import { ProcessListPanel } from '@/components/processes/ProcessListPanel';
import type {
  Company,
  DeviceSummary,
  PagedResult,
  ProcessDeviceSummary,
} from '@/types/api';

function getDeviceDisplayName(d: DeviceSummary): string {
  return (d.displayName && d.displayName.trim()) || d.hostname;
}

export function ProcessesPage() {
  const navigate = useNavigate();
  const { selectedCompanyId, hasPermission } = useAuth();
  const canRemoteConnect = hasPermission('remote.connect');

  // Navegação hierárquica: Nível 1 (Empresas) → Nível 2 (Computadores) → Nível 3 (Processos do Computador)
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(null);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [deviceSearch, setDeviceSearch] = useState('');

  useEffect(() => {
    setActiveCompanyId(null);
    setSelectedDeviceId(null);
    setDeviceSearch('');
  }, [selectedCompanyId]);

  const companiesQuery = useQuery({
    queryKey: ['companies', 'processes-hierarchy'],
    queryFn: async () => {
      const res = await api.get<PagedResult<Company> | Company[]>('/api/v1/companies');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    staleTime: 60_000,
  });

  const devicesQuery = useQuery({
    queryKey: ['devices', 'processes-lookup', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<PagedResult<DeviceSummary> | DeviceSummary[]>('/api/v1/devices', {
        companyId: selectedCompanyId || undefined,
        pageSize: 500,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    staleTime: 30_000,
  });

  const summaryQuery = useQuery({
    queryKey: ['processes', 'summary', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<ProcessDeviceSummary[] | { items?: ProcessDeviceSummary[] }>(
        '/api/v1/processes/summary',
        { companyId: selectedCompanyId || undefined }
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    refetchInterval: 20_000,
  });

  const companies = useMemo(() => {
    const all = companiesQuery.data ?? [];
    return selectedCompanyId ? all.filter((c) => c.id === selectedCompanyId) : all;
  }, [companiesQuery.data, selectedCompanyId]);

  const allDevices = devicesQuery.data ?? [];
  const summaries = summaryQuery.data ?? [];

  const summaryByDeviceId = useMemo(
    () => new Map(summaries.map((s) => [s.deviceId, s])),
    [summaries]
  );

  // Nível 1: Cards de Empresas
  const companyCards = useMemo<CompanyCardItem[]>(() => {
    const devicesByCompany = new Map<string, DeviceSummary[]>();
    for (const d of allDevices) {
      const list = devicesByCompany.get(d.companyId) ?? [];
      list.push(d);
      devicesByCompany.set(d.companyId, list);
    }

    const processesByCompany = new Map<string, number>();
    for (const s of summaries) {
      processesByCompany.set(
        s.companyId,
        (processesByCompany.get(s.companyId) ?? 0) + (s.totalProcessCount || 0)
      );
    }

    return companies.map((company) => {
      const compDevices = devicesByCompany.get(company.id) ?? [];
      const onlineCount = compDevices.filter((d) => d.status === 'Online').length;
      const totalProcesses = processesByCompany.get(company.id) ?? 0;

      return {
        id: company.id,
        name: company.name,
        legalName: company.legalName,
        taxId: company.taxId,
        metrics: [
          { label: 'Computadores', value: compDevices.length, tone: 'default' },
          { label: 'Online', value: onlineCount, tone: onlineCount > 0 ? 'success' : 'muted' },
          { label: 'Processos', value: totalProcesses, tone: totalProcesses > 0 ? 'default' : 'muted' },
        ],
        footerHint:
          compDevices.length === 0
            ? 'Sem computadores cadastrados'
            : `${onlineCount} de ${compDevices.length} online`,
      };
    });
  }, [companies, allDevices, summaries]);

  const activeCompany = useMemo(
    () => companies.find((c) => c.id === activeCompanyId) ?? null,
    [companies, activeCompanyId]
  );

  // Nível 2: Computadores da Empresa selecionada
  const companyDevices = useMemo(() => {
    if (!activeCompanyId) return [];
    const q = deviceSearch.trim().toLowerCase();
    return allDevices
      .filter((d) => d.companyId === activeCompanyId)
      .filter((d) => {
        if (!q) return true;
        return (
          getDeviceDisplayName(d).toLowerCase().includes(q) ||
          d.hostname.toLowerCase().includes(q) ||
          (d.ipAddress ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aOnline = a.status === 'Online' ? 0 : 1;
        const bOnline = b.status === 'Online' ? 0 : 1;
        if (aOnline !== bOnline) return aOnline - bOnline;
        return getDeviceDisplayName(a).localeCompare(getDeviceDisplayName(b), 'pt-BR');
      });
  }, [allDevices, activeCompanyId, deviceSearch]);

  const selectedDevice = useMemo(
    () => allDevices.find((d) => d.id === selectedDeviceId) ?? null,
    [allDevices, selectedDeviceId]
  );

  const isLoadingRoot = companiesQuery.isLoading || devicesQuery.isLoading;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Processos em Execução
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Gerenciador de tarefas corporativo em tempo real por empresa e computador monitorado.
        </p>
      </div>

      {/* NÍVEL 1: EMPRESAS */}
      {!activeCompanyId && (
        isLoadingRoot ? (
          <LoadingState message="Carregando empresas e resumo de processos..." />
        ) : companiesQuery.isError ? (
          <ErrorState error={companiesQuery.error} onRetry={() => void companiesQuery.refetch()} />
        ) : (
          <CompanySelectorGrid
            companies={companyCards}
            onSelectCompany={(companyId) => {
              setActiveCompanyId(companyId);
              setSelectedDeviceId(null);
              setDeviceSearch('');
            }}
            actionLabel="Ver computadores"
          />
        )
      )}

      {/* NÍVEL 2: COMPUTADORES DA EMPRESA */}
      {activeCompanyId && !selectedDeviceId && (
        <div className="space-y-4">
          <HierarchyBreadcrumb
            backLabel="Empresas"
            onBack={() => {
              setActiveCompanyId(null);
              setDeviceSearch('');
            }}
            crumbs={[
              {
                label: 'Processos',
                onClick: () => {
                  setActiveCompanyId(null);
                  setDeviceSearch('');
                },
              },
              { label: activeCompany?.name ?? 'Empresa' },
            ]}
          />

          <div className="iw-card flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="relative min-w-[240px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={deviceSearch}
                onChange={(e) => setDeviceSearch(e.target.value)}
                placeholder="Buscar computador por nome, hostname ou IP..."
                className="iw-input pl-9"
              />
            </div>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {companyDevices.length} {companyDevices.length === 1 ? 'computador' : 'computadores'}
            </span>
          </div>

          {companyDevices.length === 0 ? (
            <EmptyState
              title="Nenhum computador encontrado"
              description="Não há computadores cadastrados para esta empresa ou correspondentes ao filtro."
              icon={<Monitor className="h-6 w-6" />}
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {companyDevices.map((device) => {
                const procSummary = summaryByDeviceId.get(device.id);
                const displayName = getDeviceDisplayName(device);
                const cpuValue = procSummary?.totalCpuPercent ?? device.lastCpuUsagePercent;
                const memBytes = procSummary?.totalMemoryBytes;

                return (
                  <button
                    key={device.id}
                    type="button"
                    onClick={() => setSelectedDeviceId(device.id)}
                    className="iw-card group flex flex-col justify-between p-5 text-left transition hover:border-brand-400 hover:shadow-md dark:hover:border-brand-600"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            <Monitor className="h-5 w-5" />
                          </div>
                          <div className="min-w-0">
                            <h2 className="truncate text-sm font-bold text-slate-900 group-hover:text-brand-600 dark:text-white dark:group-hover:text-brand-400">
                              {displayName}
                            </h2>
                            {displayName !== device.hostname && (
                              <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                {device.hostname}
                              </p>
                            )}
                          </div>
                        </div>
                        <DeviceStatusBadge status={device.status} />
                      </div>

                      <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                        <div className="min-w-0">
                          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">Processos</p>
                          <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                            {procSummary ? procSummary.totalProcessCount : '—'}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">CPU</p>
                          <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                            {cpuValue != null ? formatPercent(cpuValue) : '—'}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">Memória</p>
                          <p className="mt-0.5 truncate font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                            {memBytes != null
                              ? formatBytes(memBytes)
                              : device.lastMemoryUsagePercent != null
                                ? formatPercent(device.lastMemoryUsagePercent)
                                : '—'}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs font-semibold text-brand-600 dark:border-slate-800 dark:text-brand-400">
                      <span className="truncate font-normal text-slate-500 dark:text-slate-400">
                        {procSummary?.collectedAtUtc
                          ? `Coletado ${formatRelativeTime(procSummary.collectedAtUtc)}`
                          : 'Aguardando coleta'}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 transition group-hover:translate-x-0.5">
                        Ver Processos
                        <ArrowRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* NÍVEL 3: PROCESSOS DO COMPUTADOR */}
      {activeCompanyId && selectedDeviceId && (
        <div className="space-y-4">
          <HierarchyBreadcrumb
            backLabel="Computadores"
            onBack={() => setSelectedDeviceId(null)}
            crumbs={[
              {
                label: 'Processos',
                onClick: () => {
                  setActiveCompanyId(null);
                  setSelectedDeviceId(null);
                },
              },
              {
                label: activeCompany?.name ?? 'Empresa',
                onClick: () => setSelectedDeviceId(null),
              },
              {
                label: selectedDevice ? getDeviceDisplayName(selectedDevice) : 'Computador',
              },
            ]}
            rightSlot={
              <>
                <button
                  type="button"
                  onClick={() => navigate(`/devices/${selectedDeviceId}`)}
                  className="iw-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Abrir Equipamento
                </button>
                {canRemoteConnect && (
                  <button
                    type="button"
                    onClick={() => window.open(`/devices/${selectedDeviceId}/remote`, '_blank', 'noopener,noreferrer')}
                    className="iw-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
                  >
                    <MonitorPlay className="h-3.5 w-3.5" />
                    Conectar Remoto
                  </button>
                )}
              </>
            }
          />

          <ProcessListPanel deviceId={selectedDeviceId} />
        </div>
      )}
    </div>
  );
}
