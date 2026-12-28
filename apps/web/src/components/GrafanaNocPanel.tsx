import { useMemo } from 'react';
import type * as echarts from 'echarts';
import { EChart } from '@/components/ui/EChart';
import { formatPercent, formatTemp } from '@/lib/format';
import type { DeviceSummary } from '@/types/api';

interface GrafanaNocPanelProps {
  companyName: string;
  devices: DeviceSummary[];
  onOpenDevice: (deviceId: string) => void;
}

const PALETTE = [
  '#56a64b', // Grafana green
  '#3274d9', // Grafana blue
  '#e0b400', // Grafana yellow
  '#ff780a', // Grafana orange
  '#b877d9', // Grafana purple
  '#f2495c', // Grafana red
  '#3dd5c3', // cyan
  '#8ab8ff', // light blue
];

function displayName(d: DeviceSummary): string {
  return (d.displayName && d.displayName.trim()) || d.hostname;
}

function getCpu(d: DeviceSummary): number {
  return Math.max(0, Math.min(100, d.lastCpuUsagePercent ?? d.cpuUsagePercent ?? 0));
}

function getRam(d: DeviceSummary): number {
  return Math.max(0, Math.min(100, d.lastMemoryUsagePercent ?? d.memoryUsagePercent ?? 0));
}

function getDisk(d: DeviceSummary): number {
  return Math.max(0, Math.min(100, d.lastHighestDiskUsagePercent ?? d.diskUsagePercent ?? 0));
}

function getHealth(d: DeviceSummary): number {
  return Math.max(0, Math.min(100, d.lastHealthScore ?? d.healthScore ?? 0));
}

function metricColor(v: number, warn = 70, crit = 88): string {
  if (v >= crit) return '#f2495c';
  if (v >= warn) return '#ff9830';
  return '#73bf69';
}

