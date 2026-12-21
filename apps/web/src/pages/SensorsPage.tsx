import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type * as echarts from 'echarts';
import {
  ArrowRight,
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
import {
  CompanySelectorGrid,
  HierarchyBreadcrumb,
  type CompanyCardItem,
} from '@/components/hierarchy/CompanySelectorGrid';
import type {
  Company,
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

function getDeviceDisplayName(d: DeviceSummary): string {
  return (d.displayName && d.displayName.trim()) || d.hostname;
}

export function SensorsPage() {
  const { selectedCompanyId } = useAuth();

  // Navegação hierárquica: Nível 1 (Empresas) → Nível 2 (Computadores) → Nível 3 (Sensores do Computador)
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(null);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);

  // Busca do Nível 2 (Computadores)
  const [deviceSearch, setDeviceSearch] = useState('');

  // Filtros e estado do Nível 3 (Explorador de Sensores)
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [availabilityFilter, setAvailabilityFilter] = useState<string>('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [favorites, setFavorites] = useState<string[]>(loadFavorites);
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});
  const [selectedSensor, setSelectedSensor] = useState<SensorNode | null>(null);
  const [period, setPeriod] = useState<TimeRangePreset>('24h');

  useEffect(() => {
    setActiveCompanyId(null);
    setSelectedDeviceId(null);
    setSelectedSensor(null);
    setDeviceSearch('');
    setSearch('');
    setCategoryFilter('');
    setAvailabilityFilter('');
    setOnlyFavorites(false);
  }, [selectedCompanyId]);

  const companiesQuery = useQuery({
    queryKey: ['companies', 'sensors-hierarchy'],
    queryFn: async () => {
      const res = await api.get<PagedResult<Company> | Company[]>('/api/v1/companies');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    staleTime: 60_000,
  });

  const devicesQuery = useQuery({
    queryKey: ['devices', 'sensors-lookup', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<PagedResult<DeviceSummary> | DeviceSummary[]>('/api/v1/devices', {
        companyId: selectedCompanyId || undefined,
        pageSize: 500,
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
    enabled: Boolean(selectedSensor?.id && selectedDeviceId),
  });

  const toggleFavorite = (sensorId: string) => {
    setFavorites((prev) => {
      const next = prev.includes(sensorId)
        ? prev.filter((id) => id !== sensorId)
        : [...prev, sensorId];
      try {
        localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
      } catch {
        // ignora erro
      }
      return next;
    });
  };

  const companies = useMemo(() => {
    const all = companiesQuery.data ?? [];
    return selectedCompanyId ? all.filter((c) => c.id === selectedCompanyId) : all;
  }, [companiesQuery.data, selectedCompanyId]);

  const allDevices = devicesQuery.data ?? [];

  const deviceMap = useMemo(
    () => new Map(allDevices.map((d) => [d.id, d])),
    [allDevices]
  );

  // Normaliza todos os sensores agrupados por deviceId
  const sensorsByDeviceId = useMemo(() => {
    const map = new Map<string, SensorNode[]>();
    const rawGroups = Array.isArray(treeQuery.data) ? treeQuery.data : [];

    for (const group of rawGroups) {
      const cat = group?.category || 'Custom';
      const sensorsList = Array.isArray(group?.sensors) ? group.sensors : [];

      for (const rawSensor of sensorsList) {
        if (!rawSensor?.id || !rawSensor.deviceId) continue;
        const availability =
          rawSensor.lastAvailabilityState ?? rawSensor.availability ?? 'Unavailable';
        const sensorCategory = String(rawSensor.category || cat);
        const dev = deviceMap.get(rawSensor.deviceId);
        const deviceName = dev
          ? getDeviceDisplayName(dev)
          : rawSensor.deviceName || rawSensor.deviceId.slice(0, 8);

        const normalized: SensorNode = {
          ...rawSensor,
          category: sensorCategory,
          deviceName,
          availability,
        };

        const list = map.get(rawSensor.deviceId);
        if (list) {
          list.push(normalized);
        } else {
          map.set(rawSensor.deviceId, [normalized]);
        }
      }
    }

    return map;
  }, [treeQuery.data, deviceMap]);

  // Nível 1: Cards de Empresas
  const companyCards = useMemo<CompanyCardItem[]>(() => {
    return companies.map((company) => {
      const list = allDevices.filter((d) => d.companyId === company.id);
      const onlineCount = list.filter((d) => d.status === 'Online').length;
      let totalSensors = 0;
      let availableSensors = 0;
      for (const dev of list) {
        const devSensors = sensorsByDeviceId.get(dev.id) ?? [];
        totalSensors += devSensors.length;
        availableSensors += devSensors.filter((s) => s.availability === 'Available').length;
      }

      return {
        id: company.id,
        name: company.name,
        legalName: company.legalName,
        taxId: company.taxId,
        badgeText:
          totalSensors > 0
            ? `${availableSensors}/${totalSensors} disponíveis`
            : null,
        badgeTone: totalSensors > 0 ? 'info' : undefined,
        footerHint:
          list.length === 0
            ? 'Nenhum computador vinculado'
            : `${totalSensors} ${totalSensors === 1 ? 'sensor catalogado' : 'sensores catalogados'}`,
        metrics: [
          { label: 'Computadores', value: list.length },
          {
            label: 'Online',
            value: onlineCount,
            tone: onlineCount > 0 ? 'success' : 'muted',
          },
          {
            label: 'Sensores',
            value: totalSensors,
            tone: totalSensors > 0 ? 'default' : 'muted',
          },
        ],
      };
    });
  }, [companies, allDevices, sensorsByDeviceId]);

  const activeCompany = useMemo(
    () => companies.find((c) => c.id === activeCompanyId) ?? null,
    [companies, activeCompanyId]
  );

  const companyDevices = useMemo(
    () => (activeCompanyId ? allDevices.filter((d) => d.companyId === activeCompanyId) : []),
    [allDevices, activeCompanyId]
  );

  // Nível 2: Computadores filtrados da empresa
  const filteredCompanyDevices = useMemo(() => {
    const term = deviceSearch.trim().toLowerCase();
    return companyDevices
      .filter((d) => {
        if (!term) return true;
        const hay = [
          d.displayName,
          d.hostname,
          d.operatingSystem,
          d.primaryIpAddress,
          d.ipAddress,
          d.loggedInUser,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(term);
      })
      .sort((a, b) => getDeviceDisplayName(a).localeCompare(getDeviceDisplayName(b)));
  }, [companyDevices, deviceSearch]);

  const activeDevice = useMemo(
    () => (selectedDeviceId ? deviceMap.get(selectedDeviceId) ?? null : null),
    [selectedDeviceId, deviceMap]
  );

  // Nível 3: Sensores exclusivos do computador selecionado, agrupados por categoria
  const deviceAllSensors = useMemo(
    () => (selectedDeviceId ? sensorsByDeviceId.get(selectedDeviceId) ?? [] : []),
    [selectedDeviceId, sensorsByDeviceId]
  );

  const deviceFavoriteCount = useMemo(
    () =>
      deviceAllSensors.filter((s) => favorites.includes(s.id) || Boolean(s.isFavorite)).length,
    [deviceAllSensors, favorites]
  );

  const filteredCategories = useMemo(() => {
    const term = search.trim().toLowerCase();
    const byCategory = new Map<string, SensorNode[]>();

    for (const sensor of deviceAllSensors) {
      const availability = sensor.lastAvailabilityState ?? sensor.availability ?? 'Unavailable';
      const sensorCategory = String(sensor.category || 'Custom');

      if (categoryFilter && sensorCategory !== categoryFilter) continue;
      if (availabilityFilter && availability !== availabilityFilter) continue;
      if (onlyFavorites && !favorites.includes(sensor.id) && !sensor.isFavorite) continue;

      if (term) {
        const hay = `${sensorCategory} ${sensor.hardwarePath || ''} ${sensor.name} ${sensor.sensorKey}`.toLowerCase();
        if (!hay.includes(term)) continue;
      }

      const list = byCategory.get(sensorCategory);
      if (list) {
        list.push(sensor);
      } else {
        byCategory.set(sensorCategory, [sensor]);
      }
    }

    const groups: Array<{ category: string; sensors: SensorNode[] }> = [];
    byCategory.forEach((sensors, category) => {
      groups.push({
        category,
        sensors: [...sensors].sort((a, b) => a.name.localeCompare(b.name)),
      });
    });

    return groups.sort((a, b) => a.category.localeCompare(b.category));
  }, [deviceAllSensors, search, categoryFilter, availabilityFilter, onlyFavorites, favorites]);

  const chartOption = useMemo<echarts.EChartsOption>(() => {
    const points = readingsQuery.data ?? [];
    const unit = selectedSensor?.unit || '';
    const markLines: Array<{ yAxis: number; name: string; lineStyle: { color: string } }> = [];
    if (selectedSensor?.warningThreshold !== null && selectedSensor?.warningThreshold !== undefined) {
      markLines.push({
        yAxis: selectedSensor.warningThreshold,
        name: 'Alerta',
        lineStyle: { color: '#f97316' },
      });
    }
    if (
      selectedSensor?.criticalThreshold !== null &&
      selectedSensor?.criticalThreshold !== undefined
    ) {
      markLines.push({
        yAxis: selectedSensor.criticalThreshold,
        name: 'Crítico',
        lineStyle: { color: '#ef4444' },
      });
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

  const handleBackToCompanies = () => {
    setActiveCompanyId(null);
    setSelectedDeviceId(null);
    setSelectedSensor(null);
    setDeviceSearch('');
    setSearch('');
    setCategoryFilter('');
    setAvailabilityFilter('');
    setOnlyFavorites(false);
  };

  const handleBackToDevices = () => {
    setSelectedDeviceId(null);
    setSelectedSensor(null);
    setSearch('');
    setCategoryFilter('');
    setAvailabilityFilter('');
    setOnlyFavorites(false);
  };

  const handleSelectDevice = (deviceId: string) => {
    setSelectedDeviceId(deviceId);
    setSelectedSensor(null);
    setSearch('');
    setCategoryFilter('');
    setAvailabilityFilter('');
    setOnlyFavorites(false);
    setExpandedCategories({});
  };

  if (companiesQuery.isLoading || devicesQuery.isLoading || treeQuery.isLoading) {
    return <LoadingState message="Carregando árvore universal de sensores..." />;
  }
  if (companiesQuery.isError) {
    return <ErrorState error={companiesQuery.error} onRetry={() => void companiesQuery.refetch()} />;
  }
  if (devicesQuery.isError) {
    return <ErrorState error={devicesQuery.error} onRetry={() => void devicesQuery.refetch()} />;
  }
  if (treeQuery.isError) {
    return <ErrorState error={treeQuery.error} onRetry={() => void treeQuery.refetch()} />;
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Explorador Universal de Sensores
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {activeCompanyId === null
            ? 'Selecione uma empresa para navegar pelos computadores e explorar seus sensores em tempo real.'
            : selectedDeviceId === null
              ? `Selecione um computador de ${activeCompany?.name ?? 'Empresa'} para abrir o explorador de sensores.`
              : `Sensores em tempo real e séries temporais de ${activeDevice ? getDeviceDisplayName(activeDevice) : 'Equipamento'}.`}
        </p>
      </div>

      {/* NÍVEL 1: Empresas */}
      {activeCompanyId === null && (
        <CompanySelectorGrid
          companies={companyCards}
          onSelectCompany={(id) => {
            setActiveCompanyId(id);
            setSelectedDeviceId(null);
            setSelectedSensor(null);
            setDeviceSearch('');
          }}
          actionLabel="Ver computadores"
          emptyTitle="Nenhuma empresa encontrada"
          emptyDescription="Cadastre uma empresa ou ajuste o filtro de busca para explorar os sensores."
        />
      )}

      {/* NÍVEL 2: Computadores da Empresa */}
      {activeCompanyId !== null && selectedDeviceId === null && (
        <div className="space-y-4">
          <HierarchyBreadcrumb
            crumbs={[
              { label: 'Sensores', onClick: handleBackToCompanies },
              { label: activeCompany?.name ?? 'Empresa' },
            ]}
            backLabel="Voltar às Empresas"
            onBack={handleBackToCompanies}
            rightSlot={
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {companyDevices.length}{' '}
                {companyDevices.length === 1 ? 'computador' : 'computadores'}
              </span>
            }
          />

          <div className="iw-card flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="relative min-w-[240px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={deviceSearch}
                onChange={(e) => setDeviceSearch(e.target.value)}
                placeholder="Buscar computador por nome, hostname, SO ou IP..."
                className="iw-input pl-9"
              />
            </div>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {filteredCompanyDevices.length}{' '}
              {filteredCompanyDevices.length === 1 ? 'resultado' : 'resultados'}
            </span>
          </div>

          {filteredCompanyDevices.length === 0 ? (
            <EmptyState
              title="Nenhum computador encontrado"
              description={
                companyDevices.length === 0
                  ? 'Esta empresa ainda não possui computadores cadastrados.'
                  : 'Ajuste o filtro de busca para localizar o computador desejado.'
              }
              icon={<Monitor className="h-6 w-6" />}
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredCompanyDevices.map((dev) => {
                const displayName = getDeviceDisplayName(dev);
                const isRenamed = Boolean(
                  dev.displayName && dev.displayName.trim() && dev.displayName !== dev.hostname
                );
                const devSensors = sensorsByDeviceId.get(dev.id) ?? [];
                const total = devSensors.length;
                const available = devSensors.filter((s) => s.availability === 'Available').length;
                const unavailable = total - available;
                const ip = dev.primaryIpAddress || dev.ipAddress || '—';

                return (
                  <div
                    key={dev.id}
                    className="iw-card flex flex-col justify-between p-5 transition hover:border-brand-400 hover:shadow-md dark:hover:border-brand-600"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-start gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400">
                            <Monitor className="h-5 w-5" />
                          </div>
                          <div className="min-w-0">
                            <h2 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                              {displayName}
                            </h2>
                            {isRenamed && (
                              <p className="truncate font-mono text-[11px] text-slate-400">
                                {dev.hostname}
                              </p>
                            )}
                            <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                              {dev.operatingSystem || 'Windows'}
                            </p>
                            <p className="truncate font-mono text-[11px] text-slate-400">
                              IP: {ip}
                            </p>
                          </div>
                        </div>
                        <DeviceStatusBadge status={dev.status} />
                      </div>

                      <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                        <div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">Total</p>
                          <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                            {total}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Disponíveis
                          </p>
                          <p
                            className={cn(
                              'mt-0.5 font-mono text-sm font-bold tabular-nums',
                              available > 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400'
                            )}
                          >
                            {available}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Indisponíveis
                          </p>
                          <p
                            className={cn(
                              'mt-0.5 font-mono text-sm font-bold tabular-nums',
                              unavailable > 0
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-500 dark:text-slate-400'
                            )}
                          >
                            {unavailable}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => handleSelectDevice(dev.id)}
                        className="iw-btn-primary w-full justify-center py-2 text-xs"
                      >
                        Explorar Sensores
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* NÍVEL 3: Explorador de Sensores do Computador Selecionado */}
      {activeCompanyId !== null && selectedDeviceId !== null && (
        <div className="space-y-5">
          <HierarchyBreadcrumb
            crumbs={[
              { label: 'Sensores', onClick: handleBackToCompanies },
              { label: activeCompany?.name ?? 'Empresa', onClick: handleBackToDevices },
              { label: activeDevice ? getDeviceDisplayName(activeDevice) : 'Computador' },
            ]}
            backLabel="Voltar aos Computadores"
            onBack={handleBackToDevices}
            rightSlot={
              activeDevice ? (
                <div className="flex items-center gap-2">
                  <DeviceStatusBadge status={activeDevice.status} />
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {deviceAllSensors.length}{' '}
                    {deviceAllSensors.length === 1 ? 'sensor' : 'sensores'}
                  </span>
                </div>
              ) : undefined
            }
          />

          {/* Filters */}
          <div className="iw-card flex flex-wrap items-center gap-3 p-4">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar sensor, categoria ou chave neste computador..."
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
                onlyFavorites &&
                  'border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
              )}
            >
              <Star className={cn('h-4 w-4', onlyFavorites && 'fill-amber-500 text-amber-500')} />
              Favoritos ({deviceFavoriteCount})
            </button>
          </div>

          {filteredCategories.length === 0 ? (
            <EmptyState
              title="Nenhum sensor encontrado"
              description={
                deviceAllSensors.length === 0
                  ? 'Este computador ainda não reportou descritores de sensores ao servidor.'
                  : 'Nenhum sensor corresponde aos filtros aplicados.'
              }
              icon={<Cpu className="h-6 w-6" />}
            />
          ) : (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Tree Panel (filtrado exclusivamente para selectedDeviceId) */}
              <div className="iw-card max-h-[680px] overflow-y-auto p-3 lg:col-span-5">
                <div className="space-y-2">
                  {filteredCategories.map((catGroup) => {
                    const isOpen = expandedCategories[catGroup.category] ?? true;
                    return (
                      <div
                        key={catGroup.category}
                        className="rounded-lg border border-slate-200 dark:border-slate-800"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCategories((prev) => ({
                              ...prev,
                              [catGroup.category]: !isOpen,
                            }))
                          }
                          className="flex w-full items-center justify-between gap-2 bg-slate-50 px-3 py-2.5 text-left dark:bg-slate-800/60"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {isOpen ? (
                              <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" />
                            ) : (
                              <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" />
                            )}
                            <Cpu className="h-4 w-4 shrink-0 text-brand-600 dark:text-brand-400" />
                            <span className="truncate text-xs font-semibold uppercase tracking-wide text-slate-800 dark:text-slate-100">
                              {SENSOR_CATEGORY_LABEL[catGroup.category as SensorCategory] ||
                                catGroup.category}
                            </span>
                          </div>
                          <span className="rounded-full bg-slate-200/80 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                            {catGroup.sensors.length}
                          </span>
                        </button>

                        {isOpen && (
                          <div className="space-y-1 p-2">
                            {catGroup.sensors.map((sensor) => {
                              const isSelected = selectedSensor?.id === sensor.id;
                              const isFav =
                                favorites.includes(sensor.id) || Boolean(sensor.isFavorite);
                              const reading = formatSensorReading(sensor);
                              return (
                                <div
                                  key={sensor.id}
                                  className={cn(
                                    'flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs transition',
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
                                    <span
                                      className={cn(
                                        'shrink-0 font-mono tabular-nums',
                                        reading === 'Indisponível' && !isSelected && 'text-slate-400'
                                      )}
                                    >
                                      {reading}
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
                      Visualize histórico interativo, limites de alerta/crítico, qualidade da leitura
                      e metadados do sensor.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                      <div>
                        <p className="text-xs text-slate-500">
                          {selectedSensor.deviceName} ·{' '}
                          {selectedSensor.hardwarePath || selectedSensor.category}
                        </p>
                        <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                          {selectedSensor.name}
                        </h2>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                          {selectedSensor.sensorKey}{' '}
                          {selectedSensor.sourceProvider ? `· ${selectedSensor.sourceProvider}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <SensorAvailabilityBadge
                          state={
                            selectedSensor.lastAvailabilityState ??
                            selectedSensor.availability ??
                            'Unavailable'
                          }
                        />
                        <div className="flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-700">
                          {(['15m', '1h', '6h', '24h', '7d', '30d', '90d'] as TimeRangePreset[]).map(
                            (p) => (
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
                            )
                          )}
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
                          {selectedSensor.warningThreshold?.toFixed(1) ?? '—'} /{' '}
                          {selectedSensor.criticalThreshold?.toFixed(1) ?? '—'}
                        </p>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                        <p className="text-[11px] text-slate-500">Categoria</p>
                        <p className="mt-1 text-sm font-semibold">
                          {SENSOR_CATEGORY_LABEL[selectedSensor.category as SensorCategory] ||
                            selectedSensor.category}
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
      )}
    </div>
  );
}
