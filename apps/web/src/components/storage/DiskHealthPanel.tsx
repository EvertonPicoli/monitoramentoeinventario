import { useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Gauge,
  HardDrive,
  HelpCircle,
  ShieldCheck,
  Thermometer,
  XCircle,
} from 'lucide-react';
import { cn, formatBytes, formatRelativeTime } from '@/lib/format';
import { BitLockerStatusBadge, DiskRiskBadge } from '@/components/ui/StatusBadge';
import type { DiskHealthItem, DiskHealthRiskLevel, DiskSmartAttribute } from '@/types/api';

function formatCount(value?: number | null): string {
  if (value === undefined || value === null || Number.isNaN(value)) return '—';
  return value.toLocaleString('pt-BR');
}

function formatHours(hours?: number | null): string {
  if (hours === undefined || hours === null || Number.isNaN(hours)) return '—';
  const days = Math.floor(hours / 24);
  if (days > 0) return `${hours.toLocaleString('pt-BR')} h (${days.toLocaleString('pt-BR')}d)`;
  return `${hours.toLocaleString('pt-BR')} h`;
}

function formatLatencyMs(ms?: number | null): string {
  if (ms === undefined || ms === null || Number.isNaN(ms)) return '—';
  return `${ms.toFixed(1)} ms`;
}

function formatHexId(attr: DiskSmartAttribute): string {
  if (attr.hexId) return attr.hexId;
  return `0x${attr.id.toString(16).toUpperCase().padStart(2, '0')}`;
}

export function diskScoreColors(score: number, riskLevel?: DiskHealthRiskLevel | string) {
  if (riskLevel === 'Critical' || score < 45) {
    return {
      text: 'text-red-600 dark:text-red-400',
      bar: 'bg-red-500',
      ring: 'border-red-200 bg-red-50/70 dark:border-red-900/70 dark:bg-red-950/40',
    };
  }
  if (riskLevel === 'Warning' || score < 65) {
    return {
      text: 'text-orange-600 dark:text-orange-400',
      bar: 'bg-orange-500',
      ring: 'border-orange-200 bg-orange-50/70 dark:border-orange-900/70 dark:bg-orange-950/40',
    };
  }
  if (riskLevel === 'Attention' || score < 85) {
    return {
      text: 'text-amber-600 dark:text-amber-400',
      bar: 'bg-amber-500',
      ring: 'border-amber-200 bg-amber-50/70 dark:border-amber-900/70 dark:bg-amber-950/40',
    };
  }
  if (riskLevel === 'Unknown') {
    return {
      text: 'text-slate-600 dark:text-slate-300',
      bar: 'bg-slate-400',
      ring: 'border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/50',
    };
  }
  return {
    text: 'text-emerald-600 dark:text-emerald-400',
    bar: 'bg-emerald-500',
    ring: 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-900/70 dark:bg-emerald-950/40',
  };
}

function getPredictionBannerMeta(riskLevel: DiskHealthRiskLevel | string, predictFailure: boolean) {
  if (riskLevel === 'Critical' || predictFailure) {
    return {
      title: 'Falha Iminente Detectada — Backup e Substituição Urgentes',
      className:
        'border-red-200 bg-red-50 text-red-900 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-200',
      icon: <XCircle className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />,
    };
  }
  if (riskLevel === 'Warning') {
    return {
      title: 'Risco Elevado de Degradação — Monitorar e Planejar Troca',
      className:
        'border-orange-200 bg-orange-50 text-orange-900 dark:border-orange-900/70 dark:bg-orange-950/50 dark:text-orange-200',
      icon: <AlertTriangle className="h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400" />,
    };
  }
  if (riskLevel === 'Attention') {
    return {
      title: 'Atenção Recomendada — Sinais Iniciais de Desgaste ou Erro',
      className:
        'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-200',
      icon: <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />,
    };
  }
  if (riskLevel === 'Healthy') {
    return {
      title: 'Predição de Saúde: Disco Operando Dentro dos Parâmetros Normais',
      className:
        'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200',
      icon: <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />,
    };
  }
  return {
    title: 'Diagnóstico SMART Indeterminado',
    className:
      'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300',
    icon: <HelpCircle className="h-4 w-4 shrink-0 text-slate-500" />,
  };
}

