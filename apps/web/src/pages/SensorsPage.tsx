import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type * as echarts from 'echarts';
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  Monitor,
  Search,
  Star,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import {
  cn,
  formatDateTime,
  formatRelativeTime,
  SENSOR_AVAILABILITY_LABEL,
  SENSOR_CATEGORY_LABEL,
} from '@/lib/format';
import { DeviceStatusBadge, SensorAvailabilityBadge } from '@/components/ui/StatusBadge';
import { EChart } from '@/components/ui/EChart';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type {
  DeviceStatus,
  DeviceSummary,
  PagedResult,
  SensorAvailabilityState,
  SensorCategory,
  SensorNode,
  SensorReadingDto,
  SensorTreeCategoryGroup,
  TimeRangePreset,
} from '@/types/api';

const FAVORITES_KEY = 'infrawatch_favorite_sensors';

function loadFavorites(): string[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

interface GroupedDeviceNode {
  deviceId: string;
  deviceName: string;
  status: DeviceStatus;
  categories: Array<{
    category: string;
    sensors: SensorNode[];
  }>;
}

export function SensorsPage() {
  const { selectedCompanyId } = useAuth();
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [availabilityFilter, setAvailabilityFilter] = useState<string>('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [favorites, setFavorites] = useState<string[]>(loadFavorites);
  const [expandedDevices, setExpandedDevices] = useState<Record<string, boolean>>({});
  const [selectedSensor, setSelectedSensor] = useState<SensorNode | null>(null);
  const [period, setPeriod] = useState<TimeRangePreset>('24h');

  const devicesQuery = useQuery({
    queryKey: ['devices', 'sensors-lookup', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<PagedResult<DeviceSummary> | DeviceSummary[]>('/api/v1/devices', {
        companyId: selectedCompanyId || undefined,
        pageSize: 200,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    staleTime: 60_000,
  });

  const treeQuery = useQuery({
    queryKey: ['sensors-tree', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<SensorTreeCategoryGroup[] | { items?: SensorTreeCategoryGroup[] }>(
        '/api/v1/sensors/tree'
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    refetchInterval: 20_000,
  });

  const readingsQuery = useQuery({
    queryKey: ['sensor-series', selectedSensor?.id, period],
    queryFn: async () => {
      const res = await api.get<SensorReadingDto[] | { points?: SensorReadingDto[] }>(
        `/api/v1/sensors/${selectedSensor!.id}/readings`,
        { period }
      );
      return Array.isArray(res) ? res : res?.points ?? [];
    },
    enabled: Boolean(selectedSensor?.id),
  });

  const toggleFavorite = (sensorId: string) => {
    setFavorites((prev) => {
      const next = prev.includes(sensorId) ? prev.filter((id) => id !== sensorId) : [...prev, sensorId];
      try {
        localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
      } catch {
        // ignora erro
      }
      return next;
    });
  };

  const groupedTree = useMemo<GroupedDeviceNode[]>(() => {
    const rawGroups = Array.isArray(treeQuery.data) ? treeQuery.data : [];
    const deviceMap = new Map((devicesQuery.data ?? []).map((d) => [d.id, d]));
    const allowedDeviceIds = selectedCompanyId ? new Set(deviceMap.keys()) : null;
    const term = search.trim().toLowerCase();

    const byDevice = new Map<string, Map<string, SensorNode[]>>();

    for (const group of rawGroups) {
      const cat = group?.category || 'Custom';
      const sensorsList = Array.isArray(group?.sensors) ? group.sensors : [];

      for (const rawSensor of sensorsList) {
        if (!rawSensor?.id) continue;
        if (allowedDeviceIds && !allowedDeviceIds.has(rawSensor.deviceId)) continue;

        const availability = rawSensor.lastAvailabilityState ?? rawSensor.availability ?? 'Unavailable';
        const sensorCategory = String(rawSensor.category || cat);

        if (categoryFilter && sensorCategory !== categoryFilter) continue;
        if (availabilityFilter && availability !== availabilityFilter) continue;
        if (onlyFavorites && !favorites.includes(rawSensor.id) && !rawSensor.isFavorite) continue;

        const dev = deviceMap.get(rawSensor.deviceId);
        const deviceName = dev?.hostname || rawSensor.deviceName || rawSensor.deviceId.slice(0, 8);

        if (term) {
          const hay = `${deviceName} ${sensorCategory} ${rawSensor.hardwarePath || ''} ${rawSensor.name} ${rawSensor.sensorKey}`.toLowerCase();
          if (!hay.includes(term)) continue;
        }

        const normalizedSensor: SensorNode = {
          ...rawSensor,
          category: sensorCategory,
          deviceName,
          availability,
        };

        if (!byDevice.has(rawSensor.deviceId)) {
          byDevice.set(rawSensor.deviceId, new Map());
        }
        const catMap = byDevice.get(rawSensor.deviceId)!;
        if (!catMap.has(sensorCategory)) {
          catMap.set(sensorCategory, []);
        }
        catMap.get(sensorCategory)!.push(normalizedSensor);
      }
    }

    const nodes: GroupedDeviceNode[] = [];
    byDevice.forEach((catMap, deviceId) => {
      const dev = deviceMap.get(deviceId);
      const categories: Array<{ category: string; sensors: SensorNode[] }> = [];
      catMap.forEach((sensors, category) => {
        categories.push({ category, sensors });
      });
      nodes.push({
        deviceId,
        deviceName: dev?.hostname || `Equipamento ${deviceId.slice(0, 8)}`,
        status: dev?.status ?? 'Online',
        categories,
      });
    });

    return nodes.sort((a, b) => a.deviceName.localeCompare(b.deviceName));
  }, [treeQuery.data, devicesQuery.data, selectedCompanyId, search, categoryFilter, availabilityFilter, onlyFavorites, favorites]);

  const chartOption = useMemo<echarts.EChartsOption>(() => {
    const points = readingsQuery.data ?? [];
    const unit = selectedSensor?.unit || '';
    const markLines: Array<{ yAxis: number; name: string; lineStyle: { color: string } }> = [];
    if (selectedSensor?.warningThreshold !== null && selectedSensor?.warningThreshold !== undefined) {
      markLines.push({ yAxis: selectedSensor.warningThreshold, name: 'Alerta', lineStyle: { color: '#f97316' } });
    }
    if (selectedSensor?.criticalThreshold !== null && selectedSensor?.criticalThreshold !== undefined) {
      markLines.push({ yAxis: selectedSensor.criticalThreshold, name: 'Crítico', lineStyle: { color: '#ef4444' } });
    }

    return {
      tooltip: { trigger: 'axis' },
      dataZoom: [{ type: 'inside' }, { type: 'slider', height: 20, bottom: 4 }],
      grid: { left: 16, right: 24, top: 28, bottom: 44, containLabel: true },
      xAxis: {
        type: 'category',
        data: points.map((p) => formatDateTime(p.collectedAtUtc)),
      },
      yAxis: {
        type: 'value',
        axisLabel: { formatter: `{value} ${unit}` },
      },
      series: [
        {
          name: selectedSensor?.name || 'Leitura',
          type: 'line',
          smooth: true,
          showSymbol: false,
          connectNulls: false,
          lineStyle: { width: 2.5, color: '#2563eb' },
          areaStyle: { opacity: 0.14, color: '#2563eb' },
          data: points.map((p) => (p.numericValue !== undefined ? p.numericValue : null)),
          markLine: markLines.length > 0 ? { symbol: 'none', data: markLines } : undefined,
        },
      ],
    };
  }, [readingsQuery.data, selectedSensor]);

  const formatSensorReading = (sensor: SensorNode) => {
    const num = sensor.lastNumericValue ?? sensor.currentValue;
    if (num !== null && num !== undefined) {
      return `${num.toFixed(1)} ${sensor.unit || ''}`.trim();
    }
    const txt = sensor.lastTextValue ?? sensor.stringValue;
    if (txt) return txt;
    return 'Indisponível';
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Explorador Universal de Sensores
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Navegue dinamicamente pela árvore Equipamento → Categoria → Sensor com séries temporais em tempo real.
        </p>
      </div>

      {/* Filters */}
      <div className="iw-card flex flex-wrap items-center gap-3 p-4">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar sensor, categoria ou equipamento..."
            className="iw-input pl-9"
          />
        </div>

        <select
          aria-label="Categoria do sensor"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="iw-input w-auto min-w-[165px]"
        >
          <option value="">Todas as categorias</option>
          {(Object.keys(SENSOR_CATEGORY_LABEL) as SensorCategory[]).map((cat) => (
            <option key={cat} value={cat}>
              {SENSOR_CATEGORY_LABEL[cat]}
            </option>
          ))}
        </select>

        <select
          aria-label="Estado do sensor"
          value={availabilityFilter}
          onChange={(e) => setAvailabilityFilter(e.target.value)}
          className="iw-input w-auto min-w-[165px]"
        >
          <option value="">Todos os estados</option>
          {(Object.keys(SENSOR_AVAILABILITY_LABEL) as SensorAvailabilityState[]).map((st) => (
            <option key={st} value={st}>
              {SENSOR_AVAILABILITY_LABEL[st]}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => setOnlyFavorites((v) => !v)}
          className={cn(
            'iw-btn-secondary',
            onlyFavorites && 'border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
          )}
        >
          <Star className={cn('h-4 w-4', onlyFavorites && 'fill-amber-500 text-amber-500')} />
          Favoritos ({favorites.length})
        </button>
      </div>

      {treeQuery.isLoading ? (
        <LoadingState message="Carregando árvore universal de sensores..." />
      ) : treeQuery.isError ? (
        <ErrorState error={treeQuery.error} onRetry={() => void treeQuery.refetch()} />
      ) : groupedTree.length === 0 ? (
        <EmptyState
          title="Nenhum sensor encontrado"
          description="Nenhum sensor corresponde aos filtros ou os agentes ainda não reportaram descritores de telemetria."
          icon={<Cpu className="h-6 w-6" />}
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Tree Panel */}
          <div className="iw-card max-h-[680px] overflow-y-auto p-3 lg:col-span-5">
            <div className="space-y-2">
              {groupedTree.map((device) => {
                const isOpen = expandedDevices[device.deviceId] ?? true;
                return (
                  <div key={device.deviceId} className="rounded-lg border border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedDevices((prev) => ({
                          ...prev,
                          [device.deviceId]: !isOpen,
                        }))
                      }
                      className="flex w-full items-center justify-between gap-2 bg-slate-50 px-3 py-2.5 text-left dark:bg-slate-800/60"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {isOpen ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                        <Monitor className="h-4 w-4 shrink-0 text-brand-600 dark:text-brand-400" />
                        <span className="truncate font-mono text-xs font-semibold text-slate-900 dark:text-white">
                          {device.deviceName}
                        </span>
                      </div>
                      <DeviceStatusBadge status={device.status} />
                    </button>

                    {isOpen && (
                      <div className="space-y-2 p-2.5">
                        {device.categories.map((catGroup) => (
                          <div key={catGroup.category} className="border-l border-slate-200 pl-2.5 dark:border-slate-700">
                            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                              {SENSOR_CATEGORY_LABEL[catGroup.category as SensorCategory] || catGroup.category} ({catGroup.sensors.length})
                            </p>
                            <div className="space-y-1">
                              {catGroup.sensors.map((sensor) => {
                                const isSelected = selectedSensor?.id === sensor.id;
                                const isFav = favorites.includes(sensor.id) || Boolean(sensor.isFavorite);
                                return (
                                  <div
                                    key={sensor.id}
                                    className={cn(
                                      'flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs transition',
                                      isSelected
                                        ? 'bg-brand-600 text-white'
                                        : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                                    )}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => setSelectedSensor(sensor)}
                                      className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                                    >
                                      <span className="truncate font-medium">{sensor.name}</span>
                                      <span className="shrink-0 font-mono tabular-nums">
                                        {formatSensorReading(sensor)}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => toggleFavorite(sensor.id)}
                                      aria-label="Favoritar sensor"
                                      className="shrink-0 p-0.5"
                                    >
                                      <Star
                                        className={cn(
                                          'h-3.5 w-3.5',
                                          isFav
                                            ? 'fill-amber-400 text-amber-400'
                                            : isSelected
                                              ? 'text-white/70'
                                              : 'text-slate-400'
                                        )}
                                      />
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Detail & Chart Panel */}
          <div className="iw-card p-5 lg:col-span-7">
            {!selectedSensor ? (
              <div className="flex h-full min-h-[420px] flex-col items-center justify-center text-center">
                <Cpu className="h-10 w-10 text-slate-300 dark:text-slate-700" />
                <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Selecione um sensor na árvore ao lado
                </p>
                <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                  Visualize histórico interativo, limites de alerta/crítico, qualidade da leitura e metadados do sensor.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                  <div>
                    <p className="text-xs text-slate-500">
                      {selectedSensor.deviceName} · {selectedSensor.hardwarePath || selectedSensor.category}
                    </p>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                      {selectedSensor.name}
                    </h2>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                      {selectedSensor.sensorKey} {selectedSensor.sourceProvider ? `· ${selectedSensor.sourceProvider}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <SensorAvailabilityBadge
                      state={selectedSensor.lastAvailabilityState ?? selectedSensor.availability ?? 'Unavailable'}
                    />
                    <div className="flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-700">
                      {(['15m', '1h', '6h', '24h', '7d', '30d', '90d'] as TimeRangePreset[]).map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setPeriod(p)}
                          className={cn(
                            'rounded px-2 py-1 font-mono text-[11px] font-medium',
                            period === p
                              ? 'bg-brand-600 text-white'
                              : 'text-slate-600 dark:text-slate-300'
                          )}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                    <p className="text-[11px] text-slate-500">Valor Atual</p>
                    <p className="mt-1 font-mono text-lg font-bold tabular-nums">
                      {formatSensorReading(selectedSensor)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                    <p className="text-[11px] text-slate-500">Alerta / Crítico</p>
                    <p className="mt-1 font-mono text-sm font-semibold tabular-nums">
                      {selectedSensor.warningThreshold?.toFixed(1) ?? '—'} / {selectedSensor.criticalThreshold?.toFixed(1) ?? '—'}
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                    <p className="text-[11px] text-slate-500">Categoria</p>
                    <p className="mt-1 text-sm font-semibold">
                      {SENSOR_CATEGORY_LABEL[selectedSensor.category as SensorCategory] || selectedSensor.category}
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                    <p className="text-[11px] text-slate-500">Última Coleta</p>
                    <p className="mt-1 text-xs font-medium">
                      {formatRelativeTime(selectedSensor.lastCollectedAtUtc)}
                    </p>
                  </div>
                </div>

                {readingsQuery.isLoading ? (
                  <LoadingState message="Carregando série temporal do sensor..." />
                ) : (readingsQuery.data?.length ?? 0) === 0 ? (
                  <EmptyState
                    title="Sem leituras históricas neste período"
                    description="Altere a janela temporal ou aguarde novas coletas do agente."
                  />
                ) : (
                  <EChart option={chartOption} height={340} />
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
