import { useCallback, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  type SortingState,
  useReactTable,
} from '@tanstack/react-table';
import {
  ArrowUpDown,
  Bell,
  ChevronLeft,
  ChevronRight,
  Cpu,
  GitCompareArrows,
  HardDrive,
  LayoutGrid,
  List,
  MemoryStick,
  Monitor,
  Pencil,
  Search,
  Thermometer,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import {
  cn,
  formatPercent,
  formatRelativeTime,
  formatTemp,
  healthScoreColor,
} from '@/lib/format';
import { DeviceStatusBadge } from '@/components/ui/StatusBadge';
import { Modal } from '@/components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type {
  DeviceStatus,
  DeviceSummary,
  PagedResult,
  RemoteDeviceAvailability,
} from '@/types/api';

const columnHelper = createColumnHelper<DeviceSummary>();

export function DevicesPage() {
  const { selectedCompanyId, hasPermission } = useAuth();
  const canRemoteConnect = hasPermission('remote.connect');
  const canManageCompanies = hasPermission('companies.manage');
  const canManageDevices = hasPermission('devices.manage');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [statusFilter, setStatusFilter] = useState<string>(searchParams.get('status') || '');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [renameTarget, setRenameTarget] = useState<DeviceSummary | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);

  const openRenameModal = useCallback((device: DeviceSummary) => {
    setRenameTarget(device);
    setRenameValue(device.displayName ?? '');
    setRenameError(null);
  }, []);

  const closeRenameModal = useCallback(() => {
    setRenameTarget(null);
    setRenameError(null);
  }, []);

  const renameMutation = useMutation({
    mutationFn: ({ deviceId, displayName }: { deviceId: string; displayName: string }) =>
      api.patch(`/api/v1/devices/${deviceId}`, {
        displayName: displayName.trim(),
      }),
    onSuccess: () => {
      closeRenameModal();
      void queryClient.invalidateQueries({ queryKey: ['devices'] });
      void queryClient.invalidateQueries({ queryKey: ['device-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => {
      setRenameError(err instanceof ApiError ? err.message : 'Erro ao atualizar nome de identificação.');
    },
  });

  const devicesQuery = useQuery({
    queryKey: ['devices', selectedCompanyId, statusFilter, search],
    queryFn: async () => {
      const res = await api.get<PagedResult<DeviceSummary> | DeviceSummary[]>('/api/v1/devices', {
        companyId: selectedCompanyId || undefined,
        status: statusFilter || undefined,
        search: search.trim() || undefined,
        pageSize: 200,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    refetchInterval: 20_000,
  });

  const remoteOnlineQuery = useQuery({
    queryKey: ['remote-online-devices'],
    queryFn: async (): Promise<RemoteDeviceAvailability[]> => {
      try {
        const res = await api.get<
          RemoteDeviceAvailability[] | { items?: RemoteDeviceAvailability[] } | string[]
        >('/api/v1/remote/online-devices');
        if (Array.isArray(res)) {
          return res.map((item) =>
            typeof item === 'string'
              ? { deviceId: item, isRemoteOnline: true, activeSessionsCount: 0 }
              : item
          );
        }
        return res?.items ?? [];
      } catch {
        return [];
      }
    },
    refetchInterval: 15_000,
    enabled: canRemoteConnect,
  });

  const remoteOnlineMap = useMemo(() => {
    const map = new Map<string, RemoteDeviceAvailability>();
    for (const item of remoteOnlineQuery.data ?? []) {
      if (item.deviceId && item.isRemoteOnline !== false) {
        map.set(item.deviceId.toLowerCase(), item);
      }
    }
    return map;
  }, [remoteOnlineQuery.data]);

  const devices = devicesQuery.data ?? [];

  const columns = useMemo(
    () => [
      columnHelper.accessor((row) => row.displayName || row.hostname, {
        id: 'hostname',
        header: 'Equipamento',
        cell: (info) => {
          const d = info.row.original;
          const ip = d.primaryIpAddress || d.ipAddress;
          const hasCustomName = Boolean(d.displayName?.trim());
          return (
            <div className="flex items-start gap-1.5">
              <button
                type="button"
                onClick={() => navigate(`/devices/${d.id}`)}
                className="min-w-0 text-left group"
              >
                <p
                  className={cn(
                    'text-sm font-semibold text-brand-700 group-hover:underline dark:text-brand-400',
                    !hasCustomName && 'font-mono'
                  )}
                >
                  {d.displayName?.trim() || d.hostname}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {hasCustomName && (
                    <>
                      <span className="font-mono text-slate-600 dark:text-slate-300">{d.hostname}</span>
                      {' · '}
                    </>
                  )}
                  {d.operatingSystem || 'Windows'}
                  {ip ? ` · ${ip}` : ''}
                </p>
              </button>
              {canManageDevices && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openRenameModal(d);
                  }}
                  title="Editar nome de identificação"
                  aria-label={`Editar nome de identificação de ${d.displayName?.trim() || d.hostname}`}
                  className="mt-0.5 shrink-0 rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500/30 dark:hover:bg-slate-800 dark:hover:text-brand-400"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          );
        },
      }),
      columnHelper.accessor('status', {
        header: 'Status',
        cell: (info) => <DeviceStatusBadge status={info.getValue()} />,
      }),
      columnHelper.accessor((row) => row.lastHealthScore ?? row.healthScore ?? null, {
        id: 'lastHealthScore',
        header: 'Saúde',
        cell: (info) => {
          const score = info.getValue();
          return (
            <span className={cn('font-mono text-sm font-bold tabular-nums', healthScoreColor(score ?? 100))}>
              {score != null ? `${score}/100` : '—'}
            </span>
          );
        },
      }),
      columnHelper.accessor((row) => row.lastCpuUsagePercent ?? row.cpuUsagePercent ?? null, {
        id: 'lastCpuUsagePercent',
        header: 'CPU',
        cell: (info) => <span className="font-mono text-xs tabular-nums">{formatPercent(info.getValue())}</span>,
      }),
      columnHelper.accessor((row) => row.lastMemoryUsagePercent ?? row.memoryUsagePercent ?? null, {
        id: 'lastMemoryUsagePercent',
        header: 'Memória',
        cell: (info) => <span className="font-mono text-xs tabular-nums">{formatPercent(info.getValue())}</span>,
      }),
      columnHelper.accessor('maxTemperatureC', {
        header: 'Temp.',
        cell: (info) => {
          const val = info.getValue();
          return (
            <span
              className={cn(
                'font-mono text-xs tabular-nums',
                val !== null && val !== undefined && val >= 85
                  ? 'font-semibold text-red-600 dark:text-red-400'
                  : val !== null && val !== undefined && val >= 75
                    ? 'font-semibold text-orange-600 dark:text-orange-400'
                    : ''
              )}
            >
              {formatTemp(val)}
            </span>
          );
        },
      }),
      columnHelper.accessor((row) => row.lastHighestDiskUsagePercent ?? row.diskUsagePercent ?? null, {
        id: 'lastHighestDiskUsagePercent',
        header: 'Disco',
        cell: (info) => <span className="font-mono text-xs tabular-nums">{formatPercent(info.getValue())}</span>,
      }),
      columnHelper.accessor((row) => row.openAlertsCount ?? 0, {
        id: 'openAlertsCount',
        header: 'Alertas',
        cell: (info) => {
          const count = info.getValue();
          return (
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-xs font-medium tabular-nums',
                count > 0
                  ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                  : 'text-slate-400'
              )}
            >
              <Bell className="h-3 w-3" />
              {count}
            </span>
          );
        },
      }),
      columnHelper.accessor((row) => row.pendingChangesCount ?? 0, {
        id: 'pendingChangesCount',
        header: 'Alterações',
        cell: (info) => {
          const count = info.getValue();
          return (
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-xs font-medium tabular-nums',
                count > 0
                  ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                  : 'text-slate-400'
              )}
            >
              <GitCompareArrows className="h-3 w-3" />
              {count}
            </span>
          );
        },
      }),
      columnHelper.accessor((row) => row.lastSeenAtUtc ?? row.lastSeenUtc ?? null, {
        id: 'lastSeenAtUtc',
        header: 'Última Comunicação',
        cell: (info) => (
          <span className="text-xs text-slate-600 dark:text-slate-400">
            {formatRelativeTime(info.getValue())}
          </span>
        ),
      }),
      columnHelper.accessor((row) => row.primaryIpAddress ?? row.ipAddress ?? null, {
        id: 'primaryIpAddress',
        header: 'IP',
        cell: (info) => (
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
            {info.getValue() || '—'}
          </span>
        ),
      }),
      ...(canRemoteConnect
        ? [
            columnHelper.display({
              id: 'remoteConnect',
              header: 'Acesso Remoto',
              enableSorting: false,
              cell: (info) => {
                const d = info.row.original;
                const isRemoteReady = remoteOnlineMap.has(d.id.toLowerCase());
                return (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      window.open(`/devices/${d.id}/remote`, '_blank', 'noopener,noreferrer');
                    }}
                    title={
                      isRemoteReady
                        ? 'Canal remoto pronto — clique para conectar imediatamente'
                        : 'Tentar conexão remota (agente pode estar offline no canal remoto)'
                    }
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition focus:outline-none focus:ring-2',
                      isRemoteReady
                        ? 'bg-emerald-600 text-white shadow-sm hover:bg-emerald-700 focus:ring-emerald-500/30'
                        : 'border border-slate-200 bg-white text-slate-700 hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-brand-600 dark:hover:bg-brand-950/40 dark:hover:text-brand-300'
                    )}
                  >
                    {isRemoteReady && (
                      <span className="relative flex h-2 w-2">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-200 opacity-75" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-white" />
                      </span>
                    )}
                    <Monitor className="h-3.5 w-3.5" />
                    <span>Conectar</span>
                  </button>
                );
              },
            }),
          ]
        : []),
    ],
    [navigate, remoteOnlineMap, canRemoteConnect, canManageDevices, openRenameModal]
  );

  const table = useReactTable({
    data: devices,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 15 } },
  });

  const handleStatusChange = (value: string) => {
    setStatusFilter(value);
    const next = new URLSearchParams(searchParams);
    if (value) next.set('status', value);
    else next.delete('status');
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Equipamentos Monitorados
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Estações de trabalho e servidores Windows com telemetria, inventário e saúde em tempo real.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition',
                viewMode === 'table'
                  ? 'bg-brand-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
              )}
            >
              <List className="h-3.5 w-3.5" />
              Tabela
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition',
                viewMode === 'cards'
                  ? 'bg-brand-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
              )}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Cards
            </button>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="iw-card flex flex-wrap items-center gap-3 p-4">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar por nome, hostname, IP, sistema operacional ou unidade..."
            className="iw-input pl-9"
          />
        </div>

        <select
          aria-label="Filtrar por status"
          value={statusFilter}
          onChange={(e) => handleStatusChange(e.target.value)}
          className="iw-input w-auto min-w-[180px]"
        >
          <option value="">Todos os status</option>
          {(['Online', 'Warning', 'Critical', 'Offline', 'PendingApproval'] as DeviceStatus[]).map(
            (st) => (
              <option key={st} value={st}>
                {st === 'Online'
                  ? 'Online'
                  : st === 'Warning'
                    ? 'Alerta'
                    : st === 'Critical'
                      ? 'Crítico'
                      : st === 'Offline'
                        ? 'Offline'
                        : 'Aguardando Aprovação'}
              </option>
            )
          )}
        </select>

        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
          {devices.length} {devices.length === 1 ? 'equipamento' : 'equipamentos'}
        </span>
      </div>

      {/* Content */}
      {devicesQuery.isLoading ? (
        <LoadingState message="Carregando equipamentos..." />
      ) : devicesQuery.isError ? (
        <ErrorState error={devicesQuery.error} onRetry={() => void devicesQuery.refetch()} />
      ) : devices.length === 0 ? (
        <EmptyState
          title="Nenhum equipamento encontrado"
          description="Nenhum agente Windows corresponde aos filtros aplicados ou ainda não há equipamentos pareados nesta empresa."
          icon={<Monitor className="h-6 w-6" />}
          action={
            canManageCompanies ? (
              <button
                type="button"
                onClick={() => navigate('/companies')}
                className="iw-btn-primary"
              >
                Gerar Token de Cadastramento
              </button>
            ) : undefined
          }
        />
      ) : viewMode === 'table' ? (
        <div className="iw-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400">
                {table.getHeaderGroups().map((hg) => (
                  <tr key={hg.id}>
                    {hg.headers.map((header) => (
                      <th key={header.id} className="px-4 py-3 font-semibold">
                        {header.column.getCanSort() ? (
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                          >
                            {flexRender(header.column.columnDef.header, header.getContext())}
                            <ArrowUpDown className="h-3 w-3 opacity-60" />
                          </button>
                        ) : (
                          <span>{flexRender(header.column.columnDef.header, header.getContext())}</span>
                        )}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {table.getRowModel().rows.map((row) => (
                  <tr
                    key={row.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="px-4 py-3">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
            <span>
              Página {table.getState().pagination.pageIndex + 1} de {table.getPageCount()}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => table.previousPage()}
                disabled={!table.getCanPreviousPage()}
                className="iw-btn-secondary px-2.5 py-1 text-xs"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Anterior
              </button>
              <button
                type="button"
                onClick={() => table.nextPage()}
                disabled={!table.getCanNextPage()}
                className="iw-btn-secondary px-2.5 py-1 text-xs"
              >
                Próxima
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {devices.map((d) => {
            const isRemoteReady = remoteOnlineMap.has(d.id.toLowerCase());
            return (
              <div
                key={d.id}
                role="button"
                tabIndex={0}
                onClick={() => navigate(`/devices/${d.id}`)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    navigate(`/devices/${d.id}`);
                  }
                }}
                className="iw-card cursor-pointer p-5 text-left transition hover:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30 dark:hover:border-brand-600"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p
                        className={cn(
                          'truncate text-sm font-bold text-slate-900 dark:text-white',
                          !d.displayName?.trim() && 'font-mono'
                        )}
                      >
                        {d.displayName?.trim() || d.hostname}
                      </p>
                      {canManageDevices && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openRenameModal(d);
                          }}
                          title="Editar nome de identificação"
                          aria-label={`Editar nome de identificação de ${d.displayName?.trim() || d.hostname}`}
                          className="shrink-0 rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500/30 dark:hover:bg-slate-800 dark:hover:text-brand-400"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {d.displayName?.trim() && (
                        <>
                          <span className="font-mono text-slate-600 dark:text-slate-300">{d.hostname}</span>
                          {' · '}
                        </>
                      )}
                      {d.operatingSystem || 'Windows'}{' '}
                      {d.primaryIpAddress || d.ipAddress ? `· ${d.primaryIpAddress || d.ipAddress}` : ''}
                    </p>
                  </div>
                  <DeviceStatusBadge status={d.status} />
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
                  <div className="flex items-center gap-2 rounded-lg bg-slate-50 px-2.5 py-2 dark:bg-slate-800/60">
                    <Cpu className="h-3.5 w-3.5 text-slate-400" />
                    <span>CPU:</span>
                    <strong className="ml-auto font-mono tabular-nums">
                      {formatPercent(d.lastCpuUsagePercent ?? d.cpuUsagePercent)}
                    </strong>
                  </div>
                  <div className="flex items-center gap-2 rounded-lg bg-slate-50 px-2.5 py-2 dark:bg-slate-800/60">
                    <MemoryStick className="h-3.5 w-3.5 text-slate-400" />
                    <span>RAM:</span>
                    <strong className="ml-auto font-mono tabular-nums">
                      {formatPercent(d.lastMemoryUsagePercent ?? d.memoryUsagePercent)}
                    </strong>
                  </div>
                  <div className="flex items-center gap-2 rounded-lg bg-slate-50 px-2.5 py-2 dark:bg-slate-800/60">
                    <Thermometer className="h-3.5 w-3.5 text-slate-400" />
                    <span>Temp:</span>
                    <strong className="ml-auto font-mono tabular-nums">{formatTemp(d.maxTemperatureC)}</strong>
                  </div>
                  <div className="flex items-center gap-2 rounded-lg bg-slate-50 px-2.5 py-2 dark:bg-slate-800/60">
                    <HardDrive className="h-3.5 w-3.5 text-slate-400" />
                    <span>Disco:</span>
                    <strong className="ml-auto font-mono tabular-nums">
                      {formatPercent(d.lastHighestDiskUsagePercent ?? d.diskUsagePercent)}
                    </strong>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
                  <div className="flex flex-col">
                    <span
                      className={cn(
                        'font-mono font-bold tabular-nums',
                        healthScoreColor(d.lastHealthScore ?? d.healthScore ?? 100)
                      )}
                    >
                      Saúde {(d.lastHealthScore ?? d.healthScore) != null ? `${d.lastHealthScore ?? d.healthScore}/100` : '—'}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {formatRelativeTime(d.lastSeenAtUtc ?? d.lastSeenUtc)}
                    </span>
                  </div>
                  {canRemoteConnect && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        window.open(`/devices/${d.id}/remote`, '_blank', 'noopener,noreferrer');
                      }}
                      title={
                        isRemoteReady
                          ? 'Canal remoto pronto — clique para conectar imediatamente'
                          : 'Abrir console de acesso remoto'
                      }
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition focus:outline-none focus:ring-2',
                        isRemoteReady
                          ? 'bg-emerald-600 text-white shadow-sm hover:bg-emerald-700 focus:ring-emerald-500/30'
                          : 'border border-slate-200 bg-white text-slate-700 hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-brand-600 dark:hover:bg-brand-950/40 dark:hover:text-brand-300'
                      )}
                    >
                      {isRemoteReady && (
                        <span className="relative flex h-2 w-2">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-200 opacity-75" />
                          <span className="relative inline-flex h-2 w-2 rounded-full bg-white" />
                        </span>
                      )}
                      <Monitor className="h-3.5 w-3.5" />
                      <span>Conectar</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Renomear Equipamento */}
      <Modal
        open={Boolean(renameTarget)}
        onClose={closeRenameModal}
        title="Renomear Equipamento"
        subtitle="Defina um nome amigável para facilitar a identificação deste computador no sistema."
        size="md"
      >
        {renameTarget && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              renameMutation.mutate({
                deviceId: renameTarget.id,
                displayName: renameValue,
              });
            }}
            className="space-y-4"
          >
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-800/60">
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Hostname Técnico (Windows)
              </p>
              <p className="mt-0.5 font-mono text-sm font-semibold text-slate-800 dark:text-slate-200">
                {renameTarget.hostname}
              </p>
            </div>

            <div>
              <label htmlFor="rename-device-display-name" className="iw-label">
                Nome de Identificação no Sistema
              </label>
              <input
                id="rename-device-display-name"
                type="text"
                autoFocus
                maxLength={120}
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                placeholder="Ex.: Recepção - Caixa 01"
                className="iw-input"
              />
              <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                Deixe em branco para exibir o hostname técnico padrão do Windows.
              </p>
            </div>

            {renameError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                {renameError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={closeRenameModal}
                disabled={renameMutation.isPending}
                className="iw-btn-secondary"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={renameMutation.isPending}
                className="iw-btn-primary"
              >
                {renameMutation.isPending ? 'Salvando...' : 'Salvar'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
