import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Ban,
  BrainCircuit,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Filter,
  HardDrive,
  Info,
  Monitor,
  MonitorPlay,
  RefreshCw,
  Save,
  ScrollText,
  Search,
  ServerCrash,
  ShieldAlert,
  Stethoscope,
  Wrench,
  X,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { cn, formatDateTime, formatRelativeTime } from '@/lib/format';
import { KpiCard } from '@/components/ui/KpiCard';
import { Modal } from '@/components/ui/Modal';
import { SemanticBadge } from '@/components/ui/StatusBadge';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type {
  DeviceEventItem,
  DeviceSummary,
  EventAnalysisResponse,
  EventFailurePattern,
  RecordAiFeedbackRequest,
} from '@/types/api';

type EventPeriod = '24h' | '7d' | '30d' | 'all';

type NormalizedSeverity = 'Critical' | 'Warning' | 'Attention' | 'Info';

const PERIOD_OPTIONS: Array<{ value: EventPeriod; label: string; days?: number }> = [
  { value: '24h', label: 'Últimas 24h', days: 1 },
  { value: '7d', label: 'Últimos 7 dias', days: 7 },
  { value: '30d', label: 'Últimos 30 dias', days: 30 },
  { value: 'all', label: 'Todo histórico' },
];

const SEVERITY_OPTIONS = [
  { value: '', label: 'Todas as severidades' },
  { value: 'Critical', label: 'Crítico' },
  { value: 'Warning', label: 'Alerta' },
  { value: 'Attention', label: 'Atenção' },
  { value: 'Info', label: 'Informação' },
];

const CATEGORY_OPTIONS = [
  { value: '', label: 'Todas as categorias' },
  { value: 'Crash', label: 'Crash / BSOD' },
  { value: 'Hardware', label: 'Hardware' },
  { value: 'Storage', label: 'Disco / Armazenamento' },
  { value: 'Service', label: 'Serviços' },
  { value: 'Security', label: 'Segurança' },
  { value: 'System', label: 'Sistema' },
];

const CHANNEL_OPTIONS = [
  { value: '', label: 'Todos os canais' },
  { value: 'System', label: 'System' },
  { value: 'Application', label: 'Application' },
];

const CATEGORY_LABELS: Record<string, string> = {
  crash: 'Crash / BSOD',
  bsod: 'Crash / BSOD',
  hardware: 'Hardware',
  disk: 'Disco / Armazenamento',
  storage: 'Disco / Armazenamento',
  service: 'Serviços',
  services: 'Serviços',
  application: 'Aplicativos',
  security: 'Segurança',
  system: 'Sistema',
  network: 'Rede',
  power: 'Energia',
};

function normalizeSeverity(severity?: string | null, level?: string | null): NormalizedSeverity {
  const raw = (severity || level || '').trim().toLowerCase();
  if (raw === 'critical' || raw === 'crítico' || raw === 'critico' || raw === 'fatal') {
    return 'Critical';
  }
  if (raw === 'warning' || raw === 'error' || raw === 'erro' || raw === 'alerta' || raw === 'high') {
    return 'Warning';
  }
  if (raw === 'attention' || raw === 'atenção' || raw === 'atencao' || raw === 'medium') {
    return 'Attention';
  }
  return 'Info';
}

function EventSeverityBadge({
  severity,
  level,
}: {
  severity?: string | null;
  level?: string | null;
}) {
  const normalized = normalizeSeverity(severity, level);
  switch (normalized) {
    case 'Critical':
      return (
        <SemanticBadge
          tone="critical"
          label="Crítico"
          icon={<ShieldAlert className="h-3.5 w-3.5" />}
        />
      );
    case 'Warning':
      return (
        <SemanticBadge
          tone="warning"
          label="Alerta"
          icon={<AlertTriangle className="h-3.5 w-3.5" />}
        />
      );
    case 'Attention':
      return (
        <SemanticBadge
          tone="attention"
          label="Atenção"
          icon={<AlertCircle className="h-3.5 w-3.5" />}
        />
      );
    case 'Info':
    default:
      return (
        <SemanticBadge
          tone="info"
          label="Informação"
          icon={<Info className="h-3.5 w-3.5" />}
        />
      );
  }
}

