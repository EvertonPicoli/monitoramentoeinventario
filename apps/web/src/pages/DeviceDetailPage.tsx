import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type * as echarts from 'echarts';
import {
  ArrowLeft,
  CheckCircle2,
  Cpu,
  HardDrive,
  MemoryStick,
  Save,
  Shield,
  Thermometer,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import {
  cn,
  COMPONENT_CATEGORY_LABEL,
  formatBytes,
  formatDate,
  formatDateTime,
  formatPercent,
  formatRelativeTime,
  formatTemp,
  formatUptime,
  HARDWARE_CHANGE_TYPE_LABEL,
  healthScoreColor,
} from '@/lib/format';
import {
  DeviceStatusBadge,
  HardwareChangeStatusBadge,
  SensorAvailabilityBadge,
} from '@/components/ui/StatusBadge';
import { EChart } from '@/components/ui/EChart';
import { QrCodeSvg } from '@/components/ui/QrCodeSvg';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type {
  AgentDiagnosticItem,
  DeviceDetail,
  DeviceEventItem,
  HardwareChangeItem,
  HardwareComponentItem,
  MaintenanceItem,
  MonitoringProfile,
  SensorNode,
  SoftwareInventoryItem,
  TelemetryPoint,
  TimeRangePreset,
  WindowsServiceItem,
} from '@/types/api';

const DEVICE_TABS = [
  { id: 'overview', label: 'Visão Geral' },
  { id: 'cpu', label: 'Processador' },
  { id: 'memory', label: 'Memória' },
  { id: 'motherboard', label: 'Placa-mãe' },
  { id: 'gpu', label: 'GPU' },
  { id: 'storage', label: 'Armazenamento' },
  { id: 'network', label: 'Rede' },
  { id: 'sensors', label: 'Sensores' },
  { id: 'fans', label: 'Ventoinhas' },
  { id: 'power', label: 'Energia' },
  { id: 'os', label: 'SO' },
  { id: 'services', label: 'Serviços' },
  { id: 'security', label: 'Segurança' },
  { id: 'events', label: 'Eventos' },
  { id: 'inventory', label: 'Inventário' },
  { id: 'software', label: 'Software' },
  { id: 'changes', label: 'Alterações' },
  { id: 'maintenances', label: 'Manutenções' },
  { id: 'warranty', label: 'Garantia' },
  { id: 'diagnostics', label: 'Diagnóstico' },
  { id: 'settings', label: 'Configurações' },
] as const;

type DeviceTabId = (typeof DEVICE_TABS)[number]['id'];

const PERIODS: TimeRangePreset[] = ['15m', '1h', '6h', '24h', '7d', '30d', '90d'];

export function DeviceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<DeviceTabId>('overview');
  const [period, setPeriod] = useState<TimeRangePreset>('24h');
  const [profile, setProfile] = useState<MonitoringProfile>('Standard');
  const [intervalSec, setIntervalSec] = useState<number>(30);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const detailQuery = useQuery({
    queryKey: ['device-detail', id],
    queryFn: async () => {
      const d = await api.get<DeviceDetail>(`/api/v1/devices/${id}`);
      if (d.monitoringProfile) setProfile(d.monitoringProfile);
      if (d.collectionIntervalSeconds) setIntervalSec(d.collectionIntervalSeconds);
      return d;
    },
    enabled: Boolean(id),
  });

  const sensorsQuery = useQuery({
    queryKey: ['device-sensors', id],
    queryFn: async () => {
      const res = await api.get<SensorNode[] | { items: SensorNode[] }>(`/api/v1/devices/${id}/sensors`);
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: Boolean(id),
  });

  const telemetryQuery = useQuery<Record<string, TelemetryPoint[]>>({
    queryKey: ['device-telemetry', id, period],
    queryFn: async () => {
      const res = await api.get<
        Record<string, TelemetryPoint[]> | { series?: Record<string, TelemetryPoint[]> }
      >(`/api/v1/devices/${id}/telemetry`, { range: period });
      if (res && typeof res === 'object' && 'series' in res && res.series && !Array.isArray(res.series)) {
        return res.series;
      }
      return (res as Record<string, TelemetryPoint[]>) ?? {};
    },
    enabled: Boolean(id),
  });

  const componentsQuery = useQuery({
    queryKey: ['device-components', id],
    queryFn: async () => {
      const res = await api.get<HardwareComponentItem[] | { items: HardwareComponentItem[] }>(
        `/api/v1/devices/${id}/inventory`
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: Boolean(id) && ['inventory', 'motherboard', 'cpu', 'memory', 'gpu', 'storage', 'network'].includes(activeTab),
  });

  const softwareQuery = useQuery({
    queryKey: ['device-software', id],
    queryFn: async () => {
      const res = await api.get<SoftwareInventoryItem[] | { items: SoftwareInventoryItem[] }>(
        '/api/v1/software',
        { deviceId: id }
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: Boolean(id) && activeTab === 'software',
  });

  const servicesQuery = useQuery({
    queryKey: ['device-services', id],
    queryFn: async () => {
      const res = await api.get<WindowsServiceItem[] | { items: WindowsServiceItem[] }>(
        '/api/v1/services',
        { deviceId: id }
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: Boolean(id) && activeTab === 'services',
  });

  const eventsQuery = useQuery({
    queryKey: ['device-events', id],
    queryFn: async () => {
      const res = await api.get<DeviceEventItem[] | { items: DeviceEventItem[] }>(
        '/api/v1/events',
        { deviceId: id }
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: Boolean(id) && activeTab === 'events',
  });

  const changesQuery = useQuery({
    queryKey: ['device-changes', id],
    queryFn: async () => {
      const res = await api.get<HardwareChangeItem[] | { items: HardwareChangeItem[] }>(
        '/api/v1/hardware-changes',
        { deviceId: id }
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: Boolean(id) && activeTab === 'changes',
  });

  const maintenancesQuery = useQuery({
    queryKey: ['device-maintenances', id],
    queryFn: async () => {
      const res = await api.get<MaintenanceItem[] | { items: MaintenanceItem[] }>(
        '/api/v1/maintenances',
        { deviceId: id }
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: Boolean(id) && activeTab === 'maintenances',
  });

  const diagnosticsQuery = useQuery({
    queryKey: ['device-diagnostics', id],
    queryFn: async () => {
      const res = await api.get<AgentDiagnosticItem[] | { items: AgentDiagnosticItem[] }>(
        '/api/v1/diagnostics',
        { deviceId: id }
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: Boolean(id) && activeTab === 'diagnostics',
  });

  const updateConfigMutation = useMutation({
    mutationFn: () =>
      api.put(`/api/v1/devices/${id}/configuration`, {
        monitoringProfile: profile,
        collectionIntervalSeconds: intervalSec,
      }),
    onSuccess: () => {
      setSaveMessage('Configuração do agente salva e enfileirada para sincronização.');
      void queryClient.invalidateQueries({ queryKey: ['device-detail', id] });
    },
    onError: (err) => {
      setSaveMessage(err instanceof ApiError ? err.message : 'Erro ao atualizar configuração.');
    },
  });

  const seriesMap = telemetryQuery.data ?? {};
  const sensors = sensorsQuery.data ?? [];

  const buildTimeSeriesOption = (
    title: string,
    points: TelemetryPoint[],
    unit: string,
    color: string
  ): echarts.EChartsOption => ({
    tooltip: { trigger: 'axis' },
    dataZoom: [{ type: 'inside' }, { type: 'slider', height: 18, bottom: 4 }],
    grid: { left: 16, right: 20, top: 28, bottom: 42, containLabel: true },
    xAxis: {
      type: 'category',
      data: points.map((p) => formatDateTime(p.timestampUtc)),
    },
    yAxis: {
      type: 'value',
      axisLabel: { formatter: `{value} ${unit}` },
    },
    series: [
      {
        name: title,
        type: 'line',
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 2, color },
        areaStyle: { opacity: 0.12, color },
        data: points.map((p) => p.value),
      },
    ],
  });

  const cpuPoints = seriesMap.cpu || seriesMap.Cpu || [];
  const memoryPoints = seriesMap.memory || seriesMap.Memory || [];
  const tempPoints = seriesMap.temperature || seriesMap.Thermal || [];
  const diskPoints = seriesMap.disk || seriesMap.Storage || [];
  const networkPoints = seriesMap.network || seriesMap.Network || [];

  const filteredSensorsByTab = useMemo(() => {
    const map: Partial<Record<DeviceTabId, string[]>> = {
      cpu: ['Cpu'],
      memory: ['Memory'],
      motherboard: ['Motherboard'],
      gpu: ['Gpu'],
      storage: ['Storage'],
      network: ['Network'],
      fans: ['Cooling', 'Thermal'],
      power: ['Power', 'Battery', 'Ups'],
    };
    const cats = map[activeTab];
    if (!cats) return sensors;
    return sensors.filter((s) => cats.includes(s.category));
  }, [activeTab, sensors]);

  if (detailQuery.isLoading) return <LoadingState message="Carregando detalhes do equipamento..." />;
  if (detailQuery.isError || !detailQuery.data) {
    return <ErrorState error={detailQuery.error} onRetry={() => void detailQuery.refetch()} />;
  }

  const device = detailQuery.data;

  const renderSensorTable = (list: SensorNode[]) => {
    if (list.length === 0) {
      return (
        <EmptyState
          title="Nenhum sensor coletado para esta categoria"
          description="Este equipamento ainda não reportou sensores nesta categoria ou o hardware não expõe esta telemetria."
        />
      );
    }
    return (
      <div className="iw-card overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
            <tr>
              <th className="px-4 py-3 font-semibold">Componente</th>
              <th className="px-4 py-3 font-semibold">Sensor</th>
              <th className="px-4 py-3 font-semibold">Leitura Atual</th>
              <th className="px-4 py-3 font-semibold">Mín / Máx</th>
              <th className="px-4 py-3 font-semibold">Disponibilidade</th>
              <th className="px-4 py-3 font-semibold">Coletado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {list.map((s) => (
              <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">
                  {s.componentName} · {s.groupName}
                </td>
                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">{s.name}</td>
                <td className="px-4 py-2.5 font-mono text-sm font-semibold tabular-nums">
                  {s.currentValue !== null && s.currentValue !== undefined
                    ? `${s.currentValue.toFixed(1)} ${s.unit || ''}`
                    : s.stringValue || '—'}
                </td>
                <td className="px-4 py-2.5 font-mono text-xs text-slate-500 tabular-nums">
                  {s.minValue !== null && s.minValue !== undefined ? s.minValue.toFixed(1) : '—'} /{' '}
                  {s.maxValue !== null && s.maxValue !== undefined ? s.maxValue.toFixed(1) : '—'}
                </td>
                <td className="px-4 py-2.5">
                  <SensorAvailabilityBadge state={s.availability} />
                </td>
                <td className="px-4 py-2.5 text-xs text-slate-500">
                  {formatRelativeTime(s.lastCollectedAtUtc)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Back + Rich Device Header */}
      <div className="iw-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={() => navigate('/devices')}
              className="mt-0.5 rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Voltar para equipamentos"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="font-mono text-xl font-bold text-slate-900 dark:text-white">
                  {device.displayName || device.hostname}
                </h1>
                <DeviceStatusBadge status={device.status} />
                <span
                  className={cn(
                    'rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-xs font-bold dark:border-slate-700 dark:bg-slate-800',
                    healthScoreColor(device.healthScore)
                  )}
                >
                  Saúde {device.healthScore}/100
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {device.companyName || 'Empresa'} {device.siteName ? `· ${device.siteName}` : ''}{' '}
                {device.operatingSystem ? `· ${device.operatingSystem}` : ''}{' '}
                {device.ipAddress ? `· IP ${device.ipAddress}` : ''}
              </p>
            </div>
          </div>

          {/* Period Selector */}
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-800">
            {PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={cn(
                  'rounded-md px-2.5 py-1 font-mono text-xs font-medium transition',
                  period === p
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                )}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        {/* Quick Metrics Strip */}
        <div className="mt-5 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 dark:border-slate-800 sm:grid-cols-4 lg:grid-cols-6">
          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
            <p className="flex items-center gap-1 text-[11px] text-slate-500">
              <Cpu className="h-3.5 w-3.5" /> CPU
            </p>
            <p className="mt-1 font-mono text-base font-bold tabular-nums">{formatPercent(device.cpuUsagePercent)}</p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
            <p className="flex items-center gap-1 text-[11px] text-slate-500">
              <MemoryStick className="h-3.5 w-3.5" /> Memória
            </p>
            <p className="mt-1 font-mono text-base font-bold tabular-nums">{formatPercent(device.memoryUsagePercent)}</p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
            <p className="flex items-center gap-1 text-[11px] text-slate-500">
              <Thermometer className="h-3.5 w-3.5" /> Temp. Máx
            </p>
            <p className="mt-1 font-mono text-base font-bold tabular-nums">{formatTemp(device.maxTemperatureC)}</p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
            <p className="flex items-center gap-1 text-[11px] text-slate-500">
              <HardDrive className="h-3.5 w-3.5" /> Disco
            </p>
            <p className="mt-1 font-mono text-base font-bold tabular-nums">{formatPercent(device.diskUsagePercent)}</p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
            <p className="text-[11px] text-slate-500">Tempo Ligado</p>
            <p className="mt-1 font-mono text-base font-bold tabular-nums">{formatUptime(device.uptimeSeconds)}</p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
            <p className="text-[11px] text-slate-500">Agente</p>
            <p className="mt-1 font-mono text-base font-bold">{device.agentVersion || '—'}</p>
          </div>
        </div>
      </div>

      {/* 21 Organized Tabs */}
      <div className="iw-card overflow-x-auto px-2 py-2">
        <div className="flex min-w-max items-center gap-1" role="tablist">
          {DEVICE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'rounded-lg px-3 py-1.5 text-xs font-medium transition whitespace-nowrap',
                activeTab === tab.id
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab Content */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="iw-card p-5">
              <h2 className="mb-2 text-sm font-semibold text-slate-900 dark:text-white">
                Uso de Processador ({period})
              </h2>
              {cpuPoints.length > 0 ? (
                <EChart option={buildTimeSeriesOption('CPU', cpuPoints, '%', '#2563eb')} height={250} />
              ) : (
                <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">
                  Sem leituras de CPU no período selecionado.
                </div>
              )}
            </div>
            <div className="iw-card p-5">
              <h2 className="mb-2 text-sm font-semibold text-slate-900 dark:text-white">
                Uso de Memória ({period})
              </h2>
              {memoryPoints.length > 0 ? (
                <EChart option={buildTimeSeriesOption('Memória', memoryPoints, '%', '#10b981')} height={250} />
              ) : (
                <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">
                  Sem leituras de memória no período selecionado.
                </div>
              )}
            </div>
            <div className="iw-card p-5">
              <h2 className="mb-2 text-sm font-semibold text-slate-900 dark:text-white">
                Temperatura Máxima ({period})
              </h2>
              {tempPoints.length > 0 ? (
                <EChart option={buildTimeSeriesOption('Temperatura', tempPoints, '°C', '#f97316')} height={250} />
              ) : (
                <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">
                  Sem leituras térmicas no período selecionado.
                </div>
              )}
            </div>
            <div className="iw-card p-5">
              <h2 className="mb-2 text-sm font-semibold text-slate-900 dark:text-white">
                Atividade de Armazenamento / Rede ({period})
              </h2>
              {diskPoints.length > 0 || networkPoints.length > 0 ? (
                <EChart
                  option={buildTimeSeriesOption(
                    diskPoints.length > 0 ? 'Disco' : 'Rede',
                    diskPoints.length > 0 ? diskPoints : networkPoints,
                    diskPoints.length > 0 ? '%' : 'Mbps',
                    '#6366f1'
                  )}
                  height={250}
                />
              ) : (
                <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">
                  Sem leituras de disco ou rede no período selecionado.
                </div>
              )}
            </div>
          </div>

          <div className="iw-card p-5">
            <h2 className="mb-4 text-sm font-semibold text-slate-900 dark:text-white">
              Identificação e Especificações Principais
            </h2>
            <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <dt className="text-xs text-slate-500">Fabricante / Modelo</dt>
                <dd className="mt-0.5 font-medium">{[device.manufacturer, device.model].filter(Boolean).join(' ') || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Número de Série</dt>
                <dd className="mt-0.5 font-mono text-xs">{device.serialNumber || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Processador</dt>
                <dd className="mt-0.5 font-medium">{device.cpuModel || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Memória Total</dt>
                <dd className="mt-0.5 font-mono">{formatBytes(device.totalMemoryBytes)}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Domínio / FQDN</dt>
                <dd className="mt-0.5 font-mono text-xs">{device.fqdn || device.domain || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Endereço MAC</dt>
                <dd className="mt-0.5 font-mono text-xs">{device.macAddress || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Patrimônio</dt>
                <dd className="mt-0.5 font-mono text-xs">{device.assetTag || 'Não atribuído'}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Última Comunicação</dt>
                <dd className="mt-0.5 text-xs">{formatDateTime(device.lastSeenUtc)}</dd>
              </div>
            </dl>
          </div>
        </div>
      )}

      {['cpu', 'memory', 'motherboard', 'gpu', 'storage', 'network', 'sensors', 'fans', 'power'].includes(activeTab) && (
        <div className="space-y-4">
          {activeTab === 'cpu' && cpuPoints.length > 0 && (
            <div className="iw-card p-5">
              <h2 className="mb-2 text-sm font-semibold">Série Temporal — CPU ({period})</h2>
              <EChart option={buildTimeSeriesOption('CPU', cpuPoints, '%', '#2563eb')} height={260} />
            </div>
          )}
          {activeTab === 'memory' && memoryPoints.length > 0 && (
            <div className="iw-card p-5">
              <h2 className="mb-2 text-sm font-semibold">Série Temporal — Memória ({period})</h2>
              <EChart option={buildTimeSeriesOption('Memória', memoryPoints, '%', '#10b981')} height={260} />
            </div>
          )}
          {renderSensorTable(filteredSensorsByTab)}
        </div>
      )}

      {activeTab === 'os' && (
        <div className="iw-card p-5">
          <h2 className="mb-4 text-sm font-semibold">Sistema Operacional</h2>
          <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div><dt className="text-xs text-slate-500">Sistema</dt><dd className="mt-0.5 font-medium">{device.operatingSystem || '—'}</dd></div>
            <div><dt className="text-xs text-slate-500">Versão / Build</dt><dd className="mt-0.5 font-mono">{device.osVersion || '—'}</dd></div>
            <div><dt className="text-xs text-slate-500">Arquitetura</dt><dd className="mt-0.5 font-mono">{device.architecture || 'x64'}</dd></div>
            <div><dt className="text-xs text-slate-500">Tempo Ligado (Uptime)</dt><dd className="mt-0.5 font-mono">{formatUptime(device.uptimeSeconds)}</dd></div>
            <div><dt className="text-xs text-slate-500">Atualizações Pendentes</dt><dd className="mt-0.5 font-mono">{device.pendingUpdatesCount ?? 0}</dd></div>
            <div><dt className="text-xs text-slate-500">Usuário Responsável</dt><dd className="mt-0.5">{device.assignedUser || '—'}</dd></div>
          </dl>
        </div>
      )}

      {activeTab === 'security' && (
        <div className="iw-card p-5">
          <div className="mb-4 flex items-center gap-2">
            <Shield className="h-4 w-4 text-brand-600" />
            <h2 className="text-sm font-semibold">Postura de Segurança do Endpoint</h2>
          </div>
          <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div><dt className="text-xs text-slate-500">Antivírus / EDR</dt><dd className="mt-0.5 font-medium">{device.antivirusStatus || 'Não reportado'}</dd></div>
            <div><dt className="text-xs text-slate-500">Firewall Windows</dt><dd className="mt-0.5 font-medium">{device.firewallEnabled === undefined ? '—' : device.firewallEnabled ? 'Ativo' : 'Desativado'}</dd></div>
            <div><dt className="text-xs text-slate-500">Criptografia BitLocker</dt><dd className="mt-0.5 font-medium">{device.bitLockerStatus || 'Não reportado'}</dd></div>
            <div><dt className="text-xs text-slate-500">Módulo TPM</dt><dd className="mt-0.5 font-mono">{device.tpmVersion || 'Não detectado'}</dd></div>
            <div><dt className="text-xs text-slate-500">Secure Boot</dt><dd className="mt-0.5 font-medium">{device.secureBootEnabled === undefined ? '—' : device.secureBootEnabled ? 'Habilitado' : 'Desabilitado'}</dd></div>
            <div><dt className="text-xs text-slate-500">Patches Pendentes</dt><dd className="mt-0.5 font-mono">{device.pendingUpdatesCount ?? 0}</dd></div>
          </dl>
        </div>
      )}

      {activeTab === 'services' && (
        servicesQuery.isLoading ? <LoadingState /> :
        (servicesQuery.data?.length ?? 0) === 0 ? (
          <EmptyState title="Nenhum serviço coletado" description="Aguardando coleta de serviços Windows deste equipamento." />
        ) : (
          <div className="iw-card overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
                <tr>
                  <th className="px-4 py-3">Serviço</th>
                  <th className="px-4 py-3">Nome de Exibição</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3">Inicialização</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {servicesQuery.data!.map((svc) => (
                  <tr key={svc.id}>
                    <td className="px-4 py-2.5 font-mono text-xs">{svc.serviceName}</td>
                    <td className="px-4 py-2.5">{svc.displayName}</td>
                    <td className="px-4 py-2.5 font-medium">{svc.status}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-500">{svc.startType}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {activeTab === 'events' && (
        eventsQuery.isLoading ? <LoadingState /> :
        (eventsQuery.data?.length ?? 0) === 0 ? (
          <EmptyState title="Nenhum evento registrado" description="Não há eventos críticos ou de alerta registrados para este equipamento." />
        ) : (
          <div className="iw-card overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
                <tr>
                  <th className="px-4 py-3">Data</th>
                  <th className="px-4 py-3">Nível</th>
                  <th className="px-4 py-3">Origem</th>
                  <th className="px-4 py-3">Mensagem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {eventsQuery.data!.map((ev) => (
                  <tr key={ev.id}>
                    <td className="px-4 py-2.5 text-xs whitespace-nowrap">{formatDateTime(ev.occurredAtUtc)}</td>
                    <td className="px-4 py-2.5 text-xs font-semibold">{ev.level}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">{ev.source}</td>
                    <td className="px-4 py-2.5 text-xs">{ev.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {activeTab === 'inventory' && (
        componentsQuery.isLoading ? <LoadingState /> :
        (componentsQuery.data?.length ?? 0) === 0 ? (
          <EmptyState title="Inventário de hardware vazio" description="Nenhum componente de hardware foi recebido ainda para este equipamento." />
        ) : (
          <div className="iw-card overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
                <tr>
                  <th className="px-4 py-3">Categoria</th>
                  <th className="px-4 py-3">Componente</th>
                  <th className="px-4 py-3">Modelo / Fabricante</th>
                  <th className="px-4 py-3">Serial</th>
                  <th className="px-4 py-3">Origem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {componentsQuery.data!.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-2.5 text-xs">{COMPONENT_CATEGORY_LABEL[c.category] || c.category}</td>
                    <td className="px-4 py-2.5 font-medium">{c.name}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">
                      {[c.manufacturer, c.model].filter(Boolean).join(' ') || '—'}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs">{c.serialNumber || '—'}</td>
                    <td className="px-4 py-2.5 text-xs">
                      {c.isManual ? 'Manual' : c.isApproved ? 'Oficial Aprovado' : 'Detectado'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {activeTab === 'software' && (
        softwareQuery.isLoading ? <LoadingState /> :
        (softwareQuery.data?.length ?? 0) === 0 ? (
          <EmptyState title="Nenhum software coletado" description="Aguardando inventário de aplicativos instalados." />
        ) : (
          <div className="iw-card overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
                <tr>
                  <th className="px-4 py-3">Software</th>
                  <th className="px-4 py-3">Fornecedor</th>
                  <th className="px-4 py-3">Versão</th>
                  <th className="px-4 py-3">Instalação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {softwareQuery.data!.map((sw) => (
                  <tr key={sw.id}>
                    <td className="px-4 py-2.5 font-medium">{sw.name}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-500">{sw.publisher || '—'}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">{sw.version || '—'}</td>
                    <td className="px-4 py-2.5 text-xs">{sw.installDate || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {activeTab === 'changes' && (
        changesQuery.isLoading ? <LoadingState /> :
        (changesQuery.data?.length ?? 0) === 0 ? (
          <EmptyState title="Nenhuma alteração de hardware" description="Nenhuma divergência entre o inventário oficial e o detectado foi registrada." />
        ) : (
          <div className="iw-card overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
                <tr>
                  <th className="px-4 py-3">Componente</th>
                  <th className="px-4 py-3">Tipo</th>
                  <th className="px-4 py-3">Antes → Depois</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Detectada em</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {changesQuery.data!.map((ch) => (
                  <tr key={ch.id}>
                    <td className="px-4 py-2.5 font-medium">{ch.componentName}</td>
                    <td className="px-4 py-2.5 text-xs">{HARDWARE_CHANGE_TYPE_LABEL[ch.changeType] || ch.changeType}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">
                      {ch.previousValue || '—'} → {ch.currentValue || '—'}
                    </td>
                    <td className="px-4 py-2.5"><HardwareChangeStatusBadge status={ch.status} /></td>
                    <td className="px-4 py-2.5 text-xs">{formatDateTime(ch.detectedAtUtc)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {activeTab === 'maintenances' && (
        maintenancesQuery.isLoading ? <LoadingState /> :
        (maintenancesQuery.data?.length ?? 0) === 0 ? (
          <EmptyState title="Sem manutenções registradas" description="Nenhuma manutenção preventiva ou corretiva vinculada a este equipamento." />
        ) : (
          <div className="iw-card divide-y divide-slate-200 dark:divide-slate-800">
            {maintenancesQuery.data!.map((m) => (
              <div key={m.id} className="p-4">
                <div className="flex items-center justify-between">
                  <p className="font-semibold">{m.title}</p>
                  <span className="text-xs text-slate-500">{formatDate(m.completedAtUtc || m.scheduledForUtc || m.createdAtUtc)}</span>
                </div>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{m.description}</p>
                <p className="mt-1 text-[11px] text-slate-500">Responsável: {m.technicianName} · Status: {m.status}</p>
              </div>
            ))}
          </div>
        )
      )}

      {activeTab === 'warranty' && (
        <div className="iw-card flex flex-wrap items-center justify-between gap-6 p-6">
          <dl className="grid flex-1 grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div><dt className="text-xs text-slate-500">Nº Patrimônio</dt><dd className="mt-0.5 font-mono font-semibold">{device.assetTag || 'Não atribuído'}</dd></div>
            <div><dt className="text-xs text-slate-500">Nota Fiscal</dt><dd className="mt-0.5 font-mono">{device.invoiceNumber || '—'}</dd></div>
            <div><dt className="text-xs text-slate-500">Centro de Custo</dt><dd className="mt-0.5 font-mono">{device.costCenter || '—'}</dd></div>
            <div><dt className="text-xs text-slate-500">Vencimento da Garantia</dt><dd className="mt-0.5 font-medium">{formatDate(device.warrantyExpiresAtUtc)}</dd></div>
            <div><dt className="text-xs text-slate-500">Serial do Equipamento</dt><dd className="mt-0.5 font-mono">{device.serialNumber || '—'}</dd></div>
            <div><dt className="text-xs text-slate-500">Inventário Oficial</dt><dd className="mt-0.5">{device.inventoryApproved ? 'Aprovado' : 'Pendente de aprovação'}</dd></div>
          </dl>
          <div className="flex flex-col items-center gap-1.5">
            <QrCodeSvg value={`INFRAWATCH:${device.id}:${device.assetTag || device.hostname}`} size={116} />
            <span className="font-mono text-[10px] text-slate-500">{device.assetTag || device.hostname}</span>
          </div>
        </div>
      )}

      {activeTab === 'diagnostics' && (
        diagnosticsQuery.isLoading ? <LoadingState /> :
        (diagnosticsQuery.data?.length ?? 0) === 0 ? (
          <EmptyState title="Sem diagnósticos recebidos" description="O agente ainda não enviou relatório de autodiagnóstico." />
        ) : (
          <div className="iw-card p-5">
            {diagnosticsQuery.data!.map((diag) => (
              <dl key={diag.id} className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                <div><dt className="text-xs text-slate-500">Fila Offline SQLite</dt><dd className="mt-0.5 font-mono font-semibold">{diag.offlineQueueDepth} itens</dd></div>
                <div><dt className="text-xs text-slate-500">Sensores com Falha</dt><dd className="mt-0.5 font-mono font-semibold">{diag.failedSensorsCount}</dd></div>
                <div><dt className="text-xs text-slate-500">CPU do Agente</dt><dd className="mt-0.5 font-mono">{formatPercent(diag.agentCpuPercent)}</dd></div>
                <div><dt className="text-xs text-slate-500">RAM do Agente</dt><dd className="mt-0.5 font-mono">{diag.agentMemoryMb ? `${diag.agentMemoryMb.toFixed(1)} MB` : '—'}</dd></div>
              </dl>
            ))}
          </div>
        )
      )}

      {activeTab === 'settings' && (
        <div className="iw-card max-w-xl p-6">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Configuração de Coleta do Agente
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Ajuste o perfil de monitoramento e o intervalo de telemetria aplicado a este equipamento.
          </p>

          {saveMessage && (
            <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{saveMessage}</span>
            </div>
          )}

          <div className="mt-4 space-y-4">
            <div>
              <label className="iw-label">Perfil de Monitoramento</label>
              <select
                value={profile}
                onChange={(e) => setProfile(e.target.value as MonitoringProfile)}
                className="iw-input"
              >
                <option value="Eco">Eco (Baixo consumo)</option>
                <option value="Standard">Padrão (Corporativo)</option>
                <option value="Intensive">Intensivo (Diagnóstico)</option>
                <option value="Server">Servidor Crítico</option>
                <option value="Custom">Personalizado</option>
              </select>
            </div>
            <div>
              <label className="iw-label">Intervalo de Coleta (segundos)</label>
              <input
                type="number"
                min={5}
                max={3600}
                value={intervalSec}
                onChange={(e) => setIntervalSec(Number(e.target.value))}
                className="iw-input font-mono"
              />
            </div>
            <button
              type="button"
              disabled={updateConfigMutation.isPending}
              onClick={() => updateConfigMutation.mutate()}
              className="iw-btn-primary"
            >
              <Save className="h-4 w-4" />
              {updateConfigMutation.isPending ? 'Salvando...' : 'Salvar Configuração'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