export function GrafanaNocPanel({ companyName, devices, onOpenDevice }: GrafanaNocPanelProps) {
  const stats = useMemo(() => {
    const total = devices.length;
    const online = devices.filter((d) => d.status === 'Online').length;
    const offline = devices.filter((d) => d.status === 'Offline').length;
    const alerts = devices.reduce((sum, d) => sum + (d.openAlertsCount ?? 0), 0);

    const avgCpu = total ? devices.reduce((s, d) => s + getCpu(d), 0) / total : 0;
    const avgRam = total ? devices.reduce((s, d) => s + getRam(d), 0) / total : 0;
    const avgDisk = total ? devices.reduce((s, d) => s + getDisk(d), 0) / total : 0;
    const avgHealth = total ? Math.round(devices.reduce((s, d) => s + getHealth(d), 0) / total) : 0;
    const maxTemp = devices.reduce((m, d) => Math.max(m, d.maxTemperatureC ?? 0), 0);

    return { total, online, offline, alerts, avgCpu, avgRam, avgDisk, avgHealth, maxTemp };
  }, [devices]);

  const topCpu = useMemo(
    () => [...devices].sort((a, b) => getCpu(b) - getCpu(a)).slice(0, 8),
    [devices]
  );

  const topRam = useMemo(
    () => [...devices].sort((a, b) => getRam(b) - getRam(a)).slice(0, 8),
    [devices]
  );

  const topDisk = useMemo(
    () => [...devices].sort((a, b) => getDisk(b) - getDisk(a)).slice(0, 8),
    [devices]
  );

  const tempDevices = useMemo(
    () =>
      [...devices]
        .filter((d) => (d.maxTemperatureC ?? 0) > 0)
        .sort((a, b) => (b.maxTemperatureC ?? 0) - (a.maxTemperatureC ?? 0))
        .slice(0, 8),
    [devices]
  );

  const memoryDonutOption = useMemo<echarts.EChartsOption>(() => {
    const used = Number(stats.avgRam.toFixed(1));
    const free = Math.max(0, Number((100 - used).toFixed(1)));
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: '#181b1f',
        borderColor: '#2c3235',
        textStyle: { color: '#d8d9da', fontSize: 12 },
        formatter: '{b}: {c}%',
      },
      series: [
        {
          name: 'Memória',
          type: 'pie',
          radius: ['62%', '84%'],
          center: ['50%', '50%'],
          avoidLabelOverlap: false,
          label: {
            show: true,
            position: 'center',
            formatter: `${used.toFixed(0)}%\nUsado`,
            color: '#e6edf3',
            fontSize: 18,
            fontWeight: 700,
            lineHeight: 22,
          },
          labelLine: { show: false },
          data: [
            { value: used, name: 'Usado', itemStyle: { color: '#ff780a' } },
            { value: free, name: 'Disponível', itemStyle: { color: '#3274d9' } },
          ],
        },
      ],
    };
  }, [stats.avgRam]);

  const cpuBarOption = useMemo<echarts.EChartsOption>(() => {
    const names = topCpu.map(displayName);
    const values = topCpu.map((d) => Number(getCpu(d).toFixed(1)));
    return {
      backgroundColor: 'transparent',
      grid: { left: 38, right: 12, top: 14, bottom: 26 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#181b1f',
        borderColor: '#2c3235',
        textStyle: { color: '#d8d9da', fontSize: 11 },
      },
      xAxis: {
        type: 'category',
        data: names,
        axisLine: { lineStyle: { color: '#2c3235' } },
        axisLabel: { color: '#8e9297', fontSize: 10, interval: 0, width: 64, overflow: 'truncate' },
      },
      yAxis: {
        type: 'value',
        max: 100,
        splitLine: { lineStyle: { color: '#22262a' } },
        axisLabel: { color: '#8e9297', fontSize: 10, formatter: '{value}%' },
      },
      series: [
        {
          type: 'bar',
          data: values.map((v, i) => ({
            value: v,
            itemStyle: { color: PALETTE[i % PALETTE.length], borderRadius: [3, 3, 0, 0] },
          })),
          barMaxWidth: 28,
        },
      ],
    };
  }, [topCpu]);

  const diskBarOption = useMemo<echarts.EChartsOption>(() => {
    const names = topDisk.map(displayName);
    const values = topDisk.map((d) => Number(getDisk(d).toFixed(1)));
    return {
      backgroundColor: 'transparent',
      grid: { left: 38, right: 12, top: 14, bottom: 26 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#181b1f',
        borderColor: '#2c3235',
        textStyle: { color: '#d8d9da', fontSize: 11 },
      },
      xAxis: {
        type: 'category',
        data: names,
        axisLine: { lineStyle: { color: '#2c3235' } },
        axisLabel: { color: '#8e9297', fontSize: 10, interval: 0, width: 64, overflow: 'truncate' },
      },
      yAxis: {
        type: 'value',
        max: 100,
        splitLine: { lineStyle: { color: '#22262a' } },
        axisLabel: { color: '#8e9297', fontSize: 10, formatter: '{value}%' },
      },
      series: [
        {
          type: 'bar',
          data: values.map((v) => ({
            value: v,
            itemStyle: { color: metricColor(v, 75, 90), borderRadius: [3, 3, 0, 0] },
          })),
          barMaxWidth: 26,
        },
      ],
    };
  }, [topDisk]);

  return (
    <div className="space-y-3 rounded-xl border border-[#22262a] bg-[#0b0c0e] p-3 text-[#d8d9da] shadow-2xl">
      {/* Header NOC */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#22262a] pb-2">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-[#73bf69] shadow-[0_0_8px_#73bf69]" />
          <span className="font-mono text-xs font-bold tracking-wider text-white uppercase">
            NOC / Grafana — {companyName}
          </span>
        </div>
        <span className="font-mono text-[11px] text-[#8e9297]">
          Atualização automática: 15s • {stats.total} equipamento(s)
        </span>
      </div>

      {/* Linha 1: KPIs estilo Grafana */}
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-5">
        <div className="rounded border border-[#22262a] bg-[#141619] p-3">
          <div className="text-[11px] font-medium text-[#8e9297]">Online</div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#73bf69] tabular-nums">
            {stats.online}
            <span className="ml-1 text-xs font-normal text-[#8e9297]">/ {stats.total}</span>
          </div>
        </div>
        <div className="rounded border border-[#22262a] bg-[#141619] p-3">
          <div className="text-[11px] font-medium text-[#8e9297]">Offline</div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#f2495c] tabular-nums">
            {stats.offline}
          </div>
        </div>
        <div className="rounded border border-[#22262a] bg-[#141619] p-3">
          <div className="text-[11px] font-medium text-[#8e9297]">Alertas Abertos</div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#ff9830] tabular-nums">
            {stats.alerts}
          </div>
        </div>
        <div className="rounded border border-[#22262a] bg-[#141619] p-3">
          <div className="text-[11px] font-medium text-[#8e9297]">Temp. Máx.</div>
          <div
            className="mt-1 font-mono text-2xl font-bold tabular-nums"
            style={{ color: stats.maxTemp >= 80 ? '#f2495c' : stats.maxTemp >= 65 ? '#ff9830' : '#5794f2' }}
          >
            {stats.maxTemp > 0 ? formatTemp(stats.maxTemp) : '—'}
          </div>
        </div>
        <div className="rounded border border-[#22262a] bg-[#141619] p-3">
          <div className="text-[11px] font-medium text-[#8e9297]">Saúde Média</div>
          <div
            className="mt-1 font-mono text-2xl font-bold tabular-nums"
            style={{ color: stats.avgHealth >= 80 ? '#73bf69' : stats.avgHealth >= 50 ? '#ff9830' : '#f2495c' }}
          >
            {stats.avgHealth}%
          </div>
        </div>
      </div>

      {/* Linha 2: Donut Memória + CPU por Equipamento + Temperaturas */}
      <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-12">
        <div className="rounded border border-[#22262a] bg-[#141619] p-3 lg:col-span-3">
          <div className="mb-1 text-xs font-semibold text-[#e6edf3]">Memória Média (%)</div>
          <EChart option={memoryDonutOption} height={190} />
          <div className="mt-1 flex justify-center gap-4 text-[11px] text-[#8e9297]">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#ff780a]" /> Usado: {stats.avgRam.toFixed(1)}%
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#3274d9]" /> Livre: {(100 - stats.avgRam).toFixed(1)}%
            </span>
          </div>
        </div>

        <div className="rounded border border-[#22262a] bg-[#141619] p-3 lg:col-span-5">
          <div className="mb-1 flex items-center justify-between text-xs font-semibold text-[#e6edf3]">
            <span>CPU Usage (%) — Top Equipamentos</span>
            <span className="font-mono text-[11px] text-[#73bf69]">
              Méd. {formatPercent(stats.avgCpu)}
            </span>
          </div>
          <EChart option={cpuBarOption} height={215} />
        </div>

        <div className="rounded border border-[#22262a] bg-[#141619] p-3 lg:col-span-4">
          <div className="mb-2 text-xs font-semibold text-[#e6edf3]">System Temperature (°C)</div>
          {tempDevices.length === 0 ? (
            <div className="flex h-[200px] items-center justify-center text-xs text-[#8e9297]">
              Sem leituras de temperatura no momento.
            </div>
          ) : (
            <div className="space-y-2">
              {tempDevices.map((d, idx) => {
                const t = d.maxTemperatureC ?? 0;
                const pct = Math.max(0, Math.min(100, t));
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onOpenDevice(d.id)}
                    className="block w-full text-left transition hover:opacity-90"
                  >
                    <div className="mb-0.5 flex items-center justify-between text-[11px]">
                      <span className="flex items-center gap-1.5 truncate text-[#d8d9da]">
                        <span
                          className="h-1.5 w-3 rounded-full"
                          style={{ backgroundColor: PALETTE[idx % PALETTE.length] }}
                        />
                        {displayName(d)}
                      </span>
                      <span
                        className="font-mono font-bold tabular-nums"
                        style={{ color: metricColor(t, 65, 80) }}
                      >
                        {formatTemp(t)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded bg-[#22262a]">
                      <div
                        className="h-full rounded transition-all"
                        style={{ width: `${pct}%`, backgroundColor: metricColor(t, 65, 80) }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Linha 3: Uso de Disco (Colunas) + Saúde & Memória por Máquina */}
      <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-12">
        <div className="rounded border border-[#22262a] bg-[#141619] p-3 lg:col-span-5">
          <div className="mb-1 flex items-center justify-between text-xs font-semibold text-[#e6edf3]">
            <span>Partition Usage (%) — Maior Disco</span>
            <span className="font-mono text-[11px] text-[#5794f2]">
              Méd. {formatPercent(stats.avgDisk)}
            </span>
          </div>
          <EChart option={diskBarOption} height={210} />
        </div>

        <div className="rounded border border-[#22262a] bg-[#141619] p-3 lg:col-span-4">
          <div className="mb-2 text-xs font-semibold text-[#e6edf3]">Memory Usage (%) por Equipamento</div>
          <div className="space-y-2">
            {topRam.map((d) => {
              const v = getRam(d);
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onOpenDevice(d.id)}
                  className="block w-full text-left transition hover:opacity-90"
                >
                  <div className="mb-0.5 flex items-center justify-between text-[11px]">
                    <span className="truncate text-[#d8d9da]">{displayName(d)}</span>
                    <span
                      className="font-mono font-semibold tabular-nums"
                      style={{ color: metricColor(v, 75, 90) }}
                    >
                      {formatPercent(v)}
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded bg-[#22262a]">
                    <div
                      className="h-full rounded transition-all"
                      style={{
                        width: `${v}%`,
                        background:
                          v >= 90
                            ? 'linear-gradient(90deg,#e0b400,#f2495c)'
                            : v >= 75
                              ? 'linear-gradient(90deg,#73bf69,#ff9830)'
                              : 'linear-gradient(90deg,#e0b400,#3274d9)',
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="rounded border border-[#22262a] bg-[#141619] p-3 lg:col-span-3">
          <div className="mb-2 text-xs font-semibold text-[#e6edf3]">Health Status (%)</div>
          <div className="space-y-2">
            {devices.slice(0, 8).map((d) => {
              const h = getHealth(d);
              const color = h >= 80 ? '#73bf69' : h >= 50 ? '#ff9830' : '#f2495c';
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onOpenDevice(d.id)}
                  className="flex w-full items-center justify-between rounded border border-[#22262a] bg-[#0b0c0e] px-2.5 py-1.5 text-left transition hover:border-[#3c434a]"
                >
                  <span className="truncate text-[11px] text-[#d8d9da]">{displayName(d)}</span>
                  <span className="font-mono text-sm font-bold tabular-nums" style={{ color }}>
                    {h}%
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
