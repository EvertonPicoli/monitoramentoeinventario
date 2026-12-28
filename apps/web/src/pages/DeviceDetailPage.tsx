import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type * as echarts from 'echarts';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronUp,
  Cpu,
  DatabaseBackup,
  HardDrive,
  History,
  Loader2,
  MemoryStick,
  Monitor,
  Pencil,
  Save,
  Shield,
  Sparkles,
  Thermometer,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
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
  SemanticBadge,
  SensorAvailabilityBadge,
} from '@/components/ui/StatusBadge';
import { EChart } from '@/components/ui/EChart';
import { Modal } from '@/components/ui/Modal';
import { QrCodeSvg } from '@/components/ui/QrCodeSvg';
import { DiskHealthPanel } from '@/components/storage/DiskHealthPanel';
import { AgentIntervalsPanel } from '@/components/settings/AgentIntervalsPanel';
import { ProcessListPanel } from '@/components/processes/ProcessListPanel';
import {
  DevicePatchesSoftwareTab,
  DeviceScriptsTab,
  DeviceTerminalPowerTab,
} from '@/components/rmm/DeviceRmmTabs';
import { DeviceFileManagerPanel } from '@/components/DeviceFileManagerPanel';
import { DeviceTerminalPanel } from '@/components/DeviceTerminalPanel';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type {
  BackupJobItem,
  DeviceDetail,
  DeviceDetailEnvelope,
  DeviceEventItem,
  DiskHealthItem,
  EventAiAnalysisResult,
  HardwareChangeItem,
  HardwareComponentItem,
  MonitoringProfile,
  RemoteDeviceAvailability,
  RemoteSessionStatus,
  RemoteSessionSummary,
  SensorNode,
  SoftwareInventoryItem,
  TelemetryPoint,
  TimeRangePreset,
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
  { id: 'os', label: 'SO' },
  { id: 'users', label: 'Usuários' },
  { id: 'processes', label: 'Processos' },
  { id: 'services', label: 'Serviços' },
  { id: 'backups', label: 'Backups' },
  { id: 'security', label: 'Segurança' },
  { id: 'events', label: 'Eventos' },
  { id: 'inventory', label: 'Inventário' },
  { id: 'software', label: 'Software & Patches' },
  { id: 'changes', label: 'Alterações' },
  { id: 'maintenances', label: 'Manutenções' },
  { id: 'warranty', label: 'Garantia' },
  { id: 'diagnostics', label: 'Diagnóstico' },
  { id: 'settings', label: 'Configurações' },
  { id: 'terminal', label: 'Terminal & Energia' },
  { id: 'files', label: 'Arquivos' },
  { id: 'scripts', label: 'Scripts & Automações' },
] as const;

type DeviceTabId = (typeof DEVICE_TABS)[number]['id'];

const PERIODS: TimeRangePreset[] = ['15m', '1h', '6h', '24h', '7d', '30d', '90d'];

const REMOTE_STATUS_META: Record<
  RemoteSessionStatus,
  { label: string; className: string }