function MetricRow({
  label,
  value,
  tone = 'default',
  sublabel,
}: {
  label: string;
  value: string;
  tone?: 'default' | 'good' | 'warn' | 'danger';
  sublabel?: string;
}) {
  const valueClass =
    tone === 'danger'
      ? 'text-red-600 dark:text-red-400 font-bold'
      : tone === 'warn'
        ? 'text-orange-600 dark:text-orange-400 font-bold'
        : tone === 'good'
          ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
          : 'text-slate-900 dark:text-slate-100 font-semibold';

  return (
    <div className="flex items-baseline justify-between gap-2 py-1 text-xs">
      <span className="text-slate-500 dark:text-slate-400">
        {label}
        {sublabel && <span className="ml-1 font-mono text-[10px] text-slate-400">({sublabel})</span>}
      </span>
      <span className={cn('font-mono tabular-nums text-right', valueClass)}>{value}</span>
    </div>
  );
}

function DiskHealthCard({ disk }: { disk: DiskHealthItem }) {
  const [showSmart, setShowSmart] = useState(false);

  const score = Math.max(0, Math.min(100, Math.round(disk.healthScore ?? 0)));
  const colors = diskScoreColors(score, disk.riskLevel);
  const banner = getPredictionBannerMeta(disk.riskLevel, disk.predictFailure);
  const attributes = disk.rawSmartAttributes ?? [];

  const reallocated = disk.reallocatedSectorCount ?? 0;
  const pending = disk.currentPendingSectorCount ?? 0;
  const uncorrectable = disk.offlineUncorrectableCount ?? 0;
  const nvmeMediaErrors = disk.mediaAndDataIntegrityErrors ?? 0;

  const readUnc = disk.readErrorsUncorrected ?? 0;
  const writeUnc = disk.writeErrorsUncorrected ?? 0;
  const crcErrors = disk.crcErrorCount ?? 0;

  const tempTone =
    disk.temperatureC != null
      ? disk.temperatureC >= 60
        ? 'danger'
        : disk.temperatureC >= 50
          ? 'warn'
          : 'good'
      : 'default';

  const wearTone =
    disk.wearPercentage != null
      ? disk.wearPercentage >= 85
        ? 'danger'
        : disk.wearPercentage >= 65
          ? 'warn'
          : 'default'
      : 'default';

  const spareTone =
    disk.availableSparePercent != null
      ? disk.availableSparePercent <= (disk.availableSpareThresholdPercent ?? 10)
        ? 'danger'
        : disk.availableSparePercent <= 25
          ? 'warn'
          : 'good'
      : 'default';

  const mediaBadge =
    disk.mediaType && disk.mediaType !== 'Unknown'
      ? disk.mediaType
      : disk.interfaceType && disk.interfaceType !== 'Unknown'
        ? disk.interfaceType
        : null;

  return (
    <div className="iw-card overflow-hidden">
      {/* Cabeçalho do Disco */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 bg-slate-50/70 p-5 dark:border-slate-800 dark:bg-slate-900/60">
        <div className="flex min-w-0 items-start gap-3.5">
          <div className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border', colors.ring)}>
            <HardDrive className={cn('h-5 w-5', colors.text)} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {disk.model || `Disco Físico #${disk.diskIndex}`}
              </h3>
              {mediaBadge && (
                <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  {mediaBadge}
                </span>
              )}
              {disk.interfaceType && disk.interfaceType !== 'Unknown' && disk.interfaceType !== mediaBadge && (
                <span className="rounded border border-brand-200 bg-brand-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-brand-700 dark:border-brand-800 dark:bg-brand-950/60 dark:text-brand-300">
                  {disk.interfaceType}
                </span>
              )}
              <DiskRiskBadge riskLevel={disk.riskLevel} />
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span>
                Capacidade: <strong className="font-mono text-slate-700 dark:text-slate-200">{formatBytes(disk.capacityBytes)}</strong>
              </span>
              <span>
                Serial: <strong className="font-mono text-slate-700 dark:text-slate-200">{disk.serialNumber || '—'}</strong>
              </span>
              <span>
                Firmware: <strong className="font-mono text-slate-700 dark:text-slate-200">{disk.firmwareVersion || '—'}</strong>
              </span>
              {disk.devicePath && (
                <span className="font-mono text-[11px] text-slate-400">{disk.devicePath}</span>
              )}
            </div>
          </div>
        </div>

        {/* Score de Saúde (0-100%) */}
        <div className={cn('flex items-center gap-3.5 rounded-xl border px-4 py-2.5', colors.ring)}>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Saúde do Disco
            </p>
            <p className={cn('font-mono text-2xl font-extrabold leading-tight tabular-nums', colors.text)}>
              {score}%
            </p>
          </div>
          <div className="w-20">
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
              <div
                className={cn('h-full rounded-full transition-all', colors.bar)}
                style={{ width: `${score}%` }}
              />
            </div>
            <p className="mt-1 text-right font-mono text-[10px] text-slate-500 dark:text-slate-400">
              Disco #{disk.diskIndex}
            </p>
          </div>
        </div>
      </div>

      {/* Banner de Predição de Falha */}
      <div className={cn('flex items-start gap-2.5 border-b px-5 py-3 text-xs', banner.className)}>
        <div className="mt-0.5">{banner.icon}</div>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{banner.title}</p>
          <p className="mt-0.5 opacity-90">
            {disk.estimatedFailureSummary ||
              (disk.riskLevel === 'Healthy'
                ? 'Sem sinais de bad blocks críticos, falhas de leitura/gravação ou predição negativa SMART.'
                : 'Consulte os blocos de telemetria abaixo para detalhes de integridade.')}
          </p>
          {disk.smartAccessLimitation && (
            <p className="mt-1 text-[11px] opacity-80">
              Observação de coleta: {disk.smartAccessLimitation}
            </p>
          )}
        </div>
      </div>

      {/* 4 Blocos de Telemetria */}
      <div className="grid grid-cols-1 divide-y divide-slate-200 dark:divide-slate-800 md:grid-cols-2 md:divide-y-0 xl:grid-cols-4 xl:divide-x">
        {/* Bloco 1: Bad Blocks & Setores */}
        <div className="p-4">
          <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
            <AlertTriangle className="h-3.5 w-3.5 text-red-500" />
            <span>Bad Blocks &amp; Setores</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            <MetricRow
              label="Realocados"
              sublabel="0x05"
              value={formatCount(disk.reallocatedSectorCount)}
              tone={reallocated > 0 ? 'danger' : 'good'}
            />
            <MetricRow
              label="Pendentes"
              sublabel="0xC5"
              value={formatCount(disk.currentPendingSectorCount)}
              tone={pending > 0 ? 'danger' : 'good'}
            />
            <MetricRow
              label="Incorrigíveis"
              sublabel="0xC6"
              value={formatCount(disk.offlineUncorrectableCount)}
              tone={uncorrectable > 0 ? 'danger' : 'good'}
            />
            <MetricRow
              label="Erros Mídia NVMe"
              value={formatCount(disk.mediaAndDataIntegrityErrors)}
              tone={nvmeMediaErrors > 0 ? 'danger' : 'default'}
            />
          </div>
        </div>

        {/* Bloco 2: Leitura & Gravação */}
        <div className="border-t border-slate-200 p-4 dark:border-slate-800 md:border-l md:border-t-0 xl:border-l-0">
          <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
            <Activity className="h-3.5 w-3.5 text-brand-600 dark:text-brand-400" />
            <span>Leitura &amp; Gravação</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            <MetricRow
              label="Erros Leitura (NC / Total)"
              value={
                disk.readErrorsUncorrected != null || disk.readErrorsTotal != null
                  ? `${formatCount(disk.readErrorsUncorrected)} / ${formatCount(disk.readErrorsTotal)}`
                  : '—'
              }
              tone={readUnc > 0 ? 'danger' : 'default'}
            />
            <MetricRow
              label="Erros Gravação (NC / Total)"
              value={
                disk.writeErrorsUncorrected != null || disk.writeErrorsTotal != null
                  ? `${formatCount(disk.writeErrorsUncorrected)} / ${formatCount(disk.writeErrorsTotal)}`
                  : '—'
              }
              tone={writeUnc > 0 ? 'danger' : 'default'}
            />
            <MetricRow
              label="Erros CRC Cabo/Interface"
              sublabel="0xC7"
              value={formatCount(disk.crcErrorCount)}
              tone={crcErrors > 0 ? 'warn' : 'default'}
            />
            <MetricRow
              label="Latência Máx. (L / G)"
              value={
                disk.readLatencyMaxMs != null || disk.writeLatencyMaxMs != null
                  ? `${formatLatencyMs(disk.readLatencyMaxMs)} / ${formatLatencyMs(disk.writeLatencyMaxMs)}`
                  : '—'
              }
            />
          </div>
        </div>

        {/* Bloco 3: Vida Útil, Desgaste & Temperatura */}
        <div className="border-t border-slate-200 p-4 dark:border-slate-800 xl:border-t-0">
          <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
            <Thermometer className="h-3.5 w-3.5 text-orange-500" />
            <span>Vida Útil, Desgaste &amp; Temp.</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            <MetricRow
              label="Vida Útil Estimada"
              value={
                disk.estimatedRemainingLifePercent != null
                  ? `${disk.estimatedRemainingLifePercent.toFixed(0)}%`
                  : '—'
              }
              tone={
                disk.estimatedRemainingLifePercent != null
                  ? disk.estimatedRemainingLifePercent <= 15
                    ? 'danger'
                    : disk.estimatedRemainingLifePercent <= 35
                      ? 'warn'
                      : 'good'
                  : 'default'
              }
            />
            <MetricRow
              label="Desgaste (Wear)"
              value={disk.wearPercentage != null ? `${disk.wearPercentage.toFixed(0)}%` : '—'}
              tone={wearTone}
            />
            <MetricRow
              label="Reserva NVMe"
              value={
                disk.availableSparePercent != null
                  ? `${disk.availableSparePercent.toFixed(0)}%`
                  : '—'
              }
              tone={spareTone}
            />
            <MetricRow
              label="Temperatura"
              value={disk.temperatureC != null ? `${disk.temperatureC.toFixed(0)} °C` : '—'}
              tone={tempTone}
            />
            <MetricRow label="Horas Ligado" value={formatHours(disk.powerOnHours)} />
            <MetricRow label="Ciclos de Energia" value={formatCount(disk.powerCycleCount)} />
            <MetricRow
              label="Total Lido / Gravado"
              value={
                disk.totalBytesRead != null || disk.totalBytesWritten != null
                  ? `${formatBytes(disk.totalBytesRead)} / ${formatBytes(disk.totalBytesWritten)}`
                  : '—'
              }
            />
          </div>
        </div>

        {/* Bloco 4: Segurança do Disco */}
        <div className="border-t border-slate-200 p-4 dark:border-slate-800 md:border-l xl:border-l-0 xl:border-t-0">
          <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Segurança do Disco</span>
          </div>
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400">BitLocker</span>
              <BitLockerStatusBadge status={disk.bitLockerStatus} />
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              <MetricRow label="Criptografia" value={disk.encryptionMethod || '—'} />
              <MetricRow
                label="Suporte SMART"
                value={disk.smartSupported === undefined ? '—' : disk.smartSupported ? 'Suportado' : 'Não suportado'}
                tone={disk.smartSupported ? 'good' : 'default'}
              />
              <MetricRow label="Fonte de Dados" value={disk.dataSource || 'SMART / WMI'} />
              <MetricRow
                label="Última Leitura"
                value={formatRelativeTime(disk.collectedAtUtc ?? disk.updatedAtUtc)}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Rodapé Expansível: Atributos SMART Brutos */}
      <div className="border-t border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-900/40">
        <button
          type="button"
          onClick={() => setShowSmart((prev) => !prev)}
          aria-expanded={showSmart}
          className="flex w-full items-center justify-between px-5 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100/80 dark:text-slate-300 dark:hover:bg-slate-800/60"
        >
          <span className="flex items-center gap-2">
            <Cpu className="h-3.5 w-3.5 text-slate-500" />
            Ver Atributos SMART Brutos ({attributes.length})
          </span>
          {showSmart ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>

        {showSmart && (
          <div className="border-t border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/30">
            {attributes.length === 0 ? (
              <div className="px-5 py-4 text-xs text-slate-500 dark:text-slate-400">
                Nenhum atributo SMART bruto foi exposto pela controladora deste disco.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2 font-semibold">ID Hex</th>
                      <th className="px-4 py-2 font-semibold">Atributo</th>
                      <th className="px-4 py-2 font-semibold text-right">Atual</th>
                      <th className="px-4 py-2 font-semibold text-right">Pior</th>
                      <th className="px-4 py-2 font-semibold text-right">Limite</th>
                      <th className="px-4 py-2 font-semibold text-right">Valor Bruto</th>
                      <th className="px-4 py-2 font-semibold">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {attributes.map((attr) => {
                      const belowThreshold = attr.threshold > 0 && attr.currentValue <= attr.threshold;
                      const isBad = attr.isCritical || belowThreshold;
                      return (
                        <tr
                          key={`${attr.id}-${attr.name}`}
                          className={cn(
                            'hover:bg-slate-50 dark:hover:bg-slate-800/40',
                            isBad && 'bg-red-50/50 dark:bg-red-950/20'
                          )}
                        >
                          <td className="px-4 py-2 font-mono font-semibold text-slate-600 dark:text-slate-300">
                            {formatHexId(attr)}
                          </td>
                          <td className="px-4 py-2 font-medium text-slate-900 dark:text-slate-100">
                            {attr.name}
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums">{attr.currentValue}</td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums">{attr.worstValue}</td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-500">
                            {attr.threshold}
                          </td>
                          <td className="px-4 py-2 text-right font-mono font-semibold tabular-nums">
                            {attr.rawValue.toLocaleString('pt-BR')}
                          </td>
                          <td className="px-4 py-2">
                            {isBad ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
                                <XCircle className="h-3 w-3" /> Crítico
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" /> Normal
                              </span>
                            )}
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
    </div>
  );
}

export function DiskHealthPanel({
  disks,
  isLoading,
  isError,
  onRetry,
}: {
  disks: DiskHealthItem[];
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}) {
  if (isLoading) {
    return (
      <div className="iw-card flex items-center gap-3 p-5 text-xs text-slate-500 dark:text-slate-400">
        <Gauge className="h-4 w-4 animate-spin text-brand-600" />
        Carregando telemetria SMART, Bad Blocks e segurança BitLocker dos discos físicos...
      </div>
    );
  }

  if (isError) {
    return (
      <div className="iw-card flex flex-wrap items-center justify-between gap-3 border-red-200 bg-red-50/50 p-4 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
        <span>Não foi possível carregar os dados SMART de saúde dos discos deste equipamento.</span>
        <button type="button" onClick={onRetry} className="iw-btn-secondary text-xs">
          Tentar novamente
        </button>
      </div>
    );
  }

  if (disks.length === 0) {
    return (
      <div className="iw-card flex items-start gap-3 p-5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
          <HardDrive className="h-4 w-4" />
        </div>
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Saúde SMART &amp; Segurança de Discos Físicos
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Nenhuma leitura SMART de disco físico foi reportada pelo agente ainda para este equipamento.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <HardDrive className="h-4 w-4 text-brand-600 dark:text-brand-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Saúde Física dos Discos — SMART, Bad Blocks, Leitura/Gravação &amp; BitLocker ({disks.length})
          </h2>
        </div>
      </div>

      <div className="space-y-4">
        {disks.map((disk) => (
          <DiskHealthCard key={disk.id || `${disk.deviceId}-${disk.diskIndex}-${disk.serialNumber || disk.model}`} disk={disk} />
        ))}
      </div>
    </div>
  );
}
