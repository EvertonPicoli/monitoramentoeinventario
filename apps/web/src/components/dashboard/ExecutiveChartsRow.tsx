import { useMemo } from 'react';
import type * as echarts from 'echarts';
import { Building2, ClipboardCheck, Gauge, Lock } from 'lucide-react';
import { EChart } from '@/components/ui/EChart';
import { useTheme } from '@/contexts/ThemeContext';
import { cn } from '@/lib/format';
import type { CompanyNocGroup } from './types';

interface ExecutiveChartsRowProps {
  companyGroups: CompanyNocGroup[];
  avgOperationalHealth: number;
  avgPatrimonialCompliance: number;
  encryptedDisksCount: number;
  totalMonitoredDisks: number;
  onNavigate?: (path: string) => void;
}

export function ExecutiveChartsRow({
  companyGroups,
  avgOperationalHealth,
  avgPatrimonialCompliance,
  encryptedDisksCount,
  totalMonitoredDisks,
  onNavigate,
}: ExecutiveChartsRowProps) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const clampedHealth = Math.max(0, Math.min(100, Math.round(avgOperationalHealth || 0)));
  const clampedCompliance = Math.max(0, Math.min(100, Math.round(avgPatrimonialCompliance || 0)));
  const bitLockerPercent =
    totalMonitoredDisks > 0
      ? Math.max(0, Math.min(100, Math.round((encryptedDisksCount / totalMonitoredDisks) * 100)))
      : 0;

  const chartGroups = useMemo(() => {
    return companyGroups.slice(0, 12);
  }, [companyGroups]);

  const companyChartOption = useMemo<echarts.EChartsOption>(() => {
    const textMuted = isDark ? '#94a3b8' : '#64748b';
    const splitLineColor = isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(148, 163, 184, 0.22)';
    const categories = chartGroups.map((g) => g.company.name);

    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: isDark ? 'rgba(15, 23, 42, 0.96)' : 'rgba(255, 255, 255, 0.98)',
        borderColor: isDark ? '#334155' : '#e2e8f0',
        textStyle: {
          color: isDark ? '#f1f5f9' : '#0f172a',
          fontSize: 12,
        },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [];
          const first = list[0] as { dataIndex?: number } | undefined;
          const idx = first?.dataIndex ?? 0;
          const grp = chartGroups[idx];
          if (!grp) return '';
          const healthColor =
            grp.avgHealthScore >= 80 ? '#10b981' : grp.avgHealthScore >= 50 ? '#f59e0b' : '#ef4444';
          return [
            `<div style="font-weight:700;margin-bottom:6px;">${grp.company.name}</div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;margin-bottom:3px;"><span>Equipamentos</span><strong>${grp.totalDevices}</strong></div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;"><span style="color:#10b981;">● Online</span><strong>${grp.onlineCount}</strong></div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;"><span style="color:#f97316;">● Alerta</span><strong>${grp.warningCount}</strong></div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;"><span style="color:#ef4444;">● Crítico</span><strong>${grp.criticalCount}</strong></div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;"><span style="color:#64748b;">● Offline</span><strong>${grp.offlineCount}</strong></div>`,
            `<div style="margin-top:6px;padding-top:6px;border-top:1px solid ${isDark ? '#334155' : '#e2e8f0'};display:flex;justify-content:space-between;gap:16px;"><span>Saúde Média</span><strong style="color:${healthColor};">${grp.avgHealthScore}%</strong></div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;"><span>Alertas Abertos</span><strong style="color:${grp.totalOpenAlerts > 0 ? '#f97316' : 'inherit'};">${grp.totalOpenAlerts}</strong></div>`,
            grp.totalBadBlocks > 0
              ? `<div style="display:flex;justify-content:space-between;gap:16px;"><span>Bad Blocks</span><strong style="color:#ef4444;">${grp.totalBadBlocks.toLocaleString('pt-BR')}</strong></div>`
              : '',
          ].join('');
        },
      },
      legend: {
        top: 0,
        right: 0,
        icon: 'roundRect',
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { color: textMuted, fontSize: 11 },
      },
      grid: {
        left: 10,
        right: 12,
        top: 38,
        bottom: categories.length > 5 ? 36 : 22,
        containLabel: true,
      },
      xAxis: {
        type: 'category',
        data: categories,
        axisLine: { lineStyle: { color: splitLineColor } },
        axisTick: { show: false },
        axisLabel: {
          color: textMuted,
          fontSize: 11,
          interval: 0,
          rotate: categories.length > 6 ? 18 : 0,
          width: 110,
          overflow: 'truncate',
        },
      },
      yAxis: [
        {
          type: 'value',
          name: 'Equip.',
          nameTextStyle: { color: textMuted, fontSize: 11, padding: [0, 0, 0, -16] },
          minInterval: 1,
          splitLine: { lineStyle: { color: splitLineColor, type: 'dashed' } },
          axisLabel: { color: textMuted, fontSize: 11 },
        },
        {
          type: 'value',
          name: 'Saúde',
          nameTextStyle: { color: textMuted, fontSize: 11, padding: [0, -16, 0, 0] },
          min: 0,
          max: 100,
          splitLine: { show: false },
          axisLabel: { color: textMuted, fontSize: 11, formatter: '{value}%' },
        },
      ],
      series: [
        {
          name: 'Online',
          type: 'bar',
          stack: 'fleet',
          barMaxWidth: 34,
          itemStyle: { color: '#10b981' },
          data: chartGroups.map((g) => g.onlineCount),
        },
        {
          name: 'Alerta',
          type: 'bar',
          stack: 'fleet',
          barMaxWidth: 34,
          itemStyle: { color: '#f97316' },
          data: chartGroups.map((g) => g.warningCount),
        },
        {
          name: 'Crítico',
          type: 'bar',
          stack: 'fleet',
          barMaxWidth: 34,
          itemStyle: { color: '#ef4444' },
          data: chartGroups.map((g) => g.criticalCount),
        },
        {
          name: 'Offline',
          type: 'bar',
          stack: 'fleet',
          barMaxWidth: 34,
          itemStyle: { color: '#64748b', borderRadius: [4, 4, 0, 0] },
          data: chartGroups.map((g) => g.offlineCount),
        },
        {
          name: 'Saúde Média',
          type: 'line',
          yAxisIndex: 1,
          smooth: 0.25,
          symbol: 'circle',
          symbolSize: 8,
          itemStyle: {
            color: '#2563eb',
            borderColor: isDark ? '#0f172a' : '#ffffff',
            borderWidth: 2,
          },
          lineStyle: {
            color: '#2563eb',
            width: 2.5,
          },
          data: chartGroups.map((g) => g.avgHealthScore),
        },
      ],
    };
  }, [chartGroups, isDark]);

  const gaugeOption = useMemo<echarts.EChartsOption>(() => {
    const activeColor =
      clampedHealth >= 80 ? '#10b981' : clampedHealth >= 50 ? '#f59e0b' : '#ef4444';
    const trackColor = isDark ? '#1e293b' : '#e2e8f0';
    const labelColor = isDark ? '#94a3b8' : '#64748b';
    const valueColor = isDark ? '#f8fafc' : '#0f172a';
    const statusLabel =
      clampedHealth >= 80 ? 'Operação Saudável' : clampedHealth >= 50 ? 'Requer Atenção' : 'Estado Crítico';

    return {
      series: [
        {
          type: 'gauge',
          startAngle: 200,
          endAngle: -20,
          min: 0,
          max: 100,
          radius: '96%',
          center: ['50%', '66%'],
          progress: {
            show: true,
            width: 14,
            roundCap: true,
            itemStyle: { color: activeColor },
          },
          pointer: { show: false },
          axisLine: {
            roundCap: true,
            lineStyle: {
              width: 14,
              color: [[1, trackColor]],
            },
          },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: { show: false },
          title: {
            show: true,
            offsetCenter: [0, '24%'],
            fontSize: 12,
            fontWeight: 600,
            color: activeColor,
          },
          detail: {
            valueAnimation: true,
            offsetCenter: [0, '-6%'],
            fontSize: 34,
            fontWeight: 800,
            color: valueColor,
            formatter: '{value}',
          },
          data: [{ value: clampedHealth, name: statusLabel }],
        },
        {
          type: 'gauge',
          startAngle: 200,
          endAngle: -20,
          min: 0,
          max: 100,
          radius: '104%',
          center: ['50%', '66%'],
          pointer: { show: false },
          axisLine: {
            lineStyle: {
              width: 3,
              color: [
                [0.49, '#ef4444'],
                [0.79, '#f59e0b'],
                [1, '#10b981'],
              ],
            },
          },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: {
            distance: -18,
            color: labelColor,
            fontSize: 10,
            formatter: (v: number) => (v === 0 || v === 50 || v === 100 ? String(v) : ''),
          },
          detail: { show: false },
        },
      ],
    };
  }, [clampedHealth, isDark]);

  const complianceBarTone =
    clampedCompliance >= 85
      ? 'bg-emerald-500'
      : clampedCompliance >= 60
        ? 'bg-amber-500'
        : 'bg-red-500';

  const bitLockerBarTone =
    totalMonitoredDisks === 0
      ? 'bg-slate-400'
      : bitLockerPercent >= 85
        ? 'bg-emerald-500'
        : bitLockerPercent >= 50
          ? 'bg-amber-500'
          : 'bg-red-500';

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      {/* Esquerda (8 cols): Situação & Saúde por Empresa */}
      <div className="iw-card flex flex-col p-5 xl:col-span-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400">
              <Building2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Situação & Saúde por Empresa
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Distribuição de disponibilidade (Online, Alerta, Crítico, Offline) e índice médio de saúde por empresa
              </p>
            </div>
          </div>
          {companyGroups.length > 12 && (
            <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
              Top 12 de {companyGroups.length} empresas
            </span>
          )}
        </div>

        {chartGroups.length === 0 ? (
          <div className="flex h-[270px] items-center justify-center rounded-lg border border-dashed border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            Nenhuma empresa ou equipamento monitorado para exibir no comparativo.
          </div>
        ) : (
          <EChart option={companyChartOption} height={270} />
        )}
      </div>

      {/* Direita (4 cols): Índice de Saúde da Infraestrutura (Gauge + 2 barras) */}
      <div className="iw-card flex flex-col justify-between p-5 xl:col-span-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
            <Gauge className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Índice de Saúde da Infraestrutura
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Score operacional consolidado (0 a 100)
            </p>
          </div>
        </div>

        <div className="my-1">
          <EChart option={gaugeOption} height={175} />
        </div>

        {/* 2 Barras Compactas: Conformidade Patrimonial & Cobertura BitLocker */}
        <div className="space-y-3 border-t border-slate-200/80 pt-3.5 dark:border-slate-800">
          <button
            type="button"
            onClick={() => onNavigate?.('/inventory')}
            className="group block w-full text-left"
          >
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-600 group-hover:text-brand-600 dark:text-slate-300 dark:group-hover:text-brand-400">
                <ClipboardCheck className="h-3.5 w-3.5 text-slate-400" />
                Conformidade Patrimonial
              </span>
              <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                {clampedCompliance}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/90 dark:bg-slate-800">
              <div
                className={cn('h-full rounded-full transition-all duration-500', complianceBarTone)}
                style={{ width: `${clampedCompliance}%` }}
              />
            </div>
          </button>

          <div>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
                <Lock className="h-3.5 w-3.5 text-slate-400" />
                Cobertura BitLocker
              </span>
              <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                {totalMonitoredDisks > 0
                  ? `${bitLockerPercent}% (${encryptedDisksCount}/${totalMonitoredDisks})`
                  : '—'}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/90 dark:bg-slate-800">
              <div
                className={cn('h-full rounded-full transition-all duration-500', bitLockerBarTone)}
                style={{ width: `${totalMonitoredDisks > 0 ? bitLockerPercent : 0}%` }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
