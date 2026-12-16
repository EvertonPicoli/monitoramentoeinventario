import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Activity, Building2, CheckCircle2, Globe, RefreshCw, Save, XCircle } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { SemanticBadge } from '@/components/ui/StatusBadge';
import { AgentIntervalsPanel } from '@/components/settings/AgentIntervalsPanel';
import type {
  Company,
  MonitoringProfile,
  PlatformObservability,
  PlatformSettings,
  SettingsListResponse,
} from '@/types/api';

const DEFAULT_SETTINGS: PlatformSettings = {
  retentionTelemetryDays: 90,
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

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="iw-label">Retenção Telemetria (dias)</label>
            <input
              type="number"
              min={7}
              max={3650}
              className="iw-input font-mono"
              value={settings.retentionTelemetryDays}
              onChange={(e) => setSettings((s) => ({ ...s, retentionTelemetryDays: Number(e.target.value) }))}
            />
          </div>
          <div>
            <label className="iw-label">Retenção Eventos (dias)</label>
            <input
              type="number"
              min={7}
              max={3650}
              className="iw-input font-mono"
              value={settings.retentionEventsDays}
              onChange={(e) => setSettings((s) => ({ ...s, retentionEventsDays: Number(e.target.value) }))}
            />
          </div>
          <div>
            <label className="iw-label">Retenção Auditoria (dias)</label>
            <input
              type="number"
              min={30}
              max={3650}
              className="iw-input font-mono"
              value={settings.retentionAuditDays}
              onChange={(e) => setSettings((s) => ({ ...s, retentionAuditDays: Number(e.target.value) }))}
            />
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
