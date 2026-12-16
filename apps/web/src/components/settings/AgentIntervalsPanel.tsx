import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Building2,
  CheckCircle2,
  Clock,
  Flame,
  Globe,
  HardDrive,
  Info,
  Laptop,
  Leaf,
  Package,
  RotateCcw,
  Save,
  Server,
  Shield,
  Sliders,
  Zap,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { cn, formatDateTime } from '@/lib/format';
import { SemanticBadge } from '@/components/ui/StatusBadge';
import { ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type {
  AgentIntervalConfig,
  MonitoringProfile,
  UpsertAgentIntervalConfigRequest,
} from '@/types/api';

interface IntervalFormState {
  profile: MonitoringProfile;
  criticalSensorsSeconds: number;
  performanceSeconds: number;
  networkSeconds: number;
  heartbeatSeconds: number;
  batchSendSeconds: number;
  smartMinutes: number;
  servicesSeconds: number;
  securityMinutes: number;
  hardwareInventoryHours: number;
  softwareInventoryHours: number;
}

interface PresetDefinition {
  id: MonitoringProfile;
  label: string;
  tagline: string;
  summary: string;
  icon: typeof Leaf;
  values?: Omit<IntervalFormState, 'profile'>;
}

const PRESETS: PresetDefinition[] = [
  {
    id: 'Eco',
    label: 'Econômico',
    tagline: 'Mínimo consumo de CPU e rede',
    summary: 'Sensores 30s · Envio 60s · SMART 15min · Inv. 12h/48h',
    icon: Leaf,
    values: {
      criticalSensorsSeconds: 30,
      performanceSeconds: 30,
      networkSeconds: 30,
      heartbeatSeconds: 60,
      batchSendSeconds: 60,
      smartMinutes: 15,
      servicesSeconds: 120,
      securityMinutes: 15,
      hardwareInventoryHours: 12,
      softwareInventoryHours: 48,
    },
  },
  {
    id: 'Standard',
    label: 'Padrão',
    tagline: 'Equilíbrio corporativo recomendado',
    summary: 'Sensores 5s · Desemp. 10s · Envio 30s · SMART 5min',
    icon: Zap,
    values: {
      criticalSensorsSeconds: 5,
      performanceSeconds: 10,
      networkSeconds: 15,
      heartbeatSeconds: 30,
      batchSendSeconds: 30,
      smartMinutes: 5,
      servicesSeconds: 60,
      securityMinutes: 5,
      hardwareInventoryHours: 6,
      softwareInventoryHours: 24,
    },
  },
  {
    id: 'Intensive',
    label: 'Intensivo',
    tagline: 'Alta granularidade para diagnóstico',
    summary: 'Sensores 5s · Envio 10s · Heartbeat 15s · SMART 2min',
    icon: Flame,
    values: {
      criticalSensorsSeconds: 5,
      performanceSeconds: 5,
      networkSeconds: 5,
      heartbeatSeconds: 15,
      batchSendSeconds: 10,
      smartMinutes: 2,
      servicesSeconds: 30,
      securityMinutes: 3,
      hardwareInventoryHours: 3,
      softwareInventoryHours: 12,
    },
  },
  {
    id: 'Server',
    label: 'Servidor',
    tagline: 'Foco em serviços críticos e discos',
    summary: 'Sensores 10s · Envio 20s · Serviços 30s · SMART 5min',
    icon: Server,
    values: {
      criticalSensorsSeconds: 10,
      performanceSeconds: 10,
      networkSeconds: 10,
      heartbeatSeconds: 20,
      batchSendSeconds: 20,
      smartMinutes: 5,
      servicesSeconds: 30,
      securityMinutes: 5,
      hardwareInventoryHours: 6,
      softwareInventoryHours: 24,
    },
  },
  {
    id: 'Custom',
    label: 'Personalizado',
    tagline: 'Ajuste manual por categoria',
    summary: 'Ativado automaticamente ao editar qualquer intervalo',
    icon: Sliders,
  },
];

const DEFAULT_FORM: IntervalFormState = {
  profile: 'Standard',
  criticalSensorsSeconds: 5,
  performanceSeconds: 10,
  networkSeconds: 15,
  heartbeatSeconds: 30,
  batchSendSeconds: 30,
  smartMinutes: 5,
  servicesSeconds: 60,
  securityMinutes: 5,
  hardwareInventoryHours: 6,
  softwareInventoryHours: 24,
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function configToForm(config: AgentIntervalConfig): IntervalFormState {
  return {
    profile: config.profile || 'Standard',
    criticalSensorsSeconds: clamp(config.criticalSensorsSeconds, 5, 3600),
    performanceSeconds: clamp(config.performanceSeconds, 5, 3600),
    networkSeconds: clamp(config.networkSeconds, 5, 3600),
    heartbeatSeconds: clamp(config.heartbeatSeconds, 10, 600),
    batchSendSeconds: clamp(config.batchSendSeconds, 5, 600),
    smartMinutes: clamp(Math.round((config.smartSeconds || 300) / 60), 1, 1440),
    servicesSeconds: clamp(config.servicesSeconds, 15, 3600),
    securityMinutes: clamp(Math.round((config.securitySeconds || 300) / 60), 1, 1440),
    hardwareInventoryHours: clamp(config.hardwareInventoryHours, 1, 168),
    softwareInventoryHours: clamp(config.softwareInventoryHours, 1, 720),
  };
}

export interface AgentIntervalsPanelProps {
  companyId?: string | null;
  deviceId?: string | null;
  companyName?: string | null;
  deviceName?: string | null;
  headerAction?: React.ReactNode;
  className?: string;
}

export function AgentIntervalsPanel({
  companyId,
  deviceId,
  companyName,
  deviceName,
  headerAction,
  className,
}: AgentIntervalsPanelProps) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<IntervalFormState>(DEFAULT_FORM);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isDirty, setIsDirty] = useState(false);

  const normalizedCompanyId = companyId || undefined;
  const normalizedDeviceId = deviceId || undefined;

  const targetScope: 'Global' | 'Company' | 'Device' = normalizedDeviceId
    ? 'Device'
    : normalizedCompanyId
      ? 'Company'
      : 'Global';

  const queryKey = [
    'agent-interval-config',
    normalizedCompanyId ?? 'global',
    normalizedDeviceId ?? 'none',
  ] as const;

  const configQuery = useQuery({
    queryKey,
    queryFn: async (): Promise<AgentIntervalConfig> => {
      const raw = await api.get<
        | AgentIntervalConfig
        | { effective?: AgentIntervalConfig; isInherited?: boolean; scope?: AgentIntervalConfig['scope'] }
      >('/api/v1/agent-configurations', {
        companyId: normalizedCompanyId,
        deviceId: normalizedDeviceId,
      });
      if (raw && typeof raw === 'object' && 'effective' in raw && raw.effective) {
        return {
          ...raw.effective,
          isInherited: raw.isInherited ?? raw.effective.isInherited,
          scope: raw.scope ?? raw.effective.scope,
        };
      }
      return raw as AgentIntervalConfig;
    },
    retry: 1,
  });

  useEffect(() => {
    if (configQuery.data) {
      setForm(configToForm(configQuery.data));
      setIsDirty(false);
    }
  }, [configQuery.data]);

  useEffect(() => {
    setFeedback(null);
  }, [normalizedCompanyId, normalizedDeviceId]);

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload: UpsertAgentIntervalConfigRequest = {
        companyId: normalizedCompanyId ?? null,
        deviceId: normalizedDeviceId ?? null,
        profile: form.profile,
        criticalSensorsSeconds: clamp(form.criticalSensorsSeconds, 5, 3600),
        performanceSeconds: clamp(form.performanceSeconds, 5, 3600),
        networkSeconds: clamp(form.networkSeconds, 5, 3600),
        heartbeatSeconds: clamp(form.heartbeatSeconds, 10, 600),
        batchSendSeconds: clamp(form.batchSendSeconds, 5, 600),
        smartSeconds: clamp(form.smartMinutes, 1, 1440) * 60,
        servicesSeconds: clamp(form.servicesSeconds, 15, 3600),
        securitySeconds: clamp(form.securityMinutes, 1, 1440) * 60,
        hardwareInventoryHours: clamp(form.hardwareInventoryHours, 1, 168),
        softwareInventoryHours: clamp(form.softwareInventoryHours, 1, 720),
      };
      return api.put<AgentIntervalConfig>('/api/v1/agent-configurations', payload);
    },
    onSuccess: (updated) => {
      if (updated) {
        setForm(configToForm(updated));
      }
      setIsDirty(false);
      setFeedback({
        type: 'success',
        text: 'Intervalos salvos com sucesso. Os agentes sincronizarão a nova versão automaticamente.',
      });
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: (err) => {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao salvar intervalos do agente.',
      });
    },
  });

  const revertMutation = useMutation({
    mutationFn: () =>
      api.delete<AgentIntervalConfig | void>('/api/v1/agent-configurations', {
        params: {
          companyId: normalizedCompanyId,
          deviceId: normalizedDeviceId,
        },
      }),
    onSuccess: () => {
      setIsDirty(false);
      setFeedback({
        type: 'success',
        text: 'Personalização removida. Este escopo voltou a herdar os intervalos padrão.',
      });
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: (err) => {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao reverter para o padrão herdado.',
      });
    },
  });

  const handleSelectPreset = (preset: PresetDefinition) => {
    setFeedback(null);
    setIsDirty(true);
    if (preset.values) {
      setForm({
        profile: preset.id,
        ...preset.values,
      });
    } else {
      setForm((prev) => ({ ...prev, profile: 'Custom' }));
    }
  };

  const handleNumberChange = (field: keyof Omit<IntervalFormState, 'profile'>, rawValue: string) => {
    const parsed = Number(rawValue);
    setFeedback(null);
    setIsDirty(true);
    setForm((prev) => ({
      ...prev,
      profile: 'Custom',
      [field]: Number.isNaN(parsed) ? 0 : parsed,
    }));
  };

  const config = configQuery.data;
  const canRevert =
    targetScope !== 'Global' && Boolean(config) && !config!.isInherited;

  const renderScopeBadge = () => {
    if (!config) return null;

    if (config.isInherited) {
      const inheritedFrom =
        config.scope === 'Company'
          ? 'Herdada (Empresa)'
          : config.scope === 'Global'
            ? 'Herdada (Global)'
            : 'Herdada';
      return (
        <SemanticBadge
          tone="unavailable"
          label={inheritedFrom}
          icon={<Clock className="h-3.5 w-3.5" />}
        />
      );
    }

    if (config.scope === 'Device' || targetScope === 'Device') {
      return (
        <SemanticBadge
          tone="info"
          label="Personalizada deste Equipamento"
          icon={<Laptop className="h-3.5 w-3.5" />}
        />
      );
    }

    if (config.scope === 'Company' || targetScope === 'Company') {
      return (
        <SemanticBadge
          tone="attention"
          label="Personalizada da Empresa"
          icon={<Building2 className="h-3.5 w-3.5" />}
        />
      );
    }

    return (
      <SemanticBadge
        tone="normal"
        label="Global"
        icon={<Globe className="h-3.5 w-3.5" />}
      />
    );
  };

  const scopeTitle =
    targetScope === 'Device'
      ? `Intervalos de Coleta & Envio${deviceName ? ` — ${deviceName}` : ''}`
      : targetScope === 'Company'
        ? `Intervalos de Coleta & Envio${companyName ? ` — ${companyName}` : ''}`
        : 'Intervalos de Coleta & Envio dos Agentes';

  const scopeDescription =
    targetScope === 'Device'
      ? 'Controle a cadência de coleta de sensores, SMART, segurança e envio de telemetria exclusivamente para este equipamento.'
      : targetScope === 'Company'
        ? 'Defina intervalos específicos para todos os equipamentos desta empresa ou mantenha a herança do padrão global.'
        : 'Configure a frequência padrão de coleta e envio de telemetria para toda a frota de agentes Windows.';

  return (
    <section className={cn('iw-card overflow-hidden', className)}>
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 p-5 dark:border-slate-800">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Clock className="h-5 w-5 text-brand-600 dark:text-brand-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">{scopeTitle}</h2>
            {renderScopeBadge()}
            {config && (
              <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                v{config.configurationVersion}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {scopeDescription}
            {config?.updatedAtUtc ? ` · Atualizado em ${formatDateTime(config.updatedAtUtc)}` : ''}
          </p>
        </div>

        {headerAction && <div className="shrink-0">{headerAction}</div>}
      </div>

      {/* Body */}
      <div className="p-5">
        {configQuery.isLoading ? (
          <LoadingState message="Carregando intervalos do agente..." />
        ) : configQuery.isError ? (
          <ErrorState
            error={configQuery.error}
            onRetry={() => void configQuery.refetch()}
          />
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveMutation.mutate();
            }}
            className="space-y-6"
          >
            {/* Hot-reload info banner */}
            <div className="flex items-start gap-2.5 rounded-lg border border-blue-200/80 bg-blue-50/70 px-4 py-3 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
              <span>
                Os agentes aplicam automaticamente os novos intervalos na próxima sincronização, sem
                necessidade de reiniciar o computador ou interromper o serviço.
              </span>
            </div>

            {feedback && (
              <div
                className={cn(
                  'flex items-center gap-2 rounded-lg border px-4 py-3 text-xs font-medium',
                  feedback.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300'
                )}
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{feedback.text}</span>
              </div>
            )}

            {/* Quick Profile Cards */}
            <div>
              <div className="mb-2.5 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Perfis Rápidos (1 clique)
                </h3>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  Editar qualquer campo ativa o perfil Personalizado
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
                {PRESETS.map((preset) => {
                  const Icon = preset.icon;
                  const active = form.profile === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectPreset(preset)}
                      className={cn(
                        'flex flex-col items-start rounded-xl border p-3.5 text-left transition focus:outline-none focus:ring-2 focus:ring-brand-500/40',
                        active
                          ? 'border-brand-600 bg-brand-50/70 ring-1 ring-brand-600/20 dark:border-brand-500 dark:bg-brand-950/40'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900/40 dark:hover:border-slate-700 dark:hover:bg-slate-800/50'
                      )}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span
                          className={cn(
                            'inline-flex h-7 w-7 items-center justify-center rounded-lg',
                            active
                              ? 'bg-brand-600 text-white'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                          )}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        {active && (
                          <span className="rounded-full bg-brand-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                            Ativo
                          </span>
                        )}
                      </div>
                      <p className="mt-2.5 text-sm font-semibold text-slate-900 dark:text-white">
                        {preset.label}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {preset.tagline}
                      </p>
                      <p className="mt-2 font-mono text-[10px] leading-relaxed text-slate-400 dark:text-slate-500">
                        {preset.summary}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Block 1: Telemetria & Comunicação em Tempo Real */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-900/40">
              <div className="mb-4 flex items-center gap-2">
                <Activity className="h-4 w-4 text-brand-600 dark:text-brand-400" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    1. Telemetria &amp; Comunicação em Tempo Real
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Frequência de leitura de sensores e envio de pacotes do agente ao servidor.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <IntervalField
                  id="criticalSensorsSeconds"
                  label="Sensores Críticos"
                  hint="CPU / Temp. / GPU / Fans (mín. 5s)"
                  unit="seg"
                  min={5}
                  max={3600}
                  value={form.criticalSensorsSeconds}
                  onChange={(val) => handleNumberChange('criticalSensorsSeconds', val)}
                />
                <IntervalField
                  id="performanceSeconds"
                  label="Desempenho"
                  hint="CPU / RAM / Disco (mín. 5s)"
                  unit="seg"
                  min={5}
                  max={3600}
                  value={form.performanceSeconds}
                  onChange={(val) => handleNumberChange('performanceSeconds', val)}
                />
                <IntervalField
                  id="networkSeconds"
                  label="Rede"
                  hint="Tráfego / Latência (mín. 5s)"
                  unit="seg"
                  min={5}
                  max={3600}
                  value={form.networkSeconds}
                  onChange={(val) => handleNumberChange('networkSeconds', val)}
                />
                <IntervalField
                  id="heartbeatSeconds"
                  label="Heartbeat"
                  hint="Sinal de vida online (mín. 10s)"
                  unit="seg"
                  min={10}
                  max={600}
                  value={form.heartbeatSeconds}
                  onChange={(val) => handleNumberChange('heartbeatSeconds', val)}
                />
                <IntervalField
                  id="batchSendSeconds"
                  label="Envio Agrupado"
                  hint="Fila → Servidor (mín. 5s)"
                  unit="seg"
                  min={5}
                  max={600}
                  value={form.batchSendSeconds}
                  onChange={(val) => handleNumberChange('batchSendSeconds', val)}
                />
              </div>
            </div>

            {/* Block 2 & Block 3 side by side on large screens */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* Block 2: Saúde de Discos, Serviços & Segurança */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-900/40 lg:col-span-7">
                <div className="mb-4 flex items-center gap-2">
                  <div className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
                    <HardDrive className="h-4 w-4" />
                    <Shield className="h-3.5 w-3.5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      2. Saúde de Discos, Serviços &amp; Segurança
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Coletas periódicas de SMART/NVMe, serviços Windows e postura de proteção.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <IntervalField
                    id="smartMinutes"
                    label="Saúde de Discos"
                    hint="SMART / NVMe / Bad Blocks (mín. 1 min)"
                    unit="min"
                    min={1}
                    max={1440}
                    value={form.smartMinutes}
                    onChange={(val) => handleNumberChange('smartMinutes', val)}
                  />
                  <IntervalField
                    id="servicesSeconds"
                    label="Serviços & Eventos"
                    hint="Serviços críticos e Event Log (mín. 15s)"
                    unit="seg"
                    min={15}
                    max={3600}
                    value={form.servicesSeconds}
                    onChange={(val) => handleNumberChange('servicesSeconds', val)}
                  />
                  <IntervalField
                    id="securityMinutes"
                    label="Postura de Segurança"
                    hint="Defender / Firewall / BitLocker (mín. 1 min)"
                    unit="min"
                    min={1}
                    max={1440}
                    value={form.securityMinutes}
                    onChange={(val) => handleNumberChange('securityMinutes', val)}
                  />
                </div>
              </div>

              {/* Block 3: Inventário Patrimonial */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-900/40 lg:col-span-5">
                <div className="mb-4 flex items-center gap-2">
                  <Package className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      3. Inventário Patrimonial
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Varredura completa de componentes físicos e softwares instalados.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <IntervalField
                    id="hardwareInventoryHours"
                    label="Inventário de Hardware"
                    hint="Placa, RAM, discos, seriais (mín. 1h)"
                    unit="horas"
                    min={1}
                    max={168}
                    value={form.hardwareInventoryHours}
                    onChange={(val) => handleNumberChange('hardwareInventoryHours', val)}
                  />
                  <IntervalField
                    id="softwareInventoryHours"
                    label="Inventário de Software"
                    hint="Programas e versões (mín. 1h)"
                    unit="horas"
                    min={1}
                    max={720}
                    value={form.softwareInventoryHours}
                    onChange={(val) => handleNumberChange('softwareInventoryHours', val)}
                  />
                </div>
              </div>
            </div>

            {/* Footer actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {isDirty ? (
                  <span className="font-medium text-amber-600 dark:text-amber-400">
                    Há alterações não salvas nos intervalos.
                  </span>
                ) : (
                  <span>
                    Perfil ativo:{' '}
                    <strong className="text-slate-700 dark:text-slate-200">
                      {PRESETS.find((p) => p.id === form.profile)?.label ?? form.profile}
                    </strong>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {canRevert && (
                  <button
                    type="button"
                    disabled={revertMutation.isPending || saveMutation.isPending}
                    onClick={() => revertMutation.mutate()}
                    className="iw-btn-secondary"
                  >
                    <RotateCcw className="h-4 w-4" />
                    {revertMutation.isPending ? 'Revertendo...' : 'Voltar ao Padrão Herdado'}
                  </button>
                )}

                <button
                  type="submit"
                  disabled={saveMutation.isPending || revertMutation.isPending}
                  className="iw-btn-primary"
                >
                  <Save className="h-4 w-4" />
                  {saveMutation.isPending ? 'Salvando...' : 'Salvar Intervalos'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}

interface IntervalFieldProps {
  id: string;
  label: string;
  hint: string;
  unit: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: string) => void;
}

function IntervalField({ id, label, hint, unit, min, max, value, onChange }: IntervalFieldProps) {
  return (
    <div className="flex flex-col justify-between">
      <div>
        <label htmlFor={id} className="iw-label mb-1">
          {label}
        </label>
        <p className="mb-2 text-[11px] leading-snug text-slate-500 dark:text-slate-400">{hint}</p>
      </div>
      <div className="relative flex items-center">
        <input
          id={id}
          type="number"
          min={min}
          max={max}
          required
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="iw-input pr-14 font-mono tabular-nums"
        />
        <span className="pointer-events-none absolute right-3 text-xs font-medium text-slate-400 dark:text-slate-500">
          {unit}
        </span>
      </div>
    </div>
  );
}