> = {
  Pending: {
    label: 'Conectando',
    className: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
  },
  Active: {
    label: 'Ativa',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  },
  Ended: {
    label: 'Encerrada',
    className: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
  Failed: {
    label: 'Falhou',
    className: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800',
  },
  Rejected: {
    label: 'Rejeitada',
    className: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  },
};

interface DiagnosticFindingDto {
  id: string;
  code?: string;
  title?: string;
  description?: string;
  recommendation?: string;
  severity?: string;
  detectedAtUtc?: string;
}

interface MaintenanceRecordDto {
  id: string;
  maintenanceType?: string;
  title: string;
  description?: string | null;
  performedBy?: string | null;
  performedAtUtc?: string | null;
  cost?: number | null;
  ticketReference?: string | null;
}

interface WarrantyRecordDto {
  id: string;
  provider: string;
  contractNumber?: string | null;
  invoiceNumber?: string | null;
  startDateUtc: string;
  endDateUtc: string;
  coverageDetails?: string | null;
}

export function DeviceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { hasPermission, isClientPortal } = useAuth();
  const canRemoteConnect = hasPermission('remote.connect');
  const canManageDevices = hasPermission('devices.manage');
  const canManageSettings = canManageDevices || hasPermission('settings.manage');
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const visibleTabs = useMemo(
    () =>
      DEVICE_TABS.filter((tab) => {
        if (tab.id === 'settings' && !canManageSettings) return false;
        if ((tab.id === 'terminal' || tab.id === 'software' || tab.id === 'scripts') && isClientPortal) {
          return false;
        }
        return true;
      }),
    [canManageSettings, isClientPortal]
  );

  const [activeTab, setActiveTab] = useState<DeviceTabId>('overview');
  const [period, setPeriod] = useState<TimeRangePreset>('24h');
  const [profile, setProfile] = useState<MonitoringProfile>('Standard');
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [assetTagInput, setAssetTagInput] = useState('');
  const [assignedUserInput, setAssignedUserInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [inventorySubTab, setInventorySubTab] = useState<'detected' | 'official'>('detected');
  const [renameModalOpen, setRenameModalOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);

  const detailQuery = useQuery({
    queryKey: ['device-detail', id],
    queryFn: async (): Promise<DeviceDetailEnvelope> => {
      const raw = await api.get<DeviceDetailEnvelope | DeviceDetail>(`/api/v1/devices/${id}`);
      const envelope: DeviceDetailEnvelope =
        raw && typeof raw === 'object' && 'device' in raw && raw.device
          ? (raw as DeviceDetailEnvelope)
          : { device: raw as DeviceDetail };

      return envelope;
    },
    enabled: Boolean(id),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });

  const sensorsQuery = useQuery({
    queryKey: ['device-sensors', id],
    queryFn: async () => {
      const res = await api.get<SensorNode[] | { items: SensorNode[] }>(`/api/v1/devices/${id}/sensors`);
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: Boolean(id),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });

  const initializedDeviceIdRef = useRef<string | null>(null);
  useEffect(() => {
    const dev = detailQuery.data?.device;
    if (!dev || initializedDeviceIdRef.current === dev.id) return;
    initializedDeviceIdRef.current = dev.id;
    if (dev.monitoringProfile) setProfile(dev.monitoringProfile);
    setDisplayNameInput(dev.displayName ?? '');
    setAssetTagInput(dev.assetTag ?? '');
    setAssignedUserInput(dev.assignedUser ?? '');
    setNotesInput(dev.notes ?? '');
  }, [detailQuery.data?.device]);

  const sensors = sensorsQuery.data ?? [];

  const pickFreshestSensor = (predicate: (s: SensorNode) => boolean): SensorNode | undefined => {
    const candidates = sensors.filter(predicate);
    if (candidates.length === 0) return undefined;
    return [...candidates].sort((a, b) => {
      const aLive = a.lastAvailabilityState === 'Available' && a.lastNumericValue != null ? 1 : 0;
      const bLive = b.lastAvailabilityState === 'Available' && b.lastNumericValue != null ? 1 : 0;
      if (aLive !== bLive) return bLive - aLive;
      const aTime = a.lastCollectedAtUtc ? Date.parse(a.lastCollectedAtUtc) : 0;
      const bTime = b.lastCollectedAtUtc ? Date.parse(b.lastCollectedAtUtc) : 0;
      return bTime - aTime;
    })[0];
  };

  const cpuSensor = useMemo(
    () =>
      pickFreshestSensor((s) => s.category === 'Cpu' && (s.sensorType === 'Load' || s.sensorType === 'Percentage')) ||
      pickFreshestSensor((s) => s.category === 'Cpu'),
    [sensors]
  );
  const memorySensor = useMemo(
    () =>
      pickFreshestSensor((s) => s.category === 'Memory' && (s.sensorType === 'Load' || s.sensorType === 'Percentage')) ||
      pickFreshestSensor((s) => s.category === 'Memory'),
    [sensors]
  );
  const tempSensor = useMemo(
    () =>
      pickFreshestSensor((s) => (s.sensorType === 'Temperature' || s.category === 'Thermal') && s.lastNumericValue != null) ||
      pickFreshestSensor((s) => s.sensorType === 'Temperature' || s.category === 'Thermal'),
    [sensors]
  );
  const diskSensor = useMemo(
    () =>
      pickFreshestSensor((s) => /download speed/i.test(s.name) && (s.lastNumericValue ?? 0) > 0) ||
      pickFreshestSensor((s) => /ethernet.*download speed/i.test(s.name)) ||
      pickFreshestSensor((s) => /download speed/i.test(s.name)) ||
      pickFreshestSensor((s) => s.category === 'Network'),
    [sensors]
  );
  const netUploadSensor = useMemo(
    () =>
      pickFreshestSensor((s) => /upload speed/i.test(s.name) && (s.lastNumericValue ?? 0) > 0) ||
      pickFreshestSensor((s) => /ethernet.*upload speed/i.test(s.name)) ||
      pickFreshestSensor((s) => /upload speed/i.test(s.name)),
    [sensors]
  );
  const diskReadSensor = useMemo(
    () =>
      pickFreshestSensor((s) => /disk read throughput|read rate/i.test(s.name) && s.unit === 'B/s') ||
      pickFreshestSensor((s) => /total activity/i.test(s.name) && s.unit === '%'),
    [sensors]
  );
  const gpuUsageSensor = useMemo(
    () =>
      pickFreshestSensor((s) => /nvidia|rtx|radeon|amd/i.test(s.name) && /gpu core|d3d 3d/i.test(s.name) && s.unit === '%') ||
      pickFreshestSensor((s) => /gpu core|d3d 3d/i.test(s.name) && s.unit === '%') ||
      pickFreshestSensor((s) => s.category === 'Gpu' && s.unit === '%'),
    [sensors]
  );

  const cpuSeriesQuery = useQuery({
    queryKey: ['device-telemetry', id, 'cpu', cpuSensor?.id, period],
    queryFn: () =>
      api.get<TelemetryPoint[]>(`/api/v1/devices/${id}/timeseries`, {
        sensorId: cpuSensor?.id,
        period,
      }),
    enabled: Boolean(id) && Boolean(cpuSensor?.id),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });

  const memorySeriesQuery = useQuery({
    queryKey: ['device-telemetry', id, 'memory', memorySensor?.id, period],
    queryFn: () =>
      api.get<TelemetryPoint[]>(`/api/v1/devices/${id}/timeseries`, {
        sensorId: memorySensor?.id,
        period,
      }),
    enabled: Boolean(id) && Boolean(memorySensor?.id),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });

  const tempSeriesQuery = useQuery({
    queryKey: ['device-telemetry', id, 'temp', tempSensor?.id, period],
    queryFn: () =>
      api.get<TelemetryPoint[]>(`/api/v1/devices/${id}/timeseries`, {
        sensorId: tempSensor?.id,
        period,
      }),
    enabled: Boolean(id) && Boolean(tempSensor?.id),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });

  const diskSeriesQuery = useQuery({
    queryKey: ['device-telemetry', id, 'disk', diskSensor?.id, period],
    queryFn: () =>
      api.get<TelemetryPoint[]>(`/api/v1/devices/${id}/timeseries`, {
        sensorId: diskSensor?.id,
        period,
      }),
    enabled: Boolean(id) && Boolean(diskSensor?.id),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });

  const netUploadSeriesQuery = useQuery({
    queryKey: ['device-telemetry', id, 'net-upload', netUploadSensor?.id, period],
    queryFn: () =>
      api.get<TelemetryPoint[]>(`/api/v1/devices/${id}/timeseries`, {
        sensorId: netUploadSensor?.id,
        period,
      }),
    enabled: Boolean(id) && Boolean(netUploadSensor?.id),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });

  const diskReadSeriesQuery = useQuery({
    queryKey: ['device-telemetry', id, 'disk-read', diskReadSensor?.id, period],
    queryFn: () =>
      api.get<TelemetryPoint[]>(`/api/v1/devices/${id}/timeseries`, {
        sensorId: diskReadSensor?.id,
        period,
      }),
    enabled: Boolean(id) && Boolean(diskReadSensor?.id),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });

  const gpuUsageSeriesQuery = useQuery({
    queryKey: ['device-telemetry', id, 'gpu-usage', gpuUsageSensor?.id, period],
    queryFn: () =>
      api.get<TelemetryPoint[]>(`/api/v1/devices/${id}/timeseries`, {
        sensorId: gpuUsageSensor?.id,
        period,
      }),
    enabled: Boolean(id) && Boolean(gpuUsageSensor?.id),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });

  const detectedInventoryQuery = useQuery({
    queryKey: ['device-inventory-detected', id],
    queryFn: async () => {
      const res = await api.get<{ snapshot?: unknown; components?: HardwareComponentItem[] }>(
        `/api/v1/inventory/devices/${id}/detected`
      );
      return res?.components ?? [];
    },
    enabled: Boolean(id),
  });

  const officialInventoryQuery = useQuery({
    queryKey: ['device-inventory-official', id],
    queryFn: async () => {
      const res = await api.get<{ approved?: boolean; components?: HardwareComponentItem[] }>(
        `/api/v1/inventory/devices/${id}/official`
      );
      return { approved: Boolean(res?.approved), components: res?.components ?? [] };
    },
    enabled: Boolean(id),
  });

  const softwareQuery = useQuery({
    queryKey: ['device-software', id],
    queryFn: async () => {
      const res = await api.get<{ items?: SoftwareInventoryItem[] } | SoftwareInventoryItem[]>(
        `/api/v1/inventory/devices/${id}/software`
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: Boolean(id) && activeTab === 'software',
  });

  const localUsersQuery = useQuery({
    queryKey: ['device-local-users', id],
    queryFn: async () => {
      const res = await api.get<
        Array<{
          id?: string;
          username?: string;
          userName?: string;
          fullName?: string | null;
          description?: string | null;
          isAdmin?: boolean;
          isEnabled?: boolean;
          isDeleted?: boolean;
          passwordRequired?: boolean | null;
          sid?: string | null;
          lastSeenAtUtc?: string | null;
          collectedAtUtc?: string | null;
          deletedAtUtc?: string | null;
        }>
      >(`/api/v1/devices/${id}/local-users`);
      return Array.isArray(res) ? res : [];
    },
    enabled: Boolean(id) && activeTab === 'users',
  });

  const serverRolesQuery = useQuery({
    queryKey: ['device-server-roles', id],
    queryFn: async () => {
      const res = await api.get<Array<{ id: string; roleName: string; status?: string; details?: string }>>(
        `/api/v1/devices/${id}/server-roles`
      );
      return Array.isArray(res) ? res : [];
    },
    enabled: Boolean(id) && activeTab === 'services',
  });

  const eventsQuery = useQuery({
    queryKey: ['device-events', id],
    queryFn: async () => {
      const res = await api.get<DeviceEventItem[]>(`/api/v1/devices/${id}/events`);
      return Array.isArray(res) ? res : [];
    },
    enabled: Boolean(id) && activeTab === 'events',
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const [eventAiResults, setEventAiResults] = useState<Record<string, EventAiAnalysisResult>>({});
  const [eventAiLoading, setEventAiLoading] = useState<Record<string, boolean>>({});
  const [eventAiErrors, setEventAiErrors] = useState<Record<string, string>>({});
  const [eventAiExpanded, setEventAiExpanded] = useState<Record<string, boolean>>({});

  const handleAnalyzeEventWithAi = async (eventId: string) => {
    if (eventAiLoading[eventId]) return;
    setEventAiLoading((prev) => ({ ...prev, [eventId]: true }));
    setEventAiErrors((prev) => {
      const next = { ...prev };
      delete next[eventId];
      return next;
    });
    setEventAiExpanded((prev) => ({ ...prev, [eventId]: true }));
    try {
      const res = await api.post<EventAiAnalysisResult>(`/api/v1/events/${eventId}/analyze-ai`);
      setEventAiResults((prev) => ({ ...prev, [eventId]: res }));
    } catch (err) {
      setEventAiErrors((prev) => ({
        ...prev,
        [eventId]: err instanceof ApiError ? err.message : 'Não foi possível analisar o evento com IA.',
      }));
    } finally {
      setEventAiLoading((prev) => ({ ...prev, [eventId]: false }));
    }
  };

  const changesQuery = useQuery({
    queryKey: ['device-changes', id],
    queryFn: async () => {
      const res = await api.get<HardwareChangeItem[] | { items: HardwareChangeItem[] }>('/api/v1/changes', {
        deviceId: id,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: Boolean(id) && activeTab === 'changes',
  });

  const maintenancesQuery = useQuery({
    queryKey: ['device-maintenances', id],
    queryFn: async () => {
      const res = await api.get<{ records?: MaintenanceRecordDto[] } | MaintenanceRecordDto[]>(
        `/api/v1/devices/${id}/maintenance`
      );
      return Array.isArray(res) ? res : res?.records ?? [];
    },
    enabled: Boolean(id) && activeTab === 'maintenances',
  });

  const warrantiesQuery = useQuery({
    queryKey: ['device-warranties', id],
    queryFn: async () => {
      const res = await api.get<WarrantyRecordDto[]>(`/api/v1/devices/${id}/warranties`);
      return Array.isArray(res) ? res : [];
    },
    enabled: Boolean(id) && activeTab === 'warranty',
  });

  const diagnosticsQuery = useQuery({
    queryKey: ['device-diagnostics', id],
    queryFn: async () => {
      const res = await api.get<DiagnosticFindingDto[]>(`/api/v1/devices/${id}/diagnostics`);
      return Array.isArray(res) ? res : [];
    },
    enabled: Boolean(id) && activeTab === 'diagnostics',
  });

  const diskHealthQuery = useQuery({
    queryKey: ['device-disk-health', id],
    queryFn: async (): Promise<DiskHealthItem[]> => {
      const res = await api.get<
        DiskHealthItem[] | { items?: DiskHealthItem[]; disks?: DiskHealthItem[] }
      >(`/api/v1/devices/${id}/disk-health`);
      if (Array.isArray(res)) return res;
      return res?.items ?? res?.disks ?? [];
    },
    enabled: Boolean(id) && activeTab === 'storage',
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
    enabled: Boolean(id) && canRemoteConnect,
    refetchInterval: 15_000,
  });

  const remoteSessionsQuery = useQuery({
    queryKey: ['device-remote-sessions', id],
    queryFn: async (): Promise<RemoteSessionSummary[]> => {
      try {
        const res = await api.get<RemoteSessionSummary[] | { items?: RemoteSessionSummary[] }>(
          '/api/v1/remote/sessions',
          { deviceId: id }
        );
        return Array.isArray(res) ? res : res?.items ?? [];
      } catch {
        return [];
      }
    },
    enabled: Boolean(id) && canRemoteConnect,
    refetchInterval: 30_000,
  });

  const isRemoteReady = useMemo(() => {
    if (!id) return false;
    return (remoteOnlineQuery.data ?? []).some(
      (item) => item.deviceId.toLowerCase() === id.toLowerCase() && item.isRemoteOnline !== false
    );
  }, [id, remoteOnlineQuery.data]);

  const updateConfigMutation = useMutation({
    mutationFn: () =>
      api.patch(`/api/v1/devices/${id}`, {
        displayName: displayNameInput.trim(),
        monitoringProfile: profile,
        assetTag: assetTagInput.trim() || undefined,
        assignedUser: assignedUserInput.trim() || undefined,
        notes: notesInput.trim() || undefined,
      }),
    onSuccess: () => {
      setSaveMessage('Configurações do equipamento salvas com sucesso.');
      void queryClient.invalidateQueries({ queryKey: ['device-detail', id] });
      void queryClient.invalidateQueries({ queryKey: ['devices'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => {
      setSaveMessage(err instanceof ApiError ? err.message : 'Erro ao atualizar configuração.');
    },
  });

  const renameMutation = useMutation({
    mutationFn: (nextDisplayName: string) =>
      api.patch(`/api/v1/devices/${id}`, {
        displayName: nextDisplayName.trim(),
      }),
    onSuccess: (_data, nextDisplayName) => {
      setDisplayNameInput(nextDisplayName.trim());
      setRenameModalOpen(false);
      setRenameError(null);
      void queryClient.invalidateQueries({ queryKey: ['device-detail', id] });
      void queryClient.invalidateQueries({ queryKey: ['devices'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => {
      setRenameError(err instanceof ApiError ? err.message : 'Erro ao renomear equipamento.');
    },
  });

  const formatTimeOnly = (iso?: string | null): string => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  };

  const buildTimeSeriesOption = (
    title: string,
    points: TelemetryPoint[],
    unit: string,
    color: string
  ): echarts.EChartsOption => ({
    tooltip: {
      trigger: 'axis',
      formatter: (params: unknown) => {
        const list = Array.isArray(params) ? params : [params];
        const first = list[0] as { dataIndex?: number; value?: number | null; marker?: string } | undefined;
        const idx = first?.dataIndex ?? -1;
        const pt = idx >= 0 ? points[idx] : undefined;
        const val = first?.value != null ? `${Number(first.value).toFixed(1)} ${unit}` : '—';
        const fullDate = pt ? formatDateTime(pt.timestampUtc) : '';
        return `${fullDate}<br/>${first?.marker ?? ''}${title}: <b>${val}</b>`;
      },
    },
    dataZoom: [{ type: 'inside' }, { type: 'slider', height: 18, bottom: 4 }],
    grid: { left: 16, right: 20, top: 28, bottom: 42, containLabel: true },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: points.map((p) => formatTimeOnly(p.timestampUtc)),
      axisLabel: {
        showMinLabel: true,
        showMaxLabel: true,
        hideOverlap: true,
      },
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
        data: points.map((p) => p.value ?? (p as TelemetryPoint & { avgValue?: number | null }).avgValue ?? null),
      },
    ],
  });

  const cpuPoints = cpuSeriesQuery.data ?? [];
  const memoryPoints = memorySeriesQuery.data ?? [];
  const tempPoints = tempSeriesQuery.data ?? [];
  const diskPoints = diskSeriesQuery.data ?? [];
  const netUploadPoints = netUploadSeriesQuery.data ?? [];
  const diskReadPoints = diskReadSeriesQuery.data ?? [];
  const gpuUsagePoints = gpuUsageSeriesQuery.data ?? [];

  const toMBps = (bytesPerSec?: number | null): number | null =>
    bytesPerSec == null ? null : Number((bytesPerSec / (1024 * 1024)).toFixed(1));

  const diskReadDisplayPoints = useMemo<TelemetryPoint[]>(() => {
    if (diskReadSensor?.unit !== 'B/s') return diskReadPoints;
    return diskReadPoints.map((p) => ({
      ...p,
      value: toMBps(p.value ?? (p as TelemetryPoint & { avgValue?: number | null }).avgValue ?? null),
    }));
  }, [diskReadPoints, diskReadSensor?.unit]);

  const toMbps = (bytesPerSec?: number | null): number | null =>
    bytesPerSec == null ? null : Number(((bytesPerSec * 8) / 1_000_000).toFixed(2));

  const networkThroughputOption = useMemo<echarts.EChartsOption>(() => {
    const basePoints = diskPoints.length >= netUploadPoints.length ? diskPoints : netUploadPoints;
    const dlData = diskPoints.map((p) => toMbps(p.value ?? (p as TelemetryPoint & { avgValue?: number | null }).avgValue ?? null));
    const ulData = netUploadPoints.map((p) => toMbps(p.value ?? (p as TelemetryPoint & { avgValue?: number | null }).avgValue ?? null));

    return {
      tooltip: {
        trigger: 'axis',
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const first = list[0] as { dataIndex?: number } | undefined;
          const idx = first?.dataIndex ?? -1;
          const pt = idx >= 0 ? basePoints[idx] : undefined;
          const fullDate = pt ? formatDateTime(pt.timestampUtc) : '';
          const lines = list.map((item) => {
            const it = item as { seriesName?: string; value?: number | null; marker?: string };
            const v = it.value != null ? `${Number(it.value).toFixed(2)} Mbps` : '—';
            return `${it.marker ?? ''}${it.seriesName}: <b>${v}</b>`;
          });
          return [fullDate, ...lines].join('<br/>');
        },
      },
      legend: { top: 0, right: 8, textStyle: { fontSize: 11 } },
      dataZoom: [{ type: 'inside' }, { type: 'slider', height: 18, bottom: 4 }],
      grid: { left: 16, right: 20, top: 32, bottom: 42, containLabel: true },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: basePoints.map((p) => formatTimeOnly(p.timestampUtc)),
        axisLabel: { showMinLabel: true, showMaxLabel: true, hideOverlap: true },
      },
      yAxis: {
        type: 'value',
        axisLabel: { formatter: '{value} Mbps' },
      },
      series: [
        {
          name: 'Download',
          type: 'line',
          smooth: false,
          showSymbol: false,
          lineStyle: { width: 2, color: '#e11d48' },
          itemStyle: { color: '#e11d48' },
          areaStyle: { opacity: 0.14, color: '#e11d48' },
          data: dlData,
        },
        {
          name: 'Upload',
          type: 'line',
          smooth: false,
          showSymbol: false,
          lineStyle: { width: 1.5, type: 'dashed', color: '#be123c' },
          itemStyle: { color: '#be123c' },
          data: ulData,
        },
      ],
    };
  }, [diskPoints, netUploadPoints]);

  const filteredSensorsByTab = useMemo(() => {
    const map: Partial<Record<DeviceTabId, string[]>> = {
      cpu: ['Cpu'],
      memory: ['Memory'],
      motherboard: ['Motherboard'],
      gpu: ['Gpu'],
      storage: ['Storage'],
      network: ['Network'],
      fans: ['Cooling', 'Thermal'],
    };
    const cats = map[activeTab];
    if (!cats) return sensors;
    return sensors.filter((s) => cats.includes(String(s.category)));
  }, [activeTab, sensors]);

  if (detailQuery.isLoading) return <LoadingState message="Carregando detalhes do equipamento..." />;
  if (detailQuery.isError || !detailQuery.data) {
    return <ErrorState error={detailQuery.error} onRetry={() => void detailQuery.refetch()} />;
  }

  const envelope = detailQuery.data;
  const device = envelope.device ?? (envelope as unknown as DeviceDetail);
  if (!device) {
    return <LoadingState message="Carregando detalhes do equipamento..." />;
  }
  const agent = envelope.agent;
  const posture = envelope.latestSecurityPosture;
  const healthScore =
    envelope.latestHealth?.overallScore ??
    envelope.latestHealth?.operationalScore ??
    device.lastHealthScore ??
    device.healthScore ??
    null;
  const cpuUsage = device.lastCpuUsagePercent ?? device.cpuUsagePercent;
  const memoryUsage = device.lastMemoryUsagePercent ?? device.memoryUsagePercent;
  const diskUsage = device.lastHighestDiskUsagePercent ?? device.diskUsagePercent;
  const lastSeen = device.lastSeenAtUtc ?? device.lastSeenUtc;
  const ipAddress = device.primaryIpAddress ?? device.ipAddress;
  const companyLabel = device.company?.name || device.companyName || 'Empresa';
  const siteLabel = device.site?.name || device.siteName;
  const agentVersion = agent?.agentVersion || device.agentVersion;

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
              <th className="px-4 py-3 font-semibold">Caminho / Categoria</th>
              <th className="px-4 py-3 font-semibold">Sensor</th>
              <th className="px-4 py-3 font-semibold">Leitura Atual</th>
              <th className="px-4 py-3 font-semibold">Limites (A / C)</th>
              <th className="px-4 py-3 font-semibold">Disponibilidade</th>
              <th className="px-4 py-3 font-semibold">Coletado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {list.map((s) => {
              const val = s.lastNumericValue ?? s.currentValue;
              const txt = s.lastTextValue ?? s.stringValue;
              const avail = s.lastAvailabilityState ?? s.availability ?? 'Unavailable';
              return (
                <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">
                    {s.hardwarePath || s.componentName || s.category}
                  </td>
                  <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">{s.name}</td>
                  <td className="px-4 py-2.5 font-mono text-sm font-semibold tabular-nums">
                    {val !== null && val !== undefined
                      ? `${val.toFixed(1)} ${s.unit || ''}`.trim()
                      : txt || 'Indisponível'}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-500 tabular-nums">
                    {s.warningThreshold != null ? s.warningThreshold.toFixed(1) : '—'} /{' '}
                    {s.criticalThreshold != null ? s.criticalThreshold.toFixed(1) : '—'}
                  </td>
                  <td className="px-4 py-2.5">
                    <SensorAvailabilityBadge state={avail} />
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">
                    {formatRelativeTime(s.lastCollectedAtUtc)}
                  </td>
                </tr>
              );
            })}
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
                <h1
                  className={cn(
                    'text-xl font-bold text-slate-900 dark:text-white',
                    !device.displayName?.trim() && 'font-mono'
                  )}
                >
                  {device.displayName?.trim() || device.hostname}
                </h1>
                {canManageDevices && (
                  <button
                    type="button"
                    onClick={() => {
                      setRenameValue(device.displayName ?? '');
                      setRenameError(null);
                      setRenameModalOpen(true);
                    }}
                    title="Editar nome de identificação"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-brand-600 dark:hover:text-brand-300"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Renomear</span>
                  </button>
                )}
                <DeviceStatusBadge status={device.status} />
                <span
                  className={cn(
                    'rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-xs font-bold dark:border-slate-700 dark:bg-slate-800',
                    healthScoreColor(healthScore ?? 100)
                  )}
                >
                  Saúde {healthScore != null ? `${healthScore}/100` : '—'}
                </span>
              </div>
              {device.displayName?.trim() && (
                <div className="mt-1">
                  <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300">
                    Hostname: {device.hostname}
                  </span>
                </div>
              )}
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {companyLabel} {siteLabel ? `· ${siteLabel}` : ''}{' '}
                {device.operatingSystem ? `· ${device.operatingSystem}` : ''}{' '}
                {ipAddress ? `· IP ${ipAddress}` : ''}
              </p>
            </div>
          </div>

          {/* Remote Connect + Period Selector */}
          <div className="flex flex-wrap items-center gap-3">
            {canRemoteConnect && (
              <button
                type="button"
                onClick={() => window.open(`/devices/${device.id}/remote`, '_blank', 'noopener,noreferrer')}
                className={cn(
                  'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition focus:outline-none focus:ring-2',
                  isRemoteReady
                    ? 'bg-emerald-600 text-white shadow-sm hover:bg-emerald-700 focus:ring-emerald-500/30'
                    : 'bg-brand-600 text-white shadow-sm hover:bg-brand-700 focus:ring-brand-500/30'
                )}
              >
                <Monitor className="h-4 w-4" />
                <span>Conectar (Acesso Remoto)</span>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide',
                    isRemoteReady
                      ? 'bg-emerald-500/30 text-white'
                      : 'bg-white/15 text-white/90'
                  )}
                >
                  {isRemoteReady && (
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-200 animate-pulse" />
                  )}
                  {isRemoteReady ? 'Pronto' : 'Offline'}
                </span>
              </button>
            )}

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
        </div>

        {/* Quick Metrics Strip */}
        {(() => {
          const hw = detectedInventoryQuery.data ?? [];
          const cpuHw = hw.find((c) => c.category === 'Cpu');
          const memModules = hw.filter((c) => c.category === 'MemoryModule' || String(c.category) === 'Memory');
          const totalRamBytes = memModules.reduce((acc, m) => acc + (m.capacityBytes ?? 0), 0);
          const diskHw = hw.find((c) => c.category === 'StorageDrive' || String(c.category) === 'Storage');
          const cpuSpeedLabel = cpuHw?.speedMhz
            ? `${(cpuHw.speedMhz / 1000).toFixed(2).replace(/\.00$/, '')} GHz`
            : null;
          const cpuSubtitle = [cpuHw?.model || cpuHw?.name, cpuSpeedLabel].filter(Boolean).join(' · ');
          const memSubtitle = totalRamBytes > 0 ? `${formatBytes(totalRamBytes)} instalados` : null;
          const diskSubtitle = [
            diskHw?.model || diskHw?.name,
            diskHw?.capacityBytes ? formatBytes(diskHw.capacityBytes) : null,
          ].filter(Boolean).join(' · ');

          return (
            <div className="mt-5 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 dark:border-slate-800 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                <p className="flex items-center gap-1 text-[11px] text-slate-500">
                  <Cpu className="h-3.5 w-3.5" /> CPU
                </p>
                <p className="mt-1 font-mono text-base font-bold tabular-nums">{formatPercent(cpuUsage)}</p>
                {cpuSubtitle && (
                  <p className="mt-0.5 truncate text-[10px] text-slate-500 dark:text-slate-400" title={cpuSubtitle}>
                    {cpuSubtitle}
                  </p>
                )}
              </div>
              <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                <p className="flex items-center gap-1 text-[11px] text-slate-500">
                  <MemoryStick className="h-3.5 w-3.5" /> Memória
                </p>
                <p className="mt-1 font-mono text-base font-bold tabular-nums">{formatPercent(memoryUsage)}</p>
                {memSubtitle && (
                  <p className="mt-0.5 truncate text-[10px] text-slate-500 dark:text-slate-400" title={memSubtitle}>
                    {memSubtitle}
                  </p>
                )}
              </div>
              <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                <p className="flex items-center gap-1 text-[11px] text-slate-500">
                  <Thermometer className="h-3.5 w-3.5" /> Temp. Máx
                </p>
                <p className="mt-1 font-mono text-base font-bold tabular-nums">
                  {formatTemp(device.maxTemperatureC ?? tempSensor?.lastNumericValue)}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                <p className="flex items-center gap-1 text-[11px] text-slate-500">
                  <HardDrive className="h-3.5 w-3.5" /> Disco
                </p>
                <p className="mt-1 font-mono text-base font-bold tabular-nums">{formatPercent(diskUsage)}</p>
                {diskSubtitle && (
                  <p className="mt-0.5 truncate text-[10px] text-slate-500 dark:text-slate-400" title={diskSubtitle}>
                    {diskSubtitle}
                  </p>
                )}
              </div>
              <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                <p className="text-[11px] text-slate-500">Alertas Abertos</p>
                <p className="mt-1 font-mono text-base font-bold tabular-nums">
                  {envelope.openAlertsCount ?? device.openAlertsCount ?? 0}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                <p className="text-[11px] text-slate-500">Agente</p>
                <p className="mt-1 font-mono text-base font-bold">{agentVersion || '—'}</p>
              </div>
            </div>
          );
        })()}
      </div>

      {/* Organized Tabs */}
      <div className="iw-card overflow-x-auto px-2 py-2">
        <div className="flex min-w-max items-center gap-1" role="tablist">
          {visibleTabs.map((tab) => (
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
                <EChart option={buildTimeSeriesOption('CPU', cpuPoints, cpuSensor?.unit || '%', '#2563eb')} height={250} />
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
                <EChart option={buildTimeSeriesOption('Memória', memoryPoints, memorySensor?.unit || '%', '#10b981')} height={250} />
              ) : (
                <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">
                  Sem leituras de memória no período selecionado.
                </div>
              )}
            </div>
            <div className="iw-card p-5">
              <h2 className="mb-2 text-sm font-semibold text-slate-900 dark:text-white">
                Temperatura ({period})
              </h2>
              {tempPoints.length > 0 ? (
                <EChart option={buildTimeSeriesOption('Temperatura', tempPoints, tempSensor?.unit || '°C', '#f97316')} height={250} />
              ) : (
                <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">
                  Sem leituras térmicas no período selecionado.
                </div>
              )}
            </div>
            <div className="iw-card p-5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Taxa de Transferência de Rede ({period})
                </h2>
                <span className="font-mono text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                  ↓ {toMbps(diskSensor?.lastNumericValue)?.toFixed(2) ?? '0.00'} Mbps · ↑ {toMbps(netUploadSensor?.lastNumericValue)?.toFixed(2) ?? '0.00'} Mbps
                </span>
              </div>
              {diskPoints.length > 0 || netUploadPoints.length > 0 ? (
                <EChart option={networkThroughputOption} height={250} />
              ) : (
                <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">
                  Sem leituras de disco ou rede no período selecionado.
                </div>
              )}
            </div>

            <div className="iw-card p-5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Leitura de Disco ({period})
                </h2>
                <span className="font-mono text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                  {diskReadSensor?.unit === 'B/s'
                    ? `${toMBps(diskReadSensor?.lastNumericValue)?.toFixed(1) ?? '0.0'} MB/s`
                    : `${formatPercent(diskReadSensor?.lastNumericValue)}`}
                </span>
              </div>
              {diskReadDisplayPoints.length > 0 ? (
                <EChart
                  option={buildTimeSeriesOption(
                    diskReadSensor?.name || 'Leitura de Disco',
                    diskReadDisplayPoints,
                    diskReadSensor?.unit === 'B/s' ? 'MB/s' : diskReadSensor?.unit || '%',
                    '#6366f1'
                  )}
                  height={250}
                />
              ) : (
                <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">
                  Sem leituras de disco no período selecionado.
                </div>
              )}
            </div>

            <div className="iw-card p-5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Uso da GPU ({period})
                </h2>
                <span className="font-mono text-[11px] font-semibold text-violet-600 dark:text-violet-400">
                  {formatPercent(gpuUsageSensor?.lastNumericValue)}
                </span>
              </div>
              {gpuUsagePoints.length > 0 ? (
                <EChart
                  option={buildTimeSeriesOption(
                    gpuUsageSensor?.name || 'Uso da GPU',
                    gpuUsagePoints,
                    '%',
                    '#8b5cf6'
                  )}
                  height={250}
                />
              ) : (
                <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">
                  Sem leituras de GPU no período selecionado.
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
                <dt className="text-xs text-slate-500">Usuário Logado / Responsável</dt>
                <dd className="mt-0.5 text-xs">{device.assignedUser || device.loggedInUser || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Patrimônio</dt>
                <dd className="mt-0.5 font-mono text-xs">{device.assetTag || 'Não atribuído'}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Última Comunicação</dt>
                <dd className="mt-0.5 text-xs">{formatDateTime(lastSeen)}</dd>
              </div>
            </dl>
          </div>

          {/* Últimas Sessões de Acesso Remoto */}
          {canRemoteConnect && (
            <div className="iw-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <History className="h-4 w-4 text-brand-600 dark:text-brand-400" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Últimas Sessões de Acesso Remoto
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => window.open(`/devices/${device.id}/remote`, '_blank', 'noopener,noreferrer')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-brand-600 dark:hover:text-brand-300"
                >
                  <Monitor className="h-3.5 w-3.5" />
                  Abrir Console Remoto
                </button>
              </div>

              {remoteSessionsQuery.isLoading ? (
                <div className="p-5 text-xs text-slate-500">Carregando histórico de sessões remotas...</div>
              ) : (remoteSessionsQuery.data?.length ?? 0) === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  Nenhuma sessão de acesso remoto registrada para este equipamento até o momento.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">Operador</th>
                        <th className="px-4 py-2.5 font-semibold">Status</th>
                        <th className="px-4 py-2.5 font-semibold">Início</th>
                        <th className="px-4 py-2.5 font-semibold">Término</th>
                        <th className="px-4 py-2.5 font-semibold">IP Origem</th>
                        <th className="px-4 py-2.5 font-semibold">Frames / Eventos</th>
                        <th className="px-4 py-2.5 font-semibold">Motivo</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {remoteSessionsQuery.data!.slice(0, 10).map((session) => {
                        const statusMeta = REMOTE_STATUS_META[session.status] ?? REMOTE_STATUS_META.Ended;
                        return (
                          <tr key={session.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="px-4 py-2.5 text-xs font-medium text-slate-900 dark:text-slate-100">
                              {session.initiatedByUserName || 'Operador'}
                            </td>
                            <td className="px-4 py-2.5">
                              <span
                                className={cn(
                                  'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                                  statusMeta.className
                                )}
                              >
                                {statusMeta.label}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-xs whitespace-nowrap text-slate-600 dark:text-slate-400">
                              {formatDateTime(session.startedAtUtc)}
                            </td>
                            <td className="px-4 py-2.5 text-xs whitespace-nowrap text-slate-600 dark:text-slate-400">
                              {session.endedAtUtc ? formatDateTime(session.endedAtUtc) : '—'}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-xs text-slate-500">
                              {session.clientIpAddress || '—'}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                              {(session.framesRelayed ?? 0).toLocaleString('pt-BR')} / {(session.inputEventsRelayed ?? 0).toLocaleString('pt-BR')}
                            </td>
                            <td className="px-4 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                              {session.endReason || '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {['cpu', 'memory', 'motherboard', 'gpu', 'storage', 'network', 'sensors', 'fans', 'power'].includes(activeTab) && (
        <div className="space-y-4">
          {activeTab === 'cpu' && cpuPoints.length > 0 && (
            <div className="iw-card p-5">
              <h2 className="mb-2 text-sm font-semibold">Série Temporal — CPU ({period})</h2>
              <EChart option={buildTimeSeriesOption('CPU', cpuPoints, cpuSensor?.unit || '%', '#2563eb')} height={260} />
            </div>
          )}
          {activeTab === 'memory' && memoryPoints.length > 0 && (
            <div className="iw-card p-5">
              <h2 className="mb-2 text-sm font-semibold">Série Temporal — Memória ({period})</h2>
              <EChart option={buildTimeSeriesOption('Memória', memoryPoints, memorySensor?.unit || '%', '#10b981')} height={260} />
            </div>
          )}
          {activeTab === 'storage' && (
            <DiskHealthPanel
              disks={diskHealthQuery.data ?? []}
              isLoading={diskHealthQuery.isLoading}
              isError={diskHealthQuery.isError}
              onRetry={() => void diskHealthQuery.refetch()}
            />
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
            <div><dt className="text-xs text-slate-500">Reinício Pendente</dt><dd className="mt-0.5 font-medium">{device.pendingReboot ? 'Sim' : 'Não'}</dd></div>
            <div><dt className="text-xs text-slate-500">Usuário Responsável</dt><dd className="mt-0.5">{device.assignedUser || device.loggedInUser || '—'}</dd></div>
          </dl>
        </div>
      )}

      {activeTab === 'users' && (
        localUsersQuery.isLoading ? (
          <LoadingState />
        ) : localUsersQuery.isError ? (
          <ErrorState
            error="Não foi possível carregar os usuários locais deste equipamento."
            onRetry={() => void localUsersQuery.refetch()}
          />
        ) : (() => {
          const users = localUsersQuery.data ?? [];
          if (users.length === 0) {
            return (
              <EmptyState
                title="Nenhum usuário local coletado"
                description="O agente v1.0.27 enviará os usuários locais no próximo ciclo de coleta."
              />
            );
          }

          const totalActive = users.filter((u) => !u.isDeleted && u.isEnabled !== false).length;
          const totalAdmins = users.filter((u) => !u.isDeleted && u.isAdmin).length;
          const totalDeleted = users.filter((u) => Boolean(u.isDeleted)).length;

          return (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="iw-card p-4">
                  <div className="text-xs text-slate-500">Total Ativos</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {totalActive}
                  </div>
                </div>
                <div className="iw-card p-4">
                  <div className="text-xs text-slate-500">Administradores</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                    {totalAdmins}
                  </div>
                </div>
                <div className="iw-card p-4">
                  <div className="text-xs text-slate-500">Excluídos (Histórico)</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                    {totalDeleted}
                  </div>
                </div>
              </div>

              <div className="iw-card overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
                    <tr>
                      <th className="px-4 py-3">Usuário</th>
                      <th className="px-4 py-3">Nome Completo</th>
                      <th className="px-4 py-3">Perfil</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Senha Obrigatória</th>
                      <th className="px-4 py-3">SID</th>
                      <th className="px-4 py-3">Última Verificação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {users.map((u, idx) => {
                      const username = u.username || u.userName || '—';
                      const isDeleted = Boolean(u.isDeleted);
                      const isEnabled = !isDeleted && u.isEnabled !== false;
                      const lastSeen = u.lastSeenAtUtc || u.collectedAtUtc || u.deletedAtUtc;
                      const normalizeWinUser = (val?: string | null) =>
                        (val ?? '').trim().split('\\').pop()?.toLowerCase() ?? '';
                      const activeWinUser = normalizeWinUser(
                        device.loggedInUser || device.assignedUser
                      );
                      const isLoggedIn =
                        !isDeleted &&
                        Boolean(activeWinUser) &&
                        normalizeWinUser(username) === activeWinUser;
                      return (
                        <tr key={u.id || `${username}-${u.sid || idx}`}>
                          <td className="px-4 py-2.5 font-medium">
                            <div className="flex items-center gap-2">
                              <span
                                className={`relative inline-flex h-2.5 w-2.5 shrink-0 rounded-full ${
                                  isLoggedIn
                                    ? 'bg-emerald-500'
                                    : 'bg-slate-300 dark:bg-slate-600'
                                }`}
                                title={isLoggedIn ? 'Logado nesta máquina agora' : 'Não logado'}
                              >
                                {isLoggedIn && (
                                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                                )}
                              </span>
                              <span>{username}</span>
                              {isLoggedIn && (
                                <span className="inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                                  Logado
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                            {u.fullName || '—'}
                          </td>
                          <td className="px-4 py-2.5">
                            {u.isAdmin ? (
                              <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                Administrador
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                Padrão
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            {isDeleted ? (
                              <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
                                Excluído
                              </span>
                            ) : isEnabled ? (
                              <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                                Ativo
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                Desativado
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-xs">
                            {u.passwordRequired === null || u.passwordRequired === undefined
                              ? '—'
                              : u.passwordRequired
                                ? 'Sim'
                                : 'Não'}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs text-slate-500">
                            {u.sid || '—'}
                          </td>
                          <td className="px-4 py-2.5 text-xs whitespace-nowrap text-slate-500">
                            {lastSeen ? formatDateTime(lastSeen) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })()
      )}

      {activeTab === 'security' && (() => {
        const p = posture as (typeof posture & {
          antivirusProduct?: string | null;
          firewallDomainEnabled?: boolean | null;
          firewallPrivateEnabled?: boolean | null;
          firewallPublicEnabled?: boolean | null;
          bitLockerProtectionStatus?: string | null;
          pendingWindowsUpdatesCount?: number | null;
        }) | undefined;

        const avActive = p?.antivirusEnabled ?? (device.antivirusStatus ? /ativ|enabled|ok|prot/i.test(device.antivirusStatus) : undefined);
        const avName = p?.antivirusProduct || p?.antivirusName || device.antivirusStatus || 'Microsoft Defender Antivirus';

        const fwDomain = p?.firewallDomainEnabled;
        const fwPrivate = p?.firewallPrivateEnabled;
        const fwPublic = p?.firewallPublicEnabled;
        const hasFwProfiles = fwDomain != null || fwPrivate != null || fwPublic != null;
        const fwActive = hasFwProfiles
          ? Boolean(fwDomain) && Boolean(fwPrivate) && Boolean(fwPublic)
          : (p?.firewallEnabled ?? device.firewallEnabled);
        const fwProfilesLabel = hasFwProfiles
          ? `Domínio: ${fwDomain ? 'Ativo' : 'Off'} · Privado: ${fwPrivate ? 'Ativo' : 'Off'} · Público: ${fwPublic ? 'Ativo' : 'Off'}`
          : (fwActive == null ? 'Não reportado' : fwActive ? 'Proteção de rede ativa' : 'Firewall desativado!');

        const blActive = p?.bitLockerEnabled ?? (p?.bitLockerStatus ? /prot|ativ|on|encrypt/i.test(p.bitLockerStatus) : undefined);
        const blLabel = p?.bitLockerProtectionStatus || p?.bitLockerStatus || device.bitLockerStatus || (blActive ? 'Protegido' : 'Desativado');
        const sbActive = p?.secureBootEnabled ?? device.secureBootEnabled;
        const tpmLabel = p?.tpmVersion || device.tpmVersion || 'Não detectado';
        const pendingPatches = p?.pendingWindowsUpdatesCount ?? p?.pendingUpdatesCount ?? device.pendingUpdatesCount ?? 0;

        const checks = [
          { ok: avActive === true, known: avActive != null, weight: 35 },
          { ok: fwActive === true, known: fwActive != null, weight: 35 },
          { ok: blActive === true, known: blActive != null, weight: 10 },
          { ok: sbActive === true, known: sbActive != null, weight: 10 },
          { ok: tpmLabel !== 'Não detectado', known: true, weight: 10 },
        ];
        const knownWeight = checks.filter((c) => c.known).reduce((a, c) => a + c.weight, 0);
        const earnedWeight = checks.filter((c) => c.known && c.ok).reduce((a, c) => a + c.weight, 0);
        const secScore = knownWeight > 0 ? Math.round((earnedWeight / knownWeight) * 100) : 0;

        const overall =
          avActive === false || fwActive === false
            ? { label: 'Crítico — Ação Necessária', cls: 'border-red-300 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200', badge: 'bg-red-600 text-white' }
            : secScore >= 80
              ? { label: 'Protegido', cls: 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200', badge: 'bg-emerald-600 text-white' }
              : { label: 'Atenção', cls: 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200', badge: 'bg-amber-600 text-white' };

        const statusBadge = (val: boolean | undefined | null, trueText = 'Ativo', falseText = 'Desativado') => {
          if (val == null) return <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">Não reportado</span>;
          return val
            ? <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">{trueText}</span>
            : <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-950/60 dark:text-red-300">{falseText}</span>;
        };

        return (
          <div className="space-y-4">
            <div className={cn('flex flex-wrap items-center justify-between gap-4 rounded-xl border p-5', overall.cls)}>
              <div className="flex items-center gap-3">
                <div className={cn('flex h-11 w-11 items-center justify-center rounded-xl', overall.badge)}>
                  <Shield className="h-6 w-6" />
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide opacity-80">Status de Segurança Geral</p>
                  <h2 className="text-lg font-bold">{overall.label}</h2>
                </div>
              </div>
              <div className="text-right">
                <p className="text-xs opacity-80">Pontuação de Proteção</p>
                <p className="font-mono text-2xl font-bold tabular-nums">{secScore}/100</p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="iw-card p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-500">Antivírus / EDR</p>
                  {statusBadge(avActive)}
                </div>
                <p className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">
                  {avName}
                </p>
              </div>

              <div className="iw-card p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-500">Firewall do Windows</p>
                  {statusBadge(fwActive)}
                </div>
                <p className="mt-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  {fwProfilesLabel}
                </p>
              </div>

              <div className="iw-card p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-500">Criptografia BitLocker</p>
                  {statusBadge(blActive, 'Protegido', 'Desativado')}
                </div>
                <p className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">
                  {blLabel}
                </p>
              </div>

              <div className="iw-card p-4">
                <p className="text-xs font-medium text-slate-500">Módulo TPM</p>
                <p className="mt-2 font-mono text-sm font-semibold text-slate-900 dark:text-white">{tpmLabel}</p>
              </div>

              <div className="iw-card p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-500">Secure Boot</p>
                  {statusBadge(sbActive, 'Habilitado', 'Desabilitado')}
                </div>
                <p className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">
                  {sbActive == null ? 'Não reportado' : sbActive ? 'Inicialização segura ativa' : 'Desabilitado na BIOS'}
                </p>
              </div>

              <div className="iw-card p-4">
                <p className="text-xs font-medium text-slate-500">Patches Pendentes</p>
                <p className="mt-2 font-mono text-sm font-semibold text-slate-900 dark:text-white">{pendingPatches}</p>
              </div>
            </div>
          </div>
        );
      })()}

      {activeTab === 'processes' && <ProcessListPanel deviceId={device.id} />}

      {activeTab === 'services' && (
        serverRolesQuery.isLoading ? <LoadingState /> :
        (serverRolesQuery.data?.length ?? 0) === 0 ? (
          <EmptyState title="Nenhuma função/serviço coletado" description="Aguardando coleta de papéis de servidor e serviços Windows deste equipamento." />
        ) : (
          <div className="iw-card overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
                <tr>
                  <th className="px-4 py-3">Papel / Serviço</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3">Detalhes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {serverRolesQuery.data!.map((svc) => (
                  <tr key={svc.id}>
                    <td className="px-4 py-2.5 font-mono text-xs font-medium">{svc.roleName}</td>
                    <td className="px-4 py-2.5 text-xs">{svc.status || 'Ativo'}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-500">{svc.details || '—'}</td>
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
                  <th className="px-4 py-3 text-right">Análise IA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {eventsQuery.data!.map((ev) => {
                  const aiResult = eventAiResults[ev.id];
                  const aiLoading = Boolean(eventAiLoading[ev.id]);
                  const aiError = eventAiErrors[ev.id];
                  const isExpanded = Boolean(eventAiExpanded[ev.id]);

                  return (
                    <Fragment key={ev.id}>
                      <tr>
                        <td className="px-4 py-2.5 text-xs whitespace-nowrap">{formatDateTime(ev.occurredAtUtc)}</td>
                        <td className="px-4 py-2.5 text-xs font-semibold">{ev.level ?? ev.severity}</td>
                        <td className="px-4 py-2.5 font-mono text-xs">{ev.source}</td>
                        <td className="px-4 py-2.5 text-xs">{ev.message}</td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              if (aiResult && !isExpanded) {
                                setEventAiExpanded((prev) => ({ ...prev, [ev.id]: true }));
                              } else {
                                void handleAnalyzeEventWithAi(ev.id);
                              }
                            }}
                            disabled={aiLoading}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-100 disabled:opacity-60 dark:border-brand-800/80 dark:bg-brand-950/60 dark:text-brand-300 dark:hover:bg-brand-900/60"
                          >
                            {aiLoading ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                Analisando...
                              </>
                            ) : (
                              <>
                                <Sparkles className="h-3.5 w-3.5" />
                                {aiResult ? 'Reanalisar IA' : 'Analisar com IA'}
                              </>
                            )}
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (aiLoading || aiError || aiResult) && (
                        <tr className="bg-slate-50/70 dark:bg-slate-900/60">
                          <td colSpan={5} className="px-4 py-3.5">
                            {aiLoading && (
                              <div className="flex items-center gap-2.5 text-xs text-brand-700 dark:text-brand-300">
                                <Loader2 className="h-4 w-4 animate-spin" />
                                <span>Analisando evento com Inteligência Artificial para identificar causa raiz e passos de solução...</span>
                              </div>
                            )}

                            {!aiLoading && aiError && (
                              <div className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                                <div className="flex items-center gap-2">
                                  <AlertTriangle className="h-4 w-4 shrink-0" />
                                  <span>{aiError}</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setEventAiExpanded((prev) => ({ ...prev, [ev.id]: false }))}
                                  className="text-xs underline"
                                >
                                  Fechar
                                </button>
                              </div>
                            )}

                            {!aiLoading && aiResult && (
                              <div className="space-y-3 rounded-xl border border-brand-200/80 bg-white p-4 shadow-sm dark:border-brand-800/60 dark:bg-slate-950/80">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5 dark:border-slate-800">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <Sparkles className="h-4 w-4 text-brand-600 dark:text-brand-400" />
                                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                                      Diagnóstico e Solução (IA)
                                    </span>
                                    <span className="rounded-full border border-brand-200 bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700 dark:border-brand-800 dark:bg-brand-950/60 dark:text-brand-300">
                                      {aiResult.provider}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setEventAiExpanded((prev) => ({ ...prev, [ev.id]: false }))}
                                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                                  >
                                    <ChevronUp className="h-3.5 w-3.5" />
                                    Recolher
                                  </button>
                                </div>

                                <div className="grid gap-3 md:grid-cols-3">
                                  <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900/70">
                                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                      Resumo do Problema
                                    </p>
                                    <p className="mt-1 text-xs text-slate-800 dark:text-slate-200">{aiResult.summary}</p>
                                  </div>
                                  <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900/70">
                                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                      Causa Raiz Provável
                                    </p>
                                    <p className="mt-1 text-xs text-slate-800 dark:text-slate-200">{aiResult.probableRootCause}</p>
                                  </div>
                                  <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900/70">
                                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                      Impacto
                                    </p>
                                    <p className="mt-1 text-xs text-slate-800 dark:text-slate-200">{aiResult.impactAssessment}</p>
                                  </div>
                                </div>

                                {aiResult.resolutionSteps.length > 0 && (
                                  <div>
                                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                                      Como Resolver (Passo a Passo)
                                    </p>
                                    <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-xs text-slate-700 dark:text-slate-300">
                                      {aiResult.resolutionSteps.map((step, idx) => (
                                        <li key={idx}>{step}</li>
                                      ))}
                                    </ol>
                                  </div>
                                )}

                                {aiResult.preventionTips.length > 0 && (
                                  <div>
                                    <p className="text-xs font-semibold text-slate-900 dark:text-white">Prevenção</p>
                                    <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-slate-600 dark:text-slate-400">
                                      {aiResult.preventionTips.map((tip, idx) => (
                                        <li key={idx}>{tip}</li>
                                      ))}
                                    </ul>
                                  </div>
                                )}

                                {aiResult.notice && (
                                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                    <span>{aiResult.notice}</span>
                                    {!aiResult.usedExternalAi && (
                                      <button
                                        type="button"
                                        onClick={() => navigate('/settings')}
                                        className="font-semibold text-brand-600 hover:underline dark:text-brand-400"
                                      >
                                        Configurar IA →
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}

      {activeTab === 'inventory' && (
        <div className="space-y-4">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setInventorySubTab('detected')}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium',
                inventorySubTab === 'detected' ? 'bg-brand-600 text-white' : 'text-slate-600 dark:text-slate-300'
              )}
            >
              Detectado ({detectedInventoryQuery.data?.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setInventorySubTab('official')}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium',
                inventorySubTab === 'official' ? 'bg-brand-600 text-white' : 'text-slate-600 dark:text-slate-300'
              )}
            >
              Oficial Aprovado ({officialInventoryQuery.data?.components?.length ?? 0})
            </button>
          </div>

          {(inventorySubTab === 'detected' ? detectedInventoryQuery.isLoading : officialInventoryQuery.isLoading) ? (
            <LoadingState />
          ) : (() => {
            const list =
              inventorySubTab === 'detected'
                ? detectedInventoryQuery.data ?? []
                : officialInventoryQuery.data?.components ?? [];
            if (list.length === 0) {
              return (
                <EmptyState
                  title="Inventário de hardware vazio"
                  description={
                    inventorySubTab === 'official'
                      ? 'O inventário oficial deste equipamento ainda não foi aprovado.'
                      : 'Nenhum componente de hardware foi recebido ainda para este equipamento.'
                  }
                />
              );
            }
            return (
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
                    {list.map((c, idx) => (
                      <tr key={c.id || `${c.category}-${c.name}-${idx}`}>
                        <td className="px-4 py-2.5 text-xs">{COMPONENT_CATEGORY_LABEL[c.category] || c.category}</td>
                        <td className="px-4 py-2.5 font-medium">{c.name}</td>
                        <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">
                          {[c.manufacturer, c.model].filter(Boolean).join(' ') || '—'}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs">{c.serialNumber || '—'}</td>
                        <td className="px-4 py-2.5 text-xs">
                          {c.isManual ? 'Manual' : inventorySubTab === 'official' ? 'Oficial Aprovado' : 'Detectado'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </div>
      )}

      {activeTab === 'software' && (
        <div className="space-y-6">
          {!isClientPortal && (
            <DevicePatchesSoftwareTab deviceId={device.id} companyId={device.companyId} />
          )}

          {softwareQuery.isLoading ? <LoadingState /> :
          (softwareQuery.data?.length ?? 0) === 0 ? (
            <EmptyState title="Nenhum software coletado" description="Aguardando inventário de aplicativos instalados." />
          ) : (
            <div className="iw-card overflow-x-auto">
              <div className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Softwares Instalados ({softwareQuery.data!.length})
                </h3>
              </div>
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
          )}
        </div>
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
                  <th className="px-4 py-3">Resumo / Componentes</th>
                  <th className="px-4 py-3">Confiança</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Detectada em</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {changesQuery.data!.map((ch) => (
                  <tr key={ch.id}>
                    <td className="px-4 py-2.5">
                      <p className="font-medium">{ch.summary || ch.componentName || 'Alteração de Hardware'}</p>
                      {(ch.items ?? []).length > 0 && (
                        <p className="mt-0.5 text-xs text-slate-500">
                          {(ch.items ?? [])
                            .map((i) => `${HARDWARE_CHANGE_TYPE_LABEL[i.changeType as keyof typeof HARDWARE_CHANGE_TYPE_LABEL] || i.changeType}: ${i.componentName || i.componentKey || ''}`)
                            .join(' · ')}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs">{Math.round((ch.confidenceScore ?? 0) * (ch.confidenceScore <= 1 ? 100 : 1))}%</td>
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
                  <span className="text-xs text-slate-500">{formatDate(m.performedAtUtc)}</span>
                </div>
                {m.description && <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{m.description}</p>}
                <p className="mt-1 text-[11px] text-slate-500">
                  Tipo: {m.maintenanceType || 'Manutenção'} · Responsável: {m.performedBy || '—'}
                </p>
              </div>
            ))}
          </div>
        )
      )}

      {activeTab === 'warranty' && (
        <div className="space-y-4">
          <div className="iw-card flex flex-wrap items-center justify-between gap-6 p-6">
            <dl className="grid flex-1 grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <div><dt className="text-xs text-slate-500">Nº Patrimônio</dt><dd className="mt-0.5 font-mono font-semibold">{device.assetTag || 'Não atribuído'}</dd></div>
              <div><dt className="text-xs text-slate-500">Serial do Equipamento</dt><dd className="mt-0.5 font-mono">{device.serialNumber || '—'}</dd></div>
              <div><dt className="text-xs text-slate-500">Inventário Oficial</dt><dd className="mt-0.5">{envelope.hasOfficialInventory ? 'Aprovado' : 'Pendente de aprovação'}</dd></div>
            </dl>
            <div className="flex flex-col items-center gap-1.5">
              <QrCodeSvg value={`INFRAWATCH:${device.id}:${device.assetTag || device.hostname}`} size={116} />
              <span className="font-mono text-[10px] text-slate-500">{device.assetTag || device.hostname}</span>
            </div>
          </div>

          {(warrantiesQuery.data?.length ?? 0) > 0 && (
            <div className="iw-card divide-y divide-slate-200 dark:divide-slate-800">
              {warrantiesQuery.data!.map((w) => (
                <div key={w.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">{w.provider}</p>
                    <p className="text-slate-500">
                      Contrato: {w.contractNumber || '—'} · NF: {w.invoiceNumber || '—'}
                    </p>
                  </div>
                  <div className="font-mono text-slate-600 dark:text-slate-300">
                    {formatDate(w.startDateUtc)} → {formatDate(w.endDateUtc)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'diagnostics' && (
        diagnosticsQuery.isLoading ? <LoadingState /> :
        (diagnosticsQuery.data?.length ?? 0) === 0 ? (
          <EmptyState title="Sem achados diagnósticos ativos" description="Nenhum problema técnico ou degradação foi sinalizado para este equipamento." />
        ) : (
          <div className="iw-card divide-y divide-slate-200 dark:divide-slate-800">
            {diagnosticsQuery.data!.map((diag) => (
              <div key={diag.id} className="p-4">
                <div className="flex items-center justify-between">
                  <p className="font-semibold text-slate-900 dark:text-white">{diag.title || diag.code || 'Achado Diagnóstico'}</p>
                  <span className="text-xs text-slate-500">{formatDateTime(diag.detectedAtUtc)}</span>
                </div>
                {diag.description && <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{diag.description}</p>}
                {diag.recommendation && (
                  <p className="mt-1 text-xs font-medium text-brand-700 dark:text-brand-400">
                    Recomendação: {diag.recommendation}
                  </p>
                )}
              </div>
            ))}
          </div>
        )
      )}

      {activeTab === 'settings' && canManageSettings && (
        <div className="space-y-6">
          <div className="iw-card max-w-2xl p-6">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Configurações do Equipamento &amp; Dados Patrimoniais
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Ajuste o perfil de monitoramento, número de patrimônio, responsável e observações.
            </p>

            {saveMessage && (
              <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{saveMessage}</span>
              </div>
            )}

            <div className="mt-4 space-y-4">
              <div>
                <label htmlFor="settings-display-name" className="iw-label">
                  Nome de Identificação no Sistema
                </label>
                <input
                  id="settings-display-name"
                  type="text"
                  maxLength={120}
                  value={displayNameInput}
                  onChange={(e) => setDisplayNameInput(e.target.value)}
                  className="iw-input"
                  placeholder="Ex.: Recepção - Caixa 01"
                />
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Hostname técnico do Windows:{' '}
                  <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                    {device.hostname}
                  </span>
                  . Deixe em branco para exibir o hostname padrão.
                </p>
              </div>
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
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="iw-label">Nº Patrimônio</label>
                  <input
                    type="text"
                    value={assetTagInput}
                    onChange={(e) => setAssetTagInput(e.target.value)}
                    className="iw-input font-mono"
                    placeholder="PAT-00123"
                  />
                </div>
                <div>
                  <label className="iw-label">Usuário Responsável</label>
                  <input
                    type="text"
                    value={assignedUserInput}
                    onChange={(e) => setAssignedUserInput(e.target.value)}
                    className="iw-input"
                    placeholder="Nome do colaborador"
                  />
                </div>
              </div>
              <div>
                <label className="iw-label">Observações</label>
                <textarea
                  rows={3}
                  value={notesInput}
                  onChange={(e) => setNotesInput(e.target.value)}
                  className="iw-input"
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

          <AgentIntervalsPanel
            companyId={device.companyId}
            deviceId={device.id}
            companyName={companyLabel}
            deviceName={device.displayName || device.hostname}
          />
        </div>
      )}

      {activeTab === 'terminal' && !isClientPortal && (
        <div className="space-y-6">
          <DeviceTerminalPanel
            deviceId={device.id}
            deviceName={device.displayName || device.hostname}
          />
          <DeviceTerminalPowerTab deviceId={device.id} companyId={device.companyId} />
        </div>
      )}

      {activeTab === 'files' && !isClientPortal && (
        <DeviceFileManagerPanel
          deviceId={device.id}
          deviceName={device.displayName || device.hostname}
        />
      )}

      {activeTab === 'scripts' && !isClientPortal && (
        <DeviceScriptsTab deviceId={device.id} companyId={device.companyId} />
      )}

      {activeTab === 'backups' && (
        <DeviceBackupsTab deviceId={device.id} />
      )}

      {/* Modal rápido Renomear Equipamento */}
      <Modal
        open={renameModalOpen}
        onClose={() => {
          setRenameModalOpen(false);
          setRenameError(null);
        }}
        title="Renomear Equipamento"
        subtitle="Defina um nome amigável para identificar este computador em todo o sistema."
        size="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            renameMutation.mutate(renameValue);
          }}
          className="space-y-4"
        >
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-800/60">
            <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Hostname Técnico (Windows)
            </p>
            <p className="mt-0.5 font-mono text-sm font-semibold text-slate-800 dark:text-slate-200">
              {device.hostname}
            </p>
          </div>

          <div>
            <label htmlFor="detail-rename-display-name" className="iw-label">
              Nome de Identificação no Sistema
            </label>
            <input
              id="detail-rename-display-name"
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
              onClick={() => {
                setRenameModalOpen(false);
                setRenameError(null);
              }}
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
      </Modal>
    </div>
  );
}

function DeviceBackupsTab({ deviceId }: { deviceId: string }) {
  const backupsQuery = useQuery({
    queryKey: ['device-backups', deviceId],
    queryFn: async () => {
      const res = await api.get<BackupJobItem[] | { items: BackupJobItem[] }>(
        `/api/v1/backups?deviceId=${encodeURIComponent(deviceId)}`
      );
      const list = Array.isArray(res) ? res : res?.items ?? [];
      return list.filter((item) => !item.deviceId || item.deviceId === deviceId);
    },
    enabled: Boolean(deviceId),
  });

  if (backupsQuery.isLoading) {
    return <LoadingState message="Carregando rotinas de backup do equipamento..." />;
  }

  if (backupsQuery.isError) {
    return <ErrorState error={backupsQuery.error} onRetry={() => void backupsQuery.refetch()} />;
  }

  const items = backupsQuery.data ?? [];

  if (items.length === 0) {
    return (
      <EmptyState
        title="Nenhuma rotina de backup cadastrada"
        description="Quando este equipamento reportar rotinas de backup (Windows Server Backup, Veeam, SQL ou provedores integrados), o status será exibido aqui."
        icon={<DatabaseBackup className="h-6 w-6" />}
      />
    );
  }

  return (
    <div className="iw-card overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
          <tr>
            <th className="px-4 py-3">Rotina / Provedor</th>
            <th className="px-4 py-3">Status</th>
            <th className="px-4 py-3">Última Execução</th>
            <th className="px-4 py-3">Volume</th>
            <th className="px-4 py-3">Detalhes</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
          {items.map((b) => {
            const tone =
              b.lastStatus === 'Success'
                ? 'success'
                : b.lastStatus === 'Warning'
                  ? 'warning'
                  : b.lastStatus === 'Failed'
                    ? 'danger'
                    : 'neutral';
            return (
              <tr key={b.id}>
                <td className="px-4 py-3">
                  <div className="font-medium text-slate-900 dark:text-white">{b.jobName}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">{b.provider}</div>
                </td>
                <td className="px-4 py-3">
                  <SemanticBadge
                    tone={tone === 'danger' ? 'critical' : tone === 'success' ? 'normal' : tone === 'neutral' ? 'info' : tone}
                    label={b.lastStatus || 'Desconhecido'}
                    icon={<HardDrive className="h-3 w-3" />}
                  />
                </td>
                <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                  {b.lastRunAtUtc ? formatDateTime(b.lastRunAtUtc) : '—'}
                </td>
                <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                  {b.sizeBytes != null ? formatBytes(b.sizeBytes) : '—'}
                </td>
                <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                  {b.message || '—'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
