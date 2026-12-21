import {
  AlertTriangle,
  Bell,
  Building2,
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  GitCompareArrows,
  HardDrive,
  MemoryStick,
  Monitor,
  MonitorPlay,
  Server,
  Thermometer,
} from 'lucide-react';
import { DeviceStatusBadge } from '@/components/ui/StatusBadge';
import { cn, formatRelativeTime, healthScoreColor } from '@/lib/format';
import type { CompanyNocGroup, EnrichedDevice } from './types';

interface CompanyNocSectionProps {
  group: CompanyNocGroup;
  isExpanded: boolean;
  onToggleExpand: () => void;
  canConnectRemote: boolean;
  onOpenDevice: (deviceId: string) => void;
  onConnectRemote: (deviceId: string) => void;
  onQuickNavigate: (path: string, companyId: string) => void;
}

function clampPercent(value: number | null | undefined): number {
  if (value == null || Number.isNaN(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function sensorBarTone(value: number | null | undefined, warnAt: number, critAt: number): {
  bar: string;
  text: string;
} {
  if (value == null || Number.isNaN(value)) {
    return {
      bar: 'bg-slate-300 dark:bg-slate-700',
      text: 'text-slate-400 dark:text-slate-500',
    };
  }
  if (value >= critAt) {
    return {
      bar: 'bg-red-500',
      text: 'text-red-600 dark:text-red-400 font-bold',
    };
  }
  if (value >= warnAt) {
    return {
      bar: 'bg-amber-500',
      text: 'text-amber-600 dark:text-amber-400 font-semibold',
    };
  }
  return {
    bar: 'bg-emerald-500',
    text: 'text-slate-700 dark:text-slate-200 font-semibold',
  };
}

function compactOsName(os: string | null | undefined): string {
  if (!os) return 'SO não identificado';
  return os
    .replace(/^Microsoft\s+/i, '')
    .replace(/\s+Professional/i, ' Pro')
    .replace(/\s+Enterprise/i, ' Ent')
    .replace(/\s+Standard/i, ' Std')
    .trim();
}

function MiniHealthRing({ score }: { score: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const radius = 15;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  const strokeColor =
    clamped >= 80 ? '#10b981' : clamped >= 50 ? '#f59e0b' : '#ef4444';
  const textTone =
    clamped >= 80
      ? 'text-emerald-700 dark:text-emerald-400'
      : clamped >= 50
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-red-700 dark:text-red-400';

  return (
    <div
      className="relative flex h-10 w-10 shrink-0 items-center justify-center"
      title={`Saúde média da empresa: ${clamped}/100`}
    >
      <svg className="h-10 w-10 -rotate-90" viewBox="0 0 38 38" aria-hidden="true">
        <circle
          cx="19"
          cy="19"
          r={radius}
          fill="none"
          strokeWidth="3.5"
          className="stroke-slate-200 dark:stroke-slate-700"
        />
        <circle
          cx="19"
          cy="19"
          r={radius}
          fill="none"
          strokeWidth="3.5"
          strokeLinecap="round"
          stroke={strokeColor}
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
        />
      </svg>
      <span className={cn('absolute font-mono text-[11px] font-bold tabular-nums', textTone)}>
        {clamped}
      </span>
    </div>
  );
}

function DeviceSensorCard({
  device,
  canConnectRemote,
  onOpenDevice,
  onConnectRemote,
}: {
  device: EnrichedDevice;
  canConnectRemote: boolean;
  onOpenDevice: (id: string) => void;
  onConnectRemote: (id: string) => void;
}) {
  const displayName = device.displayName?.trim() || device.hostname;
  const isRenamed = Boolean(
    device.displayName?.trim() &&
      device.displayName.trim().toLowerCase() !== device.hostname.toLowerCase()
  );

  const cpuVal = device.lastCpuUsagePercent ?? device.cpuUsagePercent ?? null;
  const ramVal = device.lastMemoryUsagePercent ?? device.memoryUsagePercent ?? null;
  const tempVal = device.maxTemperatureC ?? null;
  const diskVal = device.lastHighestDiskUsagePercent ?? device.diskUsagePercent ?? null;
  const healthVal = device.lastHealthScore ?? device.healthScore ?? null;
  const ip = device.primaryIpAddress || device.ipAddress || null;
  const lastSeen = device.lastSeenAtUtc || device.lastSeenUtc || null;
  const openAlerts = device.openAlertsCount ?? 0;
  const pendingChanges = device.pendingChangesCount ?? 0;

  const cpuTone = sensorBarTone(cpuVal, 70, 85);
  const ramTone = sensorBarTone(ramVal, 75, 90);
  const tempTone = sensorBarTone(tempVal, 65, 80);
  const diskTone = sensorBarTone(diskVal, 80, 90);

  const worstDisk = device.worstDisk;
  const badBlocks = device.deviceBadBlocks;

  const isCriticalCard =
    device.status === 'Critical' || badBlocks > 0 || worstDisk?.riskLevel === 'Critical';
  const isWarningCard =
    !isCriticalCard &&
    (device.status === 'Warning' || openAlerts > 0 || worstDisk?.riskLevel === 'Warning');

  let smartBadge: { label: string; className: string; title?: string } | null = null;
  if (badBlocks > 0) {
    smartBadge = {
      label: `Bad Blocks: ${badBlocks.toLocaleString('pt-BR')}`,
      className:
        'border-red-300 bg-red-100 text-red-700 dark:border-red-800 dark:bg-red-950/70 dark:text-red-300',
      title: worstDisk?.model
        ? `${worstDisk.model} — ${badBlocks} setor(es) defeituoso(s)`
        : `${badBlocks} setor(es) defeituoso(s)`,
    };
  } else if (worstDisk) {
    const score = Math.max(0, Math.min(100, Math.round(worstDisk.healthScore ?? 0)));
    const wearSuffix =
      worstDisk.wearPercentage != null && worstDisk.wearPercentage >= 40
        ? ` · Desg. ${Math.round(worstDisk.wearPercentage)}%`
        : '';
    if (worstDisk.riskLevel === 'Critical' || score < 50) {
      smartBadge = {
        label: `SMART ${score}%${wearSuffix}`,
        className:
          'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300',
        title: worstDisk.estimatedFailureSummary || worstDisk.model,
      };
    } else if (worstDisk.riskLevel === 'Warning' || worstDisk.riskLevel === 'Attention' || score < 80) {
      smartBadge = {
        label: `SMART ${score}%${wearSuffix}`,
        className:
          'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
        title: worstDisk.estimatedFailureSummary || worstDisk.model,
      };
    } else {
      smartBadge = {
        label: `SMART ${score}%`,
        className:
          'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-400',
        title: worstDisk.model,
      };
    }
  }

  return (
    <div
      className={cn(
        'group flex flex-col justify-between rounded-xl border bg-white p-3.5 transition-all hover:shadow-sm dark:bg-slate-900/90',
        isCriticalCard
          ? 'border-red-300/90 hover:border-red-400 dark:border-red-900/80 dark:hover:border-red-700'
          : isWarningCard
            ? 'border-amber-300/80 hover:border-amber-400 dark:border-amber-900/70 dark:hover:border-amber-700'
            : 'border-slate-200/90 hover:border-brand-300 dark:border-slate-800 dark:hover:border-slate-700'
      )}
    >
      {/* Topo do Card do Computador */}
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            <div
              className={cn(
                'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
                device.status === 'Offline'
                  ? 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                  : isCriticalCard
                    ? 'bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400'
                    : isWarningCard
                      ? 'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400'
                      : 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400'
              )}
            >
              {device.isServer ? <Server className="h-4 w-4" /> : <Monitor className="h-4 w-4" />}
            </div>

            <div className="min-w-0">
              <button
                type="button"
                onClick={() => onOpenDevice(device.id)}
                className="block max-w-full truncate text-left text-sm font-bold text-slate-900 transition hover:text-brand-600 dark:text-white dark:hover:text-brand-400"
                title={displayName}
              >
                {displayName}
              </button>
              {isRenamed && (
                <p className="truncate font-mono text-[10px] text-slate-400 dark:text-slate-500" title={device.hostname}>
                  {device.hostname}
                </p>
              )}
            </div>
          </div>

          {/* Ações rápidas de 1 clique */}
          <div className="flex shrink-0 items-center gap-1.5">
            {canConnectRemote && (
              <button
                type="button"
                onClick={() => onConnectRemote(device.id)}
                title="Abrir acesso remoto"
                className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white shadow-sm transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              >
                <MonitorPlay className="h-3 w-3" />
                <span>Conectar</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenDevice(device.id)}
              title="Abrir detalhes do equipamento"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-brand-700 dark:hover:text-brand-400"
            >
              <span>Abrir</span>
              <ExternalLink className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Status + Saúde */}
        <div className="mt-2 flex items-center justify-between gap-2">
          <DeviceStatusBadge status={device.status} />
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-[11px] text-slate-400 dark:text-slate-500">Saúde</span>
            <span
              className={cn(
                'font-mono text-xs font-bold tabular-nums',
                healthVal != null ? healthScoreColor(healthVal) : 'text-slate-400'
              )}
            >
              {healthVal != null ? `${Math.round(healthVal)}/100` : '—'}
            </span>
          </div>
        </div>

        {/* 4 Indicadores Visuais de Sensores Principais */}
        <div className="mt-3 space-y-2 rounded-lg border border-slate-100 bg-slate-50/80 p-2.5 dark:border-slate-800/80 dark:bg-slate-950/40">
          {/* 1. CPU */}
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-400">
                <Cpu className="h-3 w-3 text-slate-400" />
                CPU
              </span>
              <span className={cn('font-mono tabular-nums', cpuTone.text)}>
                {cpuVal != null ? `${Math.round(cpuVal)}%` : '—'}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/90 dark:bg-slate-800">
              <div
                className={cn('h-full rounded-full transition-all duration-300', cpuTone.bar)}
                style={{ width: `${clampPercent(cpuVal)}%` }}
              />
            </div>
          </div>

          {/* 2. Memória RAM */}
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-400">
                <MemoryStick className="h-3 w-3 text-slate-400" />
                Memória RAM
              </span>
              <span className={cn('font-mono tabular-nums', ramTone.text)}>
                {ramVal != null ? `${Math.round(ramVal)}%` : '—'}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/90 dark:bg-slate-800">
              <div
                className={cn('h-full rounded-full transition-all duration-300', ramTone.bar)}
                style={{ width: `${clampPercent(ramVal)}%` }}
              />
            </div>
          </div>

          {/* 3. Temperatura */}
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-400">
                <Thermometer className="h-3 w-3 text-slate-400" />
                Temperatura
              </span>
              <span className={cn('font-mono tabular-nums', tempTone.text)}>
                {tempVal != null ? `${Math.round(tempVal)} °C` : '—'}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/90 dark:bg-slate-800">
              <div
                className={cn('h-full rounded-full transition-all duration-300', tempTone.bar)}
                style={{ width: `${clampPercent(tempVal)}%` }}
              />
            </div>
          </div>

          {/* 4. Disco & SMART */}
          <div>
            <div className="mb-1 flex items-center justify-between gap-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-400">
                <HardDrive className="h-3 w-3 text-slate-400" />
                Disco & SMART
              </span>
              <div className="flex items-center gap-1.5">
                {smartBadge && (
                  <span
                    title={smartBadge.title}
                    className={cn(
                      'inline-flex items-center rounded border px-1.5 py-0 font-mono text-[10px] font-semibold leading-4',
                      smartBadge.className
                    )}
                  >
                    {smartBadge.label}
                  </span>
                )}
                <span className={cn('font-mono tabular-nums', diskTone.text)}>
                  {diskVal != null ? `${Math.round(diskVal)}%` : '—'}
                </span>
              </div>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/90 dark:bg-slate-800">
              <div
                className={cn('h-full rounded-full transition-all duration-300', diskTone.bar)}
                style={{ width: `${clampPercent(diskVal)}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Rodapé Discreto do Computador */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500 dark:border-slate-800/80 dark:text-slate-400">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="max-w-[130px] truncate" title={device.operatingSystem || undefined}>
            {compactOsName(device.operatingSystem)}
          </span>
          {ip && (
            <>
              <span className="text-slate-300 dark:text-slate-700">•</span>
              <span className="font-mono text-[10px] text-slate-600 dark:text-slate-300">{ip}</span>
            </>
          )}
          <span className="text-slate-300 dark:text-slate-700">•</span>
          <span className="whitespace-nowrap text-[10px]">{formatRelativeTime(lastSeen)}</span>
        </div>

        {(openAlerts > 0 || pendingChanges > 0) && (
          <div className="flex shrink-0 items-center gap-1.5">
            {openAlerts > 0 && (
              <span
                title={`${openAlerts} alerta(s) aberto(s)`}
                className="inline-flex items-center gap-0.5 rounded-full bg-red-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-red-700 dark:bg-red-950/60 dark:text-red-300"
              >
                <Bell className="h-2.5 w-2.5" />
                {openAlerts}
              </span>
            )}
            {pendingChanges > 0 && (
              <span
                title={`${pendingChanges} alteração(ões) de hardware pendente(s)`}
                className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
              >
                <GitCompareArrows className="h-2.5 w-2.5" />
                {pendingChanges}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function CompanyNocSection({
  group,
  isExpanded,
  onToggleExpand,
  canConnectRemote,
  onOpenDevice,
  onConnectRemote,
  onQuickNavigate,
}: CompanyNocSectionProps) {
  const { company } = group;
  const hasCritical = group.criticalCount > 0 || group.totalBadBlocks > 0;
  const hasAttention = !hasCritical && (group.warningCount > 0 || group.totalOpenAlerts > 0);

  return (
    <section
      aria-label={`Painel NOC da empresa ${company.name}`}
      className={cn(
        'iw-card overflow-hidden transition-colors',
        hasCritical
          ? 'border-red-300/90 dark:border-red-900/80'
          : hasAttention
            ? 'border-amber-300/80 dark:border-amber-900/70'
            : 'border-slate-200/90 dark:border-slate-800'
      )}
    >
      {/* Cabeçalho da Empresa */}
      <div className="border-b border-slate-200/80 bg-slate-50/70 px-4 py-3.5 dark:border-slate-800 dark:bg-slate-900/70 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Identificação + Mini Anel de Saúde */}
          <div className="flex min-w-0 items-center gap-3">
            <div
              className={cn(
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl',
                hasCritical
                  ? 'bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-400'
                  : hasAttention
                    ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-400'
                    : 'bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-400'
              )}
            >
              <Building2 className="h-5 w-5" />
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="truncate text-base font-bold tracking-tight text-slate-900 dark:text-white">
                  {company.name}
                </h3>
                {hasCritical && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-red-700 dark:bg-red-950/70 dark:text-red-300">
                    <AlertTriangle className="h-3 w-3" />
                    Crítico
                  </span>
                )}
              </div>
              {(company.legalName || company.taxId) && (
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {[company.legalName, company.taxId].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>

            <div className="ml-1 hidden sm:block">
              <MiniHealthRing score={group.avgHealthScore} />
            </div>
          </div>

          {/* Atalhos discretos + Recolher/Expandir */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="sm:hidden">
              <MiniHealthRing score={group.avgHealthScore} />
            </div>
            <button
              type="button"
              onClick={() => onQuickNavigate('/devices', company.id)}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-brand-300 hover:text-brand-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-brand-600 dark:hover:text-brand-400"
            >
              Equipamentos
            </button>
            <button
              type="button"
              onClick={() => onQuickNavigate('/inventory', company.id)}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-brand-300 hover:text-brand-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-brand-600 dark:hover:text-brand-400"
            >
              Inventário
            </button>
            <button
              type="button"
              onClick={() => onQuickNavigate('/alerts', company.id)}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-brand-300 hover:text-brand-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-brand-600 dark:hover:text-brand-400"
            >
              Alertas
            </button>
            <button
              type="button"
              onClick={onToggleExpand}
              aria-expanded={isExpanded}
              className="ml-1 inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <span>{isExpanded ? 'Recolher' : 'Expandir'}</span>
              {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {/* Strip de Resumo da Situação da Empresa */}
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-2.5 py-1 dark:border-slate-800 dark:bg-slate-900">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            <span className="text-slate-500 dark:text-slate-400">Online:</span>
            <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
              {group.onlineCount} / {group.totalDevices}
            </span>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-2.5 py-1 dark:border-slate-800 dark:bg-slate-900">
            <Cpu className="h-3.5 w-3.5 text-slate-400" />
            <span className="text-slate-500 dark:text-slate-400">CPU Média:</span>
            <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
              {group.avgCpuPercent != null ? `${Math.round(group.avgCpuPercent)}%` : '—'}
            </span>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-2.5 py-1 dark:border-slate-800 dark:bg-slate-900">
            <MemoryStick className="h-3.5 w-3.5 text-slate-400" />
            <span className="text-slate-500 dark:text-slate-400">RAM Média:</span>
            <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
              {group.avgMemoryPercent != null ? `${Math.round(group.avgMemoryPercent)}%` : '—'}
            </span>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-2.5 py-1 dark:border-slate-800 dark:bg-slate-900">
            <Thermometer className="h-3.5 w-3.5 text-slate-400" />
            <span className="text-slate-500 dark:text-slate-400">Temp. Máx:</span>
            <span
              className={cn(
                'font-mono font-bold tabular-nums',
                group.maxTemperatureC != null && group.maxTemperatureC >= 80
                  ? 'text-red-600 dark:text-red-400'
                  : group.maxTemperatureC != null && group.maxTemperatureC >= 65
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-900 dark:text-white'
              )}
            >
              {group.maxTemperatureC != null ? `${Math.round(group.maxTemperatureC)} °C` : '—'}
            </span>
          </div>

          <div
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1',
              group.totalOpenAlerts > 0
                ? group.criticalCount > 0
                  ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300'
                  : 'border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950/60 dark:text-orange-300'
                : 'border-slate-200/90 bg-white text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
            )}
          >
            <Bell className="h-3.5 w-3.5" />
            <span>Alertas:</span>
            <span className="font-mono font-bold tabular-nums">{group.totalOpenAlerts}</span>
          </div>

          <div
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1',
              group.totalBadBlocks > 0
                ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300'
                : 'border-slate-200/90 bg-white text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
            )}
          >
            <HardDrive className="h-3.5 w-3.5" />
            <span>Bad Blocks:</span>
            <span className="font-mono font-bold tabular-nums">
              {group.totalBadBlocks.toLocaleString('pt-BR')}
            </span>
          </div>
        </div>
      </div>

      {/* Grid de Computadores da Empresa */}
      {isExpanded && (
        <div className="p-4 sm:p-5">
          {group.devices.length === 0 ? (
            <div className="flex items-center justify-center rounded-lg border border-dashed border-slate-200 py-8 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              Nenhum computador vinculado a esta empresa corresponde ao filtro atual.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
              {group.devices.map((device) => (
                <DeviceSensorCard
                  key={device.id}
                  device={device}
                  canConnectRemote={canConnectRemote}
                  onOpenDevice={onOpenDevice}
                  onConnectRemote={onConnectRemote}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
