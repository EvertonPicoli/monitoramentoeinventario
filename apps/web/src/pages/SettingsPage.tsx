import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Activity,
  Building2,
  CheckCircle2,
  Globe,
  KeyRound,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { SemanticBadge } from '@/components/ui/StatusBadge';
import { AgentIntervalsPanel } from '@/components/settings/AgentIntervalsPanel';
import type {
  AiConfigStatus,
  Company,
  MonitoringProfile,
  PlatformObservability,
  PlatformSettings,
  SettingsListResponse,
  VirusTotalConfigStatus,
} from '@/types/api';

const DEFAULT_SETTINGS: PlatformSettings = {
  retentionTelemetryDays: 90,
  retentionHostMetricsDays: 15,
  retentionInterfaceMetricsDays: 15,
  retentionInventorySnapshotsDays: 90,
  retentionAlertsDays: 90,
  retentionEventsDays: 60,
  retentionAuditDays: 365,
  offlineThresholdSeconds: 180,
  defaultMonitoringProfile: 'Standard',
  hardwareChangeConfirmationsRequired: 2,
  allowSelfEnrollment: true,
};

export function SettingsPage() {
  const [settings, setSettings] = useState<PlatformSettings>(DEFAULT_SETTINGS);
  const [message, setMessage] = useState<string | null>(null);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('');
  const [vtApiKey, setVtApiKey] = useState<string>('');
  const [vtMessage, setVtMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [aiProvider, setAiProvider] = useState<'Gemini' | 'OpenAI' | 'Grok'>('Gemini');
  const [aiModel, setAiModel] = useState<string>('');
  const [aiApiKey, setAiApiKey] = useState<string>('');
  const [aiMessage, setAiMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const aiConfigQuery = useQuery({
    queryKey: ['settings-ai'],
    queryFn: () => api.get<AiConfigStatus>('/api/v1/settings/ai'),
    retry: 1,
  });

  useEffect(() => {
    const data = aiConfigQuery.data;
    if (!data) return;
    if (data.provider === 'Gemini' || data.provider === 'OpenAI' || data.provider === 'Grok') {
      setAiProvider(data.provider);
    }
    if (data.model !== undefined && data.model !== null) {
      setAiModel(data.model);
    }
  }, [aiConfigQuery.data]);

  const saveAiConfigMutation = useMutation({
    mutationFn: async () => {
      return api.put<AiConfigStatus>('/api/v1/settings/ai', {
        provider: aiProvider,
        model: aiModel.trim() || null,
        apiKey: aiApiKey.trim() || null,
      });
    },
    onSuccess: () => {
      setAiApiKey('');
      setAiMessage({
        type: 'success',
        text: 'Configuração de Inteligência Artificial salva com sucesso.',
      });
      void aiConfigQuery.refetch();
    },
    onError: (err) => {
      setAiMessage({
        type: 'error',
        text:
          err instanceof ApiError
            ? err.message
            : 'Não foi possível salvar a configuração de Inteligência Artificial.',
      });
    },
  });

  const aiModelPlaceholder =
    aiProvider === 'OpenAI'
      ? 'gpt-4o-mini'
      : aiProvider === 'Grok'
        ? 'grok-2-latest'
        : 'gemini-2.5-flash';

  const virusTotalQuery = useQuery({
    queryKey: ['settings-virustotal'],
    queryFn: () => api.get<VirusTotalConfigStatus>('/api/v1/settings/virustotal'),
    retry: 1,
  });

  const saveVirusTotalMutation = useMutation({
    mutationFn: async () => {
      return api.put<VirusTotalConfigStatus>('/api/v1/settings/virustotal', {
        apiKey: vtApiKey.trim(),
      });
    },
    onSuccess: () => {
      setVtApiKey('');
      setVtMessage({
        type: 'success',
        text: 'API Key do VirusTotal salva com sucesso. A análise de vírus em processos já está pronta para uso.',
      });
      void virusTotalQuery.refetch();
    },
    onError: (err) => {
      setVtMessage({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Não foi possível salvar a API Key do VirusTotal.',
      });
    },
  });

  const companiesQuery = useQuery({
    queryKey: ['companies'],
    queryFn: async () => {
      const res = await api.get<Company[] | { items: Company[] }>('/api/v1/companies');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    retry: 1,
  });

  const companies = companiesQuery.data ?? [];
  const selectedCompany = companies.find((c) => c.id === selectedCompanyId) ?? null;

  const observabilityQuery = useQuery({
    queryKey: ['platform-observability'],
    queryFn: () => api.get<PlatformObservability>('/api/v1/platform/observability'),
    refetchInterval: 30_000,
    retry: 1,
  });

  const settingsQuery = useQuery({
    queryKey: ['platform-settings'],
    queryFn: () => api.get<SettingsListResponse>('/api/v1/settings'),
    retry: 1,
  });

  useEffect(() => {
    const items = settingsQuery.data?.settings;
    if (!Array.isArray(items) || items.length === 0) return;

    const map = new Map(items.map((item) => [item.key, item.value]));
    setSettings((prev) => ({
      retentionTelemetryDays: Number(map.get('retention.telemetry_days')) || prev.retentionTelemetryDays,
      retentionHostMetricsDays: Number(map.get('retention.host_metrics_raw_days')) || prev.retentionHostMetricsDays,
      retentionInterfaceMetricsDays: Number(map.get('retention.interface_metrics_raw_days')) || prev.retentionInterfaceMetricsDays,
      retentionInventorySnapshotsDays: Number(map.get('retention.inventory_snapshots_days')) || prev.retentionInventorySnapshotsDays,
      retentionAlertsDays: Number(map.get('retention.alerts_days')) || prev.retentionAlertsDays,
      retentionEventsDays: Number(map.get('retention.events_days')) || prev.retentionEventsDays,
      retentionAuditDays: Number(map.get('retention.audit_days')) || prev.retentionAuditDays,
      offlineThresholdSeconds: Number(map.get('monitoring.offline_threshold_seconds')) || prev.offlineThresholdSeconds,
      defaultMonitoringProfile:
        (map.get('monitoring.default_profile') as MonitoringProfile) || prev.defaultMonitoringProfile,
      hardwareChangeConfirmationsRequired:
        Number(map.get('inventory.change_confirmations_required')) || prev.hardwareChangeConfirmationsRequired,
      allowSelfEnrollment:
        map.has('enrollment.allow_self_enrollment')
          ? map.get('enrollment.allow_self_enrollment') === 'true'
          : prev.allowSelfEnrollment,
    }));
  }, [settingsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payloads = [
        { key: 'retention.telemetry_days', value: String(settings.retentionTelemetryDays), category: 'Retention' },
        { key: 'retention.host_metrics_raw_days', value: String(settings.retentionHostMetricsDays), category: 'Retention' },
        { key: 'retention.interface_metrics_raw_days', value: String(settings.retentionInterfaceMetricsDays), category: 'Retention' },
        { key: 'retention.inventory_snapshots_days', value: String(settings.retentionInventorySnapshotsDays), category: 'Retention' },
        { key: 'retention.alerts_days', value: String(settings.retentionAlertsDays), category: 'Retention' },
        { key: 'retention.events_days', value: String(settings.retentionEventsDays), category: 'Retention' },
        { key: 'retention.audit_days', value: String(settings.retentionAuditDays), category: 'Retention' },
        {
          key: 'monitoring.offline_threshold_seconds',
          value: String(settings.offlineThresholdSeconds),
          category: 'Monitoring',
        },
        {
          key: 'monitoring.default_profile',
          value: settings.defaultMonitoringProfile,
          category: 'Monitoring',
        },
        {
          key: 'inventory.change_confirmations_required',
          value: String(settings.hardwareChangeConfirmationsRequired),
          category: 'Inventory',
        },
        {
          key: 'enrollment.allow_self_enrollment',
          value: String(settings.allowSelfEnrollment),
          category: 'Security',
        },
      ];

      await Promise.all(payloads.map((item) => api.put('/api/v1/settings', item)));
    },
    onSuccess: () => {
      setMessage('Configurações da plataforma salvas com sucesso.');
      void settingsQuery.refetch();
    },
    onError: (err) => setMessage(err instanceof ApiError ? err.message : 'Erro ao salvar configurações.'),
  });

  const obs = observabilityQuery.data;
  const counts = obs?.counts;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Configurações &amp; Observabilidade da Plataforma
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Intervalos de coleta dos agentes, políticas de retenção de séries temporais e saúde operacional do servidor InfraWatch.
        </p>
      </div>

      {/* Agent Collection & Send Intervals Panel (Featured at top) */}
      <AgentIntervalsPanel
        companyId={selectedCompanyId || undefined}
        companyName={selectedCompany?.name}
        headerAction={
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="agent-intervals-scope"
              className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              {selectedCompanyId ? (
                <Building2 className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              ) : (
                <Globe className="h-3.5 w-3.5 text-brand-600 dark:text-brand-400" />
              )}
              <span>Escopo:</span>
            </label>
            <select
              id="agent-intervals-scope"
              value={selectedCompanyId}
              onChange={(e) => setSelectedCompanyId(e.target.value)}
              className="iw-input min-w-[220px] py-1.5 text-xs"
            >
              <option value="">Padrão Global (Toda a Frota)</option>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  Empresa: {company.name}
                </option>
              ))}
            </select>
          </div>
        }
      />

      {/* Platform Observability Panel */}
      <div className="iw-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Activity className="h-5 w-5 text-brand-600 dark:text-brand-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Observabilidade da Plataforma
              </h2>
              <p className="text-xs text-slate-500">
                Saúde em tempo real da API, banco de dados e telemetria
                {obs?.timestampUtc ? ` · Atualizado em ${formatDateTime(obs.timestampUtc)}` : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {observabilityQuery.isError ? (
              <SemanticBadge tone="critical" label="Indisponível" icon={<XCircle className="h-3.5 w-3.5" />} />
            ) : (
              <SemanticBadge tone="normal" label="Operacional" icon={<CheckCircle2 className="h-3.5 w-3.5" />} />
            )}
            <button
              type="button"
              onClick={() => void observabilityQuery.refetch()}
              className="iw-btn-secondary px-3 py-1.5 text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${observabilityQuery.isFetching ? 'animate-spin' : ''}`} />
              Atualizar
            </button>
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
            <dt className="text-xs text-slate-500">Banco de Dados</dt>
            <dd className="mt-1 truncate font-mono text-xs font-semibold">
              {obs?.databaseProvider?.split('.').pop() || '—'}
            </dd>
          </div>
          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
            <dt className="text-xs text-slate-500">Equipamentos</dt>
            <dd className="mt-1 font-mono text-sm font-semibold tabular-nums">{counts?.devices ?? '—'}</dd>
          </div>
          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
            <dt className="text-xs text-slate-500">Sensores Ativos</dt>
            <dd className="mt-1 font-mono text-sm font-semibold tabular-nums">{counts?.sensors ?? '—'}</dd>
          </div>
          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
            <dt className="text-xs text-slate-500">Leituras (1h)</dt>
            <dd className="mt-1 font-mono text-sm font-semibold tabular-nums">{counts?.readingsLastHour ?? '—'}</dd>
          </div>
          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
            <dt className="text-xs text-slate-500">Heartbeats (1h)</dt>
            <dd className="mt-1 font-mono text-sm font-semibold tabular-nums">{counts?.heartbeatsLastHour ?? '—'}</dd>
          </div>
          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
            <dt className="text-xs text-slate-500">Notif. Pendentes / Falhas</dt>
            <dd className="mt-1 font-mono text-sm font-semibold tabular-nums">
              {counts ? `${counts.pendingNotifications ?? 0} / ${counts.failedNotifications ?? 0}` : '—'}
            </dd>
          </div>
        </dl>
      </div>

      {/* Integração VirusTotal (Análise de Vírus em Processos) */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!vtApiKey.trim()) return;
          saveVirusTotalMutation.mutate();
        }}
        className="iw-card max-w-3xl space-y-4 p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-brand-600 dark:text-brand-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Integração VirusTotal (Análise de Vírus em Processos)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Consulte a reputação dos processos em execução usando a API gratuita do{' '}
                <a
                  href="https://www.virustotal.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-brand-600 underline decoration-brand-400/60 underline-offset-2 hover:text-brand-700 dark:text-brand-400"
                >
                  virustotal.com
                </a>
                .
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {virusTotalQuery.data?.configured ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                Configurada
                {virusTotalQuery.data.maskedKey && (
                  <span className="font-mono text-[11px] opacity-85">
                    ({virusTotalQuery.data.maskedKey})
                  </span>
                )}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                <KeyRound className="h-3.5 w-3.5" />
                Não configurada
              </span>
            )}
          </div>
        </div>

        {vtMessage && (
          <div
            className={
              vtMessage.type === 'success'
                ? 'rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200'
                : 'rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-900 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200'
            }
          >
            {vtMessage.text}
          </div>
        )}

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label htmlFor="virustotal-api-key" className="iw-label">
              API Key do VirusTotal
            </label>
            <input
              id="virustotal-api-key"
              type="password"
              autoComplete="off"
              value={vtApiKey}
              onChange={(e) => setVtApiKey(e.target.value)}
              placeholder={
                virusTotalQuery.data?.configured
                  ? 'Cole uma nova API Key para substituir a atual...'
                  : 'Cole sua API Key gratuita do virustotal.com...'
              }
              className="iw-input font-mono text-xs"
            />
          </div>

          <button
            type="submit"
            disabled={saveVirusTotalMutation.isPending || !vtApiKey.trim()}
            className="iw-btn-primary inline-flex h-10 shrink-0 items-center gap-1.5 px-4 text-xs font-semibold"
          >
            <Save className="h-4 w-4" />
            {saveVirusTotalMutation.isPending ? 'Salvando...' : 'Salvar API Key'}
          </button>
        </div>

        <p className="rounded-lg bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-400">
          O InfraWatch envia apenas o hash SHA-256 dos executáveis (nunca faz upload de arquivos da empresa) e mantém cache local de 24h.
        </p>
      </form>

      {/* Inteligência Artificial (Análise de Eventos) */}
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          saveAiConfigMutation.mutate();
        }}
        className="iw-card max-w-3xl space-y-4 p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div className="flex items-start gap-2.5">
            <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-brand-600 dark:text-brand-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Inteligência Artificial (Análise de Eventos)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Conecte um provedor de IA para gerar diagnóstico técnico, causa raiz e passo a passo de resolução diretamente na tela de Eventos.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {aiConfigQuery.data?.configured ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                Configurada
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                <Sparkles className="h-3.5 w-3.5" />
                Usando Motor Local
              </span>
            )}
          </div>
        </div>

        {aiMessage && (
          <div
            className={
              aiMessage.type === 'success'
                ? 'rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200'
                : 'rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-900 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200'
            }
          >
            {aiMessage.text}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="ai-provider" className="iw-label">
              Provedor de IA
            </label>
            <select
              id="ai-provider"
              value={aiProvider}
              onChange={(e) => setAiProvider(e.target.value as 'Gemini' | 'OpenAI' | 'Grok')}
              className="iw-input text-xs"
            >
              <option value="Gemini">Gemini (Google Gemini)</option>
              <option value="OpenAI">OpenAI (ChatGPT)</option>
              <option value="Grok">Grok (xAI)</option>
            </select>
          </div>

          <div>
            <label htmlFor="ai-model" className="iw-label">
              Modelo
            </label>
            <select
              id="ai-model"
              name="ai-model-select"
              value={aiModel}
              onChange={(e) => setAiModel(e.target.value)}
              className="iw-input font-mono text-xs"
            >
              <option value="">Padrão recomendado ({aiModelPlaceholder})</option>
              {aiProvider === 'Gemini' && (
                <>
                  <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Recomendado)</option>
                  <option value="gemini-2.5-flash">gemini-2.5-flash</option>
                  <option value="gemini-2.5-pro">gemini-2.5-pro</option>
                  <option value="gemini-2.0-flash">gemini-2.0-flash</option>
                </>
              )}
              {aiProvider === 'OpenAI' && (
                <>
                  <option value="gpt-4o-mini">gpt-4o-mini (Recomendado)</option>
                  <option value="gpt-4o">gpt-4o</option>
                  <option value="gpt-4.1-mini">gpt-4.1-mini</option>
                  <option value="gpt-4.1">gpt-4.1</option>
                </>
              )}
              {aiProvider === 'Grok' && (
                <>
                  <option value="grok-3-mini">grok-3-mini (Recomendado)</option>
                  <option value="grok-3">grok-3</option>
                  <option value="grok-2-latest">grok-2-latest</option>
                </>
              )}
            </select>
          </div>
        </div>

        <div className="space-y-3">
          <div>
            <label htmlFor="ai-api-key" className="iw-label">
              API Key do Provedor
            </label>
            <input
              id="ai-api-key"
              name="ai-provider-api-key"
              type="password"
              autoComplete="new-password"
              data-lpignore="true"
              value={aiApiKey}
              onChange={(e) => setAiApiKey(e.target.value)}
              placeholder={
                aiConfigQuery.data?.configured
                  ? 'Cole uma nova API Key para substituir a atual (ou deixe em branco para manter)...'
                  : 'Cole sua API Key do provedor selecionado...'
              }
              className="iw-input font-mono text-xs"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saveAiConfigMutation.isPending}
              className="iw-btn-primary inline-flex h-10 shrink-0 items-center gap-1.5 px-4 text-xs font-semibold"
            >
              <Save className="h-4 w-4" />
              {saveAiConfigMutation.isPending ? 'Salvando...' : 'Salvar Configuração de IA'}
            </button>
          </div>
        </div>
      </form>

      {/* Platform Policies Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveMutation.mutate();
        }}
        className="iw-card max-w-3xl space-y-5 p-6"
      >
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Políticas de Retenção e Detecção
          </h2>
          <p className="text-xs text-slate-500">
            Defina janelas de retenção para TimescaleDB/PostgreSQL e regras globais de confirmação de hardware.
          </p>
        </div>

        {message && (
          <div className="rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-xs font-medium text-brand-900 dark:border-brand-900 dark:bg-brand-950/50 dark:text-brand-200">
            {message}
          </div>
        )}

        <div className="space-y-2.5">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Tempo de Retenção por Tipo de Informação (Banco de Dados)
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[
              {
                label: 'Amostras de Métricas (metric_samples)',
                desc: 'Histórico de sensores, CPU, RAM, disco e temperatura.',
                value: settings.retentionTelemetryDays,
                onChange: (v: number) => setSettings((s) => ({ ...s, retentionTelemetryDays: v })),
              },
              {
                label: 'Métricas Brutas do Host (host_metrics_raw)',
                desc: 'Coletas detalhadas em alta frequência por computador.',
                value: settings.retentionHostMetricsDays,
                onChange: (v: number) => setSettings((s) => ({ ...s, retentionHostMetricsDays: v })),
              },
              {
                label: 'Métricas de Rede (interface_metrics_raw)',
                desc: 'Tráfego de download/upload por interface de rede.',
                value: settings.retentionInterfaceMetricsDays,
                onChange: (v: number) => setSettings((s) => ({ ...s, retentionInterfaceMetricsDays: v })),
              },
              {
                label: 'Snapshots de Inventário (asset_inventory_snapshots)',
                desc: 'Fotos históricas de hardware e software instalado.',
                value: settings.retentionInventorySnapshotsDays,
                onChange: (v: number) => setSettings((s) => ({ ...s, retentionInventorySnapshotsDays: v })),
              },
              {
                label: 'Alertas (alert_events)',
                desc: 'Histórico de alertas disparados e resolvidos.',
                value: settings.retentionAlertsDays,
                onChange: (v: number) => setSettings((s) => ({ ...s, retentionAlertsDays: v })),
              },
              {
                label: 'Eventos do Windows (events)',
                desc: 'Logs coletados do Visualizador de Eventos.',
                value: settings.retentionEventsDays,
                onChange: (v: number) => setSettings((s) => ({ ...s, retentionEventsDays: v })),
              },
              {
                label: 'Logs de Auditoria (audit_logs)',
                desc: 'Ações administrativas, logins e alterações de configuração.',
                value: settings.retentionAuditDays,
                onChange: (v: number) => setSettings((s) => ({ ...s, retentionAuditDays: v })),
              },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/50"
              >
                <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {item.label}
                </label>
                <p className="mb-2 text-[11px] text-slate-500 dark:text-slate-400">
                  {item.desc}
                </p>
                <select
                  className="iw-input font-mono text-xs"
                  value={item.value}
                  onChange={(e) => item.onChange(Number(e.target.value))}
                >
                  <option value={7}>7 dias</option>
                  <option value={15}>15 dias</option>
                  <option value={30}>30 dias (1 mês)</option>
                  <option value={60}>60 dias (2 meses)</option>
                  <option value={90}>90 dias (3 meses)</option>
                  <option value={180}>180 dias (6 meses)</option>
                  <option value={365}>365 dias (1 ano)</option>
                  <option value={730}>730 dias (2 anos)</option>
                  <option value={1825}>1825 dias (5 anos)</option>
                </select>
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="iw-label">Tempo para Offline (seg)</label>
            <input
              type="number"
              min={30}
              max={3600}
              className="iw-input font-mono"
              value={settings.offlineThresholdSeconds}
              onChange={(e) => setSettings((s) => ({ ...s, offlineThresholdSeconds: Number(e.target.value) }))}
            />
          </div>
          <div>
            <label className="iw-label">Confirmações de Hardware</label>
            <input
              type="number"
              min={1}
              max={10}
              className="iw-input font-mono"
              value={settings.hardwareChangeConfirmationsRequired}
              onChange={(e) =>
                setSettings((s) => ({ ...s, hardwareChangeConfirmationsRequired: Number(e.target.value) }))
              }
            />
          </div>
          <div>
            <label className="iw-label">Perfil Padrão de Agente</label>
            <select
              className="iw-input"
              value={settings.defaultMonitoringProfile}
              onChange={(e) =>
                setSettings((s) => ({ ...s, defaultMonitoringProfile: e.target.value as MonitoringProfile }))
              }
            >
              <option value="Eco">Eco</option>
              <option value="Standard">Padrão</option>
              <option value="Intensive">Intensivo</option>
              <option value="Server">Servidor</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <input
            id="allowSelfEnrollment"
            type="checkbox"
            checked={settings.allowSelfEnrollment}
            onChange={(e) => setSettings((s) => ({ ...s, allowSelfEnrollment: e.target.checked }))}
            className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
          />
          <label htmlFor="allowSelfEnrollment" className="text-sm text-slate-700 dark:text-slate-300">
            Permitir pareamento de novos agentes Windows via tokens temporários
          </label>
        </div>

        <div className="flex justify-end pt-2">
          <button type="submit" disabled={saveMutation.isPending} className="iw-btn-primary">
            <Save className="h-4 w-4" />
            {saveMutation.isPending ? 'Salvando...' : 'Salvar Configurações'}
          </button>
        </div>
      </form>
    </div>
  );
}