function formatCategoryLabel(category?: string | null): string {
  if (!category) return 'Sistema';
  const key = category.trim().toLowerCase();
  return CATEGORY_LABELS[key] ?? category;
}

function parseSearchTerm(rawSearch: string): {
  apiSearch?: string;
  sourceFilter?: string;
  eventCodeFilter?: number;
} {
  const trimmed = rawSearch.trim();
  if (!trimmed) return {};

  // Suporta padrão "Source #1234" gerado ao clicar em um padrão recorrente
  const match = trimmed.match(/^(.+?)\s+#(\d+)$/);
  if (match) {
    const sourcePart = match[1].trim();
    const codePart = Number(match[2]);
    return {
      apiSearch: sourcePart,
      sourceFilter: sourcePart.toLowerCase(),
      eventCodeFilter: Number.isFinite(codePart) ? codePart : undefined,
    };
  }

  return { apiSearch: trimmed };
}

export function EventsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { selectedCompanyId } = useAuth();

  const [search, setSearch] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [severity, setSeverity] = useState('');
  const [category, setCategory] = useState('');
  const [channel, setChannel] = useState('');
  const [period, setPeriod] = useState<EventPeriod>('all');
  const [selectedEvent, setSelectedEvent] = useState<DeviceEventItem | null>(null);
  const [copiedMessage, setCopiedMessage] = useState(false);

  // Estado — Feedback para a IA Própria no modal do evento
  const [showSolutionForm, setShowSolutionForm] = useState(false);
  const [aiRootCause, setAiRootCause] = useState('');
  const [aiResolution, setAiResolution] = useState('');
  const [aiFeedbackStatus, setAiFeedbackStatus] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  const aiFeedbackMutation = useMutation({
    mutationFn: (payload: RecordAiFeedbackRequest) =>
      api.post<unknown>('/api/v1/ai/feedback', payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ai-cases'] });
      void queryClient.invalidateQueries({ queryKey: ['ai-overview'] });
    },
  });

  const parsedSearch = useMemo(() => parseSearchTerm(search), [search]);

  // Lista de equipamentos para o seletor de filtro
  const devicesQuery = useQuery({
    queryKey: ['events-devices-filter', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<DeviceSummary[] | { items: DeviceSummary[] }>('/api/v1/devices', {
        companyId: selectedCompanyId || undefined,
        pageSize: 200,
      });
      const list = Array.isArray(res) ? res : res?.items ?? [];
      return [...list].sort((a, b) => (a.hostname || '').localeCompare(b.hostname || ''));
    },
    staleTime: 60_000,
  });

  // Análise consolidada & padrões recorrentes
  const analysisQuery = useQuery({
    queryKey: ['events-analysis', selectedCompanyId, deviceId, period],
    queryFn: async () => {
      return api.get<EventAnalysisResponse>('/api/v1/events/analysis', {
        companyId: selectedCompanyId || undefined,
        deviceId: deviceId || undefined,
        period,
      });
    },
    refetchInterval: 30_000,
  });

  // Lista detalhada de eventos
  const eventsQuery = useQuery({
    queryKey: [
      'events',
      selectedCompanyId,
      deviceId,
      severity,
      category,
      channel,
      period,
      parsedSearch.apiSearch,
    ],
    queryFn: async () => {
      const res = await api.get<DeviceEventItem[] | { items: DeviceEventItem[] }>('/api/v1/events', {
        companyId: selectedCompanyId || undefined,
        deviceId: deviceId || undefined,
        severity: severity || undefined,
        category: category || undefined,
        channel: channel || undefined,
        search: parsedSearch.apiSearch || undefined,
        period,
        take: 250,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    refetchInterval: 30_000,
  });

  const rawEvents = eventsQuery.data ?? [];

  // Refinamento local para filtros de código (#EventID) ou busca combinada
  const events = useMemo(() => {
    if (!parsedSearch.eventCodeFilter && !parsedSearch.sourceFilter) {
      return rawEvents;
    }
    return rawEvents.filter((ev) => {
      if (parsedSearch.eventCodeFilter && ev.eventCode !== parsedSearch.eventCodeFilter) {
        return false;
      }
      if (
        parsedSearch.sourceFilter &&
        !(ev.source || '').toLowerCase().includes(parsedSearch.sourceFilter)
      ) {
        return false;
      }
      return true;
    });
  }, [rawEvents, parsedSearch]);

  const devices = devicesQuery.data ?? [];
  const analysis = analysisQuery.data;
  const summary = analysis?.summary;
  const patterns = analysis?.topFailurePatterns ?? [];

  const totalEventsCount = summary?.totalEvents ?? events.length;
  const affectedDevicesCount =
    summary?.affectedDevicesCount ?? new Set(events.map((e) => e.deviceId)).size;
  const criticalCount = summary?.criticalCount ?? 0;
  const crashCount = summary?.crashCount ?? 0;
  const criticalAndCrashTotal = Math.max(criticalCount, crashCount);
  const hardwareErrorCount = summary?.hardwareErrorCount ?? 0;
  const storageErrorCount = summary?.storageErrorCount ?? 0;
  const hardwareAndDiskCount =
    summary?.hardwareAndDiskCount ?? hardwareErrorCount + storageErrorCount;
  const serviceFailureCount = summary?.serviceFailureCount ?? 0;
  const appCrashCount = summary?.appCrashCount ?? 0;
  const serviceAndAppCount =
    summary?.serviceAndAppCount ?? serviceFailureCount + appCrashCount;

  const hasActiveFilters = Boolean(
    search.trim() || deviceId || severity || category || channel || period !== 'all'
  );

  const isRefreshing = eventsQuery.isFetching || analysisQuery.isFetching;

  const handleRefresh = () => {
    void Promise.all([eventsQuery.refetch(), analysisQuery.refetch()]);
  };

  const handleClearFilters = () => {
    setSearch('');
    setDeviceId('');
    setSeverity('');
    setCategory('');
    setChannel('');
    setPeriod('all');
  };

  const handleSelectPattern = (pattern: EventFailurePattern) => {
    const patternQuery = pattern.eventCode
      ? `${pattern.source} #${pattern.eventCode}`
      : pattern.source;

    if (search.trim().toLowerCase() === patternQuery.toLowerCase()) {
      setSearch('');
      return;
    }

    setSearch(patternQuery);
    setSeverity('');
    setCategory('');
  };

  const handleCopyMessage = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMessage(true);
      window.setTimeout(() => setCopiedMessage(false), 2000);
    } catch {
      setCopiedMessage(false);
    }
  };

  const resetAiFeedbackState = () => {
    setShowSolutionForm(false);
    setAiRootCause('');
    setAiResolution('');
    setAiFeedbackStatus(null);
  };

  const openModal = (ev: DeviceEventItem) => {
    setCopiedMessage(false);
    resetAiFeedbackState();
    setSelectedEvent(ev);
  };

  const closeModal = () => {
    resetAiFeedbackState();
    setSelectedEvent(null);
  };

  const handleSaveAiSolution = async (ev: DeviceEventItem) => {
    if (!aiRootCause.trim() && !aiResolution.trim()) {
      setAiFeedbackStatus({
        tone: 'error',
        message: 'Informe ao menos a Causa Raiz ou a Solução Aplicada.',
      });
      return;
    }

    setAiFeedbackStatus(null);
    try {
      await aiFeedbackMutation.mutateAsync({
        deviceId: ev.deviceId,
        sourceType: 'Event',
        entityType: 'DeviceEvent',
        entityId: ev.id,
        patternKey: `EVENT:${ev.source}:${ev.eventCode ?? 0}`,
        title:
          ev.analysisTitle ||
          ev.title ||
          `${ev.source}${ev.eventCode !== undefined && ev.eventCode !== null ? ` #${ev.eventCode}` : ''}`,
        symptomsSummary: ev.message ? ev.message.slice(0, 1000) : undefined,
        rootCause: aiRootCause.trim() || undefined,
        resolutionSteps: aiResolution.trim() || undefined,
        feedbackType: 'ConfirmedSolution',
      });
      setShowSolutionForm(false);
      setAiRootCause('');
      setAiResolution('');
      setAiFeedbackStatus({
        tone: 'success',
        message: 'Solução salva na base de conhecimento da IA própria do InfraWatch.',
      });
    } catch (err) {
      setAiFeedbackStatus({
        tone: 'error',
        message:
          err instanceof ApiError
            ? err.message
            : 'Não foi possível salvar a solução na base da IA.',
      });
    }
  };

  const handleMarkFalsePositive = async (ev: DeviceEventItem) => {
    setAiFeedbackStatus(null);
    try {
      await aiFeedbackMutation.mutateAsync({
        deviceId: ev.deviceId,
        sourceType: 'Event',
        entityType: 'DeviceEvent',
        entityId: ev.id,
        patternKey: `EVENT:${ev.source}:${ev.eventCode ?? 0}`,
        title:
          ev.analysisTitle ||
          ev.title ||
          `${ev.source}${ev.eventCode !== undefined && ev.eventCode !== null ? ` #${ev.eventCode}` : ''}`,
        symptomsSummary: ev.message ? ev.message.slice(0, 1000) : undefined,
        feedbackType: 'FalsePositive',
      });
      setShowSolutionForm(false);
      setAiFeedbackStatus({
        tone: 'success',
        message: 'Evento marcado como Falso Positivo. A IA aprendeu que este padrão não é uma falha real.',
      });
    } catch (err) {
      setAiFeedbackStatus({
        tone: 'error',
        message:
          err instanceof ApiError
            ? err.message
            : 'Não foi possível registrar o falso positivo na base da IA.',
      });
    }
  };

  const selectedSeverity = selectedEvent
    ? normalizeSeverity(selectedEvent.severity, selectedEvent.level)
    : 'Info';

  return (
    <div className="space-y-5">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Eventos &amp; Análise de Falhas
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Central de eventos do Windows Event Log com diagnóstico automático de crashes, falhas de hardware, disco, serviços e aplicativos.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          disabled={isRefreshing}
          className="iw-btn-secondary"
        >
          <RefreshCw className={cn('h-4 w-4', isRefreshing && 'animate-spin')} />
          <span>Atualizar</span>
        </button>
      </div>

      {/* 4 KPI Cards de Avaliação de Falhas */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          title="Total de Eventos"
          value={totalEventsCount.toLocaleString('pt-BR')}
          subtitle={`${affectedDevicesCount} ${affectedDevicesCount === 1 ? 'equipamento afetado' : 'equipamentos afetados'}`}
          icon={<Activity className="h-5 w-5" />}
          tone="info"
          onClick={hasActiveFilters ? handleClearFilters : undefined}
        />
        <KpiCard
          title="Críticos & Crashes (BSOD / Kernel-Power)"
          value={criticalAndCrashTotal.toLocaleString('pt-BR')}
          subtitle={`${criticalCount} críticos · ${crashCount} crashes / BSOD`}
          icon={<ShieldAlert className="h-5 w-5" />}
          tone="critical"
          onClick={() => {
            setCategory('');
            setSeverity(severity === 'Critical' ? '' : 'Critical');
          }}
        />
        <KpiCard
          title="Falhas de Hardware & Disco (WHEA / Disk / NTFS)"
          value={hardwareAndDiskCount.toLocaleString('pt-BR')}
          subtitle={`${hardwareErrorCount} hardware · ${storageErrorCount} disco / NTFS`}
          icon={<HardDrive className="h-5 w-5" />}
          tone="warning"
          onClick={() => {
            setSeverity('');
            setCategory(category === 'Storage' ? 'Hardware' : category === 'Hardware' ? '' : 'Storage');
          }}
        />
        <KpiCard
          title="Falhas de Serviços & Aplicativos"
          value={serviceAndAppCount.toLocaleString('pt-BR')}
          subtitle={`${serviceFailureCount} serviços · ${appCrashCount} aplicativos`}
          icon={<ServerCrash className="h-5 w-5" />}
          tone="attention"
          onClick={() => {
            setSeverity('');
            setCategory(category === 'Service' ? '' : 'Service');
          }}
        />
      </div>

      {/* Painel: Avaliação Automática de Falhas Recorrentes */}
      <section className="iw-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-400">
              <Stethoscope className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Avaliação Automática de Falhas Recorrentes
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Clique em um padrão abaixo para filtrar todos os eventos relacionados na tabela.
              </p>
            </div>
          </div>
          {patterns.length > 0 && (
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 tabular-nums dark:bg-slate-800 dark:text-slate-300">
              {patterns.length} {patterns.length === 1 ? 'padrão identificado' : 'padrões identificados'}
            </span>
          )}
        </div>

        {analysisQuery.isLoading ? (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {[1, 2].map((idx) => (
              <div
                key={idx}
                className="h-32 animate-pulse rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/40"
              />
            ))}
          </div>
        ) : analysisQuery.isError ? (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/30 dark:text-amber-300">
            <span>Não foi possível carregar o resumo analítico de padrões recorrentes.</span>
            <button
              type="button"
              onClick={() => void analysisQuery.refetch()}
              className="font-semibold underline hover:no-underline"
            >
              Tentar novamente
            </button>
          </div>
        ) : patterns.length === 0 ? (
          <div className="flex items-center gap-3 rounded-lg border border-emerald-200/80 bg-emerald-50/50 px-4 py-3.5 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              <p className="font-medium">Nenhum padrão recorrente de falha detectado</p>
              <p className="text-xs text-emerald-700/90 dark:text-emerald-400/90">
                Não há agrupamentos críticos ou recorrentes de falhas para o escopo e período selecionados.
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {patterns.map((pattern, idx) => {
              const patternKey = `${pattern.source}-${pattern.eventCode ?? 'none'}-${idx}`;
              const patternQuery = pattern.eventCode
                ? `${pattern.source} #${pattern.eventCode}`
                : pattern.source;
              const isSelected = search.trim().toLowerCase() === patternQuery.toLowerCase();

              return (
                <button
                  key={patternKey}
                  type="button"
                  onClick={() => handleSelectPattern(pattern)}
                  className={cn(
                    'group flex flex-col justify-between gap-2.5 rounded-lg border p-4 text-left transition',
                    isSelected
                      ? 'border-brand-500 bg-brand-50/50 ring-2 ring-brand-500/20 dark:border-brand-400 dark:bg-brand-950/30'
                      : 'border-slate-200 bg-slate-50/50 hover:border-brand-400 hover:bg-white dark:border-slate-800 dark:bg-slate-800/30 dark:hover:border-brand-600 dark:hover:bg-slate-800/60'
                  )}
                >
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <EventSeverityBadge severity={pattern.maxSeverity ?? pattern.severity} />
                        <span className="rounded-md bg-slate-200/80 px-2 py-0.5 font-mono text-xs font-semibold text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                          {pattern.source}
                          {pattern.eventCode ? ` #${pattern.eventCode}` : ''}
                        </span>
                        {pattern.category && (
                          <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                            {formatCategoryLabel(pattern.category)}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        {pattern.affectedDevicesCount !== undefined && pattern.affectedDevicesCount > 0 && (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {pattern.affectedDevicesCount} equip.
                          </span>
                        )}
                        <span className="rounded-full bg-slate-900 px-2.5 py-0.5 text-xs font-bold text-white tabular-nums dark:bg-slate-100 dark:text-slate-900">
                          {pattern.count}x
                        </span>
                      </div>
                    </div>

                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 group-hover:text-brand-700 dark:text-white dark:group-hover:text-brand-400">
                        {pattern.analysisTitle}
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        {pattern.analysisExplanation}
                      </p>
                    </div>
                  </div>

                  {pattern.recommendedAction && (
                    <div className="flex items-start gap-2 rounded-md border border-slate-200/80 bg-white px-3 py-2 text-xs text-slate-700 dark:border-slate-700/80 dark:bg-slate-900/80 dark:text-slate-300">
                      <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-600 dark:text-brand-400" />
                      <span>
                        <strong className="font-semibold text-slate-900 dark:text-white">
                          Recomendação:
                        </strong>{' '}
                        {pattern.recommendedAction}
                      </span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Barra de Filtros Completa */}
      <div className="iw-card space-y-3 p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-12">
          {/* Busca */}
          <div className="relative lg:col-span-4">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por origem, código, equipamento ou mensagem..."
              aria-label="Buscar eventos"
              className="iw-input pl-9"
            />
          </div>

          {/* Equipamento */}
          <div className="lg:col-span-2">
            <select
              aria-label="Filtrar por equipamento"
              value={deviceId}
              onChange={(e) => setDeviceId(e.target.value)}
              className="iw-input"
            >
              <option value="">Todos os equipamentos</option>
              {devices.map((dev) => (
                <option key={dev.id} value={dev.id}>
                  {dev.hostname || dev.displayName || dev.id}
                </option>
              ))}
            </select>
          </div>

          {/* Severidade */}
          <div className="lg:col-span-2">
            <select
              aria-label="Filtrar por severidade"
              value={severity}
              onChange={(e) => setSeverity(e.target.value)}
              className="iw-input"
            >
              {SEVERITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Categoria */}
          <div className="lg:col-span-2">
            <select
              aria-label="Filtrar por categoria"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="iw-input"
            >
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Canal */}
          <div className="lg:col-span-1">
            <select
              aria-label="Filtrar por canal"
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
              className="iw-input"
            >
              {CHANNEL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Período */}
          <div className="lg:col-span-1">
            <select
              aria-label="Filtrar por período"
              value={period}
              onChange={(e) => setPeriod(e.target.value as EventPeriod)}
              className="iw-input"
            >
              {PERIOD_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-500 dark:border-slate-800/80 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <Filter className="h-3.5 w-3.5" />
            <span>
              Exibindo <strong className="text-slate-800 tabular-nums dark:text-slate-200">{events.length}</strong>{' '}
              {events.length === 1 ? 'evento' : 'eventos'}
              {search.trim() && (
                <>
                  {' '}para <span className="font-mono font-semibold text-brand-700 dark:text-brand-400">"{search.trim()}"</span>
                </>
              )}
            </span>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex items-center gap-1 font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400 dark:hover:text-brand-300"
            >
              <X className="h-3.5 w-3.5" />
              Limpar filtros
            </button>
          )}
        </div>
      </div>

      {/* Tabela Profissional de Eventos */}
      {eventsQuery.isLoading ? (
        <LoadingState message="Carregando eventos e avaliações de falhas..." />
      ) : eventsQuery.isError ? (
        <ErrorState error={eventsQuery.error} onRetry={() => void eventsQuery.refetch()} />
      ) : events.length === 0 ? (
        <EmptyState
          title="Nenhum evento encontrado"
          description={
            hasActiveFilters
              ? 'Nenhum evento corresponde aos filtros selecionados. Tente ampliar o período ou limpar os filtros.'
              : 'Os agentes ainda não reportaram eventos do Windows Event Log para este escopo.'
          }
          icon={<ScrollText className="h-6 w-6" />}
          action={
            hasActiveFilters ? (
              <button type="button" onClick={handleClearFilters} className="iw-btn-secondary">
                Limpar filtros
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="iw-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Data / Hora</th>
                <th className="px-4 py-3">Equipamento</th>
                <th className="px-4 py-3">Severidade</th>
                <th className="px-4 py-3">Canal / Categoria</th>
                <th className="px-4 py-3">Origem / Event ID</th>
                <th className="px-4 py-3">Avaliação / Mensagem</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {events.map((ev) => {
                const deviceLabel = ev.deviceHostname || ev.deviceName || ev.deviceId;
                const channelLabel = ev.channel || ev.logName || '—';
                const heading = ev.analysisTitle || ev.title;

                return (
                  <tr
                    key={ev.id}
                    onClick={() => openModal(ev)}
                    className="cursor-pointer transition hover:bg-slate-50/90 dark:hover:bg-slate-800/50"
                  >
                    <td className="px-4 py-3 align-top whitespace-nowrap">
                      <div className="text-xs font-medium text-slate-900 tabular-nums dark:text-slate-100">
                        {formatDateTime(ev.occurredAtUtc)}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {formatRelativeTime(ev.occurredAtUtc)}
                      </div>
                    </td>

                    <td className="px-4 py-3 align-top whitespace-nowrap">
                      <Link
                        to={`/devices/${ev.deviceId}`}
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-brand-700 hover:underline dark:text-brand-400"
                      >
                        <Monitor className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <span>{deviceLabel}</span>
                      </Link>
                    </td>

                    <td className="px-4 py-3 align-top whitespace-nowrap">
                      <EventSeverityBadge severity={ev.severity} level={ev.level} />
                    </td>

                    <td className="px-4 py-3 align-top whitespace-nowrap">
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                        {channelLabel}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {formatCategoryLabel(ev.category)}
                      </div>
                    </td>

                    <td className="px-4 py-3 align-top">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {ev.source}
                          {ev.eventCode !== undefined && ev.eventCode !== null
                            ? ` #${ev.eventCode}`
                            : ''}
                        </span>
                        {ev.occurrenceCount && ev.occurrenceCount > 1 && (
                          <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 tabular-nums dark:bg-slate-700 dark:text-slate-200">
                            {ev.occurrenceCount}x
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="max-w-md px-4 py-3 align-top">
                      {heading && (
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          {heading}
                        </p>
                      )}
                      <p className="mt-0.5 line-clamp-2 text-xs text-slate-600 dark:text-slate-300">
                        {ev.message}
                      </p>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal de Detalhe do Evento */}
      <Modal
        open={Boolean(selectedEvent)}
        onClose={closeModal}
        size="xl"
        title={
          selectedEvent?.analysisTitle ||
          selectedEvent?.title ||
          `${selectedEvent?.source ?? 'Evento'}${selectedEvent?.eventCode ? ` #${selectedEvent.eventCode}` : ''}`
        }
        subtitle={
          selectedEvent
            ? `${selectedEvent.deviceHostname || selectedEvent.deviceName || selectedEvent.deviceId} · ${formatDateTime(selectedEvent.occurredAtUtc)}`
            : undefined
        }
      >
        {selectedEvent && (
          <div className="space-y-5">
            {/* Metadados do Evento */}
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-800/40">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Equipamento
                </p>
                <p className="mt-1 truncate font-mono text-xs font-semibold text-slate-900 dark:text-white">
                  {selectedEvent.deviceHostname || selectedEvent.deviceName || selectedEvent.deviceId}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Severidade
                </p>
                <div className="mt-1">
                  <EventSeverityBadge
                    severity={selectedEvent.severity}
                    level={selectedEvent.level}
                  />
                </div>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Canal
                </p>
                <p className="mt-1 text-xs font-medium text-slate-900 dark:text-slate-100">
                  {selectedEvent.channel || selectedEvent.logName || '—'}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Categoria
                </p>
                <p className="mt-1 text-xs font-medium text-slate-900 dark:text-slate-100">
                  {formatCategoryLabel(selectedEvent.category)}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Origem
                </p>
                <p className="mt-1 font-mono text-xs font-medium text-slate-900 dark:text-slate-100">
                  {selectedEvent.source}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Event ID
                </p>
                <p className="mt-1 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {selectedEvent.eventCode !== undefined && selectedEvent.eventCode !== null
                    ? `#${selectedEvent.eventCode}`
                    : '—'}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Data / Hora
                </p>
                <p className="mt-1 text-xs font-medium text-slate-900 tabular-nums dark:text-slate-100">
                  {formatDateTime(selectedEvent.occurredAtUtc)}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Ocorrências
                </p>
                <p className="mt-1 text-xs font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                  {selectedEvent.occurrenceCount ?? 1}x
                </p>
              </div>
            </div>

            {/* Bloco Destacado: Avaliação da Falha & Ação Recomendada */}
            <div
              className={cn(
                'rounded-xl border p-4',
                selectedSeverity === 'Critical'
                  ? 'border-red-200 bg-red-50/70 dark:border-red-900/70 dark:bg-red-950/30'
                  : selectedSeverity === 'Warning'
                    ? 'border-orange-200 bg-orange-50/70 dark:border-orange-900/70 dark:bg-orange-950/30'
                    : selectedSeverity === 'Attention'
                      ? 'border-amber-200 bg-amber-50/70 dark:border-amber-900/70 dark:bg-amber-950/30'
                      : 'border-blue-200 bg-blue-50/70 dark:border-blue-900/70 dark:bg-blue-950/30'
              )}
            >
              <div className="flex items-center gap-2">
                <Stethoscope className="h-4 w-4 text-slate-800 dark:text-slate-200" />
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-900 dark:text-white">
                  Avaliação da Falha &amp; Ação Recomendada
                </h3>
              </div>

              {selectedEvent.analysisTitle ||
              selectedEvent.analysisExplanation ||
              selectedEvent.recommendedAction ? (
                <div className="mt-2.5 space-y-2.5">
                  {selectedEvent.analysisTitle && (
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {selectedEvent.analysisTitle}
                    </p>
                  )}
                  {selectedEvent.analysisExplanation && (
                    <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                      {selectedEvent.analysisExplanation}
                    </p>
                  )}
                  {selectedEvent.recommendedAction && (
                    <div className="flex items-start gap-2 rounded-lg border border-slate-200/80 bg-white/90 px-3 py-2.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900/80 dark:text-slate-200">
                      <Wrench className="mt-0.5 h-4 w-4 shrink-0 text-brand-600 dark:text-brand-400" />
                      <div>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          Ação Recomendada:{' '}
                        </span>
                        <span>{selectedEvent.recommendedAction}</span>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                  Evento registrado sem diagnóstico automatizado específico. Avalie a mensagem completa do Windows Event Log abaixo para investigação técnica.
                </p>
              )}
            </div>

            {/* Mensagem Completa do Windows Event Log */}
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                  Mensagem Completa do Windows Event Log
                </h3>
                <button
                  type="button"
                  onClick={() => void handleCopyMessage(selectedEvent.message || '')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  {copiedMessage ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copiar mensagem</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 dark:border-slate-800">
                {selectedEvent.message || 'Sem conteúdo de mensagem registrado.'}
              </pre>
            </div>

            {/* Barra: Ensinar a IA Própria do InfraWatch */}
            <div className="rounded-xl border border-brand-200/80 bg-brand-50/40 p-4 dark:border-brand-900/60 dark:bg-brand-950/20">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-600/10 text-brand-700 dark:bg-brand-500/20 dark:text-brand-400">
                    <BrainCircuit className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-900 dark:text-white">
                      Ensinar a IA Própria do InfraWatch
                    </h3>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Padrão:{' '}
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {`EVENT:${selectedEvent.source}:${selectedEvent.eventCode ?? 0}`}
                      </span>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowSolutionForm((v) => !v);
                      setAiFeedbackStatus(null);
                    }}
                    disabled={aiFeedbackMutation.isPending}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50"
                  >
                    <Wrench className="h-3.5 w-3.5" />
                    <span>{showSolutionForm ? 'Ocultar Formulário' : 'Registrar Solução'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleMarkFalsePositive(selectedEvent)}
                    disabled={aiFeedbackMutation.isPending}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <Ban className="h-3.5 w-3.5" />
                    <span>Marcar Falso Positivo</span>
                  </button>
                </div>
              </div>

              {aiFeedbackStatus && (
                <div
                  className={cn(
                    'mt-3 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs',
                    aiFeedbackStatus.tone === 'success'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-300'
                  )}
                >
                  {aiFeedbackStatus.tone === 'success' ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{aiFeedbackStatus.message}</span>
                </div>
              )}

              {showSolutionForm && (
                <div className="mt-3 space-y-3 border-t border-brand-200/70 pt-3 dark:border-brand-900/50">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="event-ai-rootcause" className="iw-label">
                        Causa Raiz
                      </label>
                      <input
                        id="event-ai-rootcause"
                        type="text"
                        value={aiRootCause}
                        onChange={(e) => setAiRootCause(e.target.value)}
                        placeholder="Ex.: Driver de rede corrompido após atualização"
                        className="iw-input text-xs"
                        disabled={aiFeedbackMutation.isPending}
                      />
                    </div>
                    <div>
                      <label htmlFor="event-ai-resolution" className="iw-label">
                        Solução Aplicada
                      </label>
                      <input
                        id="event-ai-resolution"
                        type="text"
                        value={aiResolution}
                        onChange={(e) => setAiResolution(e.target.value)}
                        placeholder="Ex.: Reinstalado driver oficial versão 12.19 e reiniciado"
                        className="iw-input text-xs"
                        disabled={aiFeedbackMutation.isPending}
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowSolutionForm(false)}
                      disabled={aiFeedbackMutation.isPending}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveAiSolution(selectedEvent)}
                      disabled={aiFeedbackMutation.isPending}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {aiFeedbackMutation.isPending ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      <span>Salvar na Base da IA</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Botões Rápidos */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const targetId = selectedEvent.deviceId;
                    closeModal();
                    navigate(`/devices/${targetId}`);
                  }}
                  className="iw-btn-primary"
                >
                  <ExternalLink className="h-4 w-4" />
                  <span>Abrir Equipamento</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetId = selectedEvent.deviceId;
                    closeModal();
                    navigate(`/devices/${targetId}/remote`);
                  }}
                  className="iw-btn-secondary"
                >
                  <MonitorPlay className="h-4 w-4" />
                  <span>Conectar Remoto</span>
                </button>
              </div>

              <button
                type="button"
                onClick={closeModal}
                className="iw-btn-secondary"
              >
                Fechar
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
