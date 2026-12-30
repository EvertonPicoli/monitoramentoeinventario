import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type * as echarts from 'echarts';
import { api } from '@/lib/api';
import { EChart } from '@/components/ui/EChart';
import { formatPercent, formatRelativeTime, formatTemp } from '@/lib/format';
import type { DeviceSummary, SensorNode, TelemetryPoint, TimeRangePreset } from '@/types/api';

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
  const [period, setPeriod] = useState<TimeRangePreset>('1h');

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
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded border border-[#2c3235] bg-[#141619] p-0.5">
            {(['15m', '1h', '6h', '24h', '7d'] as TimeRangePreset[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={
                  period === p
                    ? 'rounded bg-[#3274d9] px-2 py-0.5 font-mono text-[10px] font-bold text-white'
                    : 'rounded px-2 py-0.5 font-mono text-[10px] text-[#8e9297] hover:text-white'
                }
              >
                {p}
              </button>
            ))}
          </div>
          <span className="font-mono text-[11px] text-[#8e9297]">
            Atualização automática: 15s • {stats.total} equipamento(s)
          </span>
        </div>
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

      {/* Seção Individual: Painel Grafana completo por computador */}
      <div className="space-y-3 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#22262a] pb-2">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-[#3274d9]" />
            <span className="font-mono text-xs font-bold tracking-wider text-white uppercase">
              Painéis Individuais por Computador ({devices.length})
            </span>
          </div>
          <span className="font-mono text-[11px] text-[#8e9297]">
            Clique em um equipamento para abrir todos os sensores e histórico completo
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {devices.map((device) => (
            <DeviceGrafanaCard
              key={device.id}
              device={device}
              period={period}
              onOpenDevice={onOpenDevice}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

interface DeviceGrafanaCardProps {
  device: DeviceSummary;
  period: TimeRangePreset;
  onOpenDevice: (deviceId: string) => void;
}

function DeviceGrafanaCard({ device, period, onOpenDevice }: DeviceGrafanaCardProps) {
  const name = displayName(device);
  const cpu = getCpu(device);
  const ram = getRam(device);
  const disk = getDisk(device);
  const health = getHealth(device);
  const temp = device.maxTemperatureC ?? 0;
  const alerts = device.openAlertsCount ?? 0;
  const compliance = Math.max(0, Math.min(100, device.lastComplianceScore ?? 0));
  const ip = device.primaryIpAddress || device.ipAddress || '—';
  const lastSeen = formatRelativeTime(device.lastSeenAtUtc ?? device.lastSeenUtc);
  const isOnline = device.status === 'Online';
  const statusColor = isOnline
    ? '#73bf69'
    : device.status === 'Warning'
      ? '#ff9830'
      : device.status === 'Critical'
        ? '#f2495c'
        : '#8e9297';

  const sensorsQuery = useQuery({
    queryKey: ['noc-device-sensors', device.id],
    queryFn: async () => {
      const res = await api.get<SensorNode[] | { items: SensorNode[] }>(`/api/v1/devices/${device.id}/sensors`);
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
  });

  const sensors = sensorsQuery.data ?? [];

  const pickSensor = (predicate: (s: SensorNode) => boolean): SensorNode | undefined => {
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
      pickSensor((s) => s.category === 'Cpu' && (s.sensorType === 'Load' || s.sensorType === 'Percentage')) ||
      pickSensor((s) => s.category === 'Cpu'),
    [sensors]
  );

  const memorySensor = useMemo(
    () =>
      pickSensor((s) => s.category === 'Memory' && (s.sensorType === 'Load' || s.sensorType === 'Percentage')) ||
      pickSensor((s) => s.category === 'Memory'),
    [sensors]
  );

  const isValidTempSensor = (s: SensorNode) =>
    (s.sensorType === 'Temperature' || s.category === 'Thermal') &&
    !( /temperature #/i.test(s.name) && /(ite|nct|f718|it8)/i.test(s.name) );

  const tempSensor = useMemo(
    () =>
      pickSensor((s) => isValidTempSensor(s) && /cpu package|core average|tctl|tdie/i.test(s.name) && s.lastNumericValue != null) ||
      pickSensor((s) => isValidTempSensor(s) && /gpu core|nvidia|rtx|radeon/i.test(s.name) && s.lastNumericValue != null) ||
      pickSensor((s) => isValidTempSensor(s) && s.lastNumericValue != null && s.lastNumericValue > 0 && s.lastNumericValue < 105) ||
      pickSensor((s) => isValidTempSensor(s)),
    [sensors]
  );

  const cpuSeriesQuery = useQuery({
    queryKey: ['noc-ts', device.id, 'cpu', cpuSensor?.id, period],
    queryFn: () =>
      api.get<TelemetryPoint[]>(`/api/v1/devices/${device.id}/timeseries`, {
        sensorId: cpuSensor?.id,
        period,
      }),
    enabled: Boolean(cpuSensor?.id),
    refetchInterval: 15_000,
  });

  const memSeriesQuery = useQuery({
    queryKey: ['noc-ts', device.id, 'mem', memorySensor?.id, period],
    queryFn: () =>
      api.get<TelemetryPoint[]>(`/api/v1/devices/${device.id}/timeseries`, {
        sensorId: memorySensor?.id,
        period,
      }),
    enabled: Boolean(memorySensor?.id),
    refetchInterval: 15_000,
  });

  const tempSeriesQuery = useQuery({
    queryKey: ['noc-ts', device.id, 'temp', tempSensor?.id, period],
    queryFn: () =>
      api.get<TelemetryPoint[]>(`/api/v1/devices/${device.id}/timeseries`, {
        sensorId: tempSensor?.id,
        period,
      }),
    enabled: Boolean(tempSensor?.id),
    refetchInterval: 15_000,
  });

  const memoryDonutOption = useMemo<echarts.EChartsOption>(() => {
    const used = Number(ram.toFixed(1));
    const free = Math.max(0, Number((100 - used).toFixed(1)));
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: '#181b1f',
        borderColor: '#2c3235',
        textStyle: { color: '#d8d9da', fontSize: 11 },
        formatter: '{b}: {c}%',
      },
      series: [
        {
          type: 'pie',
          radius: ['62%', '86%'],
          center: ['50%', '50%'],
          label: {
            show: true,
            position: 'center',
            formatter: `${used.toFixed(0)}%`,
            color: '#e6edf3',
            fontSize: 14,
            fontWeight: 700,
          },
          labelLine: { show: false },
          data: [
            { value: used, name: 'Usado', itemStyle: { color: metricColor(used, 75, 90) } },
            { value: free, name: 'Livre', itemStyle: { color: '#22262a' } },
          ],
        },
      ],
    };
  }, [ram]);

  const cpuGaugeOption = useMemo<echarts.EChartsOption>(() => {
    const val = Number(cpu.toFixed(1));
    return {
      backgroundColor: 'transparent',
      series: [
        {
          type: 'gauge',
          startAngle: 200,
          endAngle: -20,
          min: 0,
          max: 100,
          radius: '92%',
          center: ['50%', '62%'],
          progress: {
            show: true,
            width: 9,
            itemStyle: { color: metricColor(val, 70, 88) },
          },
          axisLine: { lineStyle: { width: 9, color: [[1, '#22262a']] } },
          pointer: { show: false },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: { show: false },
          title: { show: false },
          detail: {
            valueAnimation: true,
            offsetCenter: [0, '-4%'],
            fontSize: 15,
            fontWeight: 700,
            color: '#e6edf3',
            formatter: '{value}%',
          },
          data: [{ value: val }],
        },
      ],
    };
  }, [cpu]);

  const historyOption = useMemo<echarts.EChartsOption>(() => {
    const cpuPts = cpuSeriesQuery.data ?? [];
    const memPts = memSeriesQuery.data ?? [];
    const tempPts = tempSeriesQuery.data ?? [];

    const toSeries = (pts: TelemetryPoint[]) =>
      pts
        .filter((p) => p.value != null && !Number.isNaN(Date.parse(p.timestampUtc)))
        .map((p) => [Date.parse(p.timestampUtc), Number((p.value ?? 0).toFixed(1))] as [number, number])
        .sort((a, b) => a[0] - b[0]);

    const cpuData = toSeries(cpuPts);
    const memData = toSeries(memPts);
    const tempData = toSeries(tempPts);

    return {
      backgroundColor: 'transparent',
      grid: { left: 34, right: 10, top: 10, bottom: 32 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#181b1f',
        borderColor: '#2c3235',
        textStyle: { color: '#d8d9da', fontSize: 10 },
      },
      legend: {
        bottom: 0,
        itemWidth: 10,
        itemHeight: 3,
        textStyle: { color: '#8e9297', fontSize: 9 },
      },
      xAxis: {
        type: 'time',
        boundaryGap: false,
        axisLine: { lineStyle: { color: '#2c3235' } },
        axisLabel: {
          color: '#8e9297',
          fontSize: 9,
          formatter: (val: number) => {
            const d = new Date(val);
            return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
          },
        },
      },
      yAxis: {
        type: 'value',
        min: 0,
        max: 100,
        splitLine: { lineStyle: { color: '#22262a' } },
        axisLabel: { color: '#8e9297', fontSize: 9 },
      },
      series: [
        {
          name: 'CPU %',
          type: 'line',
          smooth: true,
          connectNulls: true,
          showSymbol: false,
          lineStyle: { width: 1.5, color: '#5794f2' },
          areaStyle: { color: 'rgba(87,148,242,0.16)' },
          data: cpuData,
        },
        {
          name: 'RAM %',
          type: 'line',
          smooth: true,
          connectNulls: true,
          showSymbol: false,
          lineStyle: { width: 1.5, color: '#b877d9' },
          areaStyle: { color: 'rgba(184,119,217,0.14)' },
          data: memData,
        },
        {
          name: 'Temp °C',
          type: 'line',
          smooth: true,
          connectNulls: true,
          showSymbol: false,
          lineStyle: { width: 1.5, color: '#ff9830' },
          areaStyle: { color: 'rgba(255,152,48,0.12)' },
          data: tempData,
        },
      ],
    };
  }, [cpuSeriesQuery.data, memSeriesQuery.data, tempSeriesQuery.data]);

  const hasHistory =
    (cpuSeriesQuery.data?.length ?? 0) > 0 ||
    (memSeriesQuery.data?.length ?? 0) > 0 ||
    (tempSeriesQuery.data?.length ?? 0) > 0;

  return (
    <div className="rounded-lg border border-[#22262a] bg-[#141619] p-3 transition hover:border-[#3c434a]">
      {/* Cabeçalho do Computador */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#22262a] pb-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: statusColor, boxShadow: isOnline ? `0 0 8px ${statusColor}` : 'none' }}
          />
          <div className="min-w-0">
            <button
              type="button"
              onClick={() => onOpenDevice(device.id)}
              className="truncate text-left font-mono text-sm font-bold text-white hover:text-[#5794f2]"
            >
              {name}
            </button>
            <div className="truncate font-mono text-[10px] text-[#8e9297]">
              {ip} • {device.operatingSystem || 'Windows'} • {lastSeen}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {alerts > 0 && (
            <span className="rounded bg-[#f2495c]/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#f2495c]">
              {alerts} {alerts === 1 ? 'alerta' : 'alertas'}
            </span>
          )}
          <span
            className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
            style={{ backgroundColor: `${statusColor}22`, color: statusColor }}
          >
            {device.status}
          </span>
          <button
            type="button"
            onClick={() => onOpenDevice(device.id)}
            className="rounded border border-[#2c3235] bg-[#0b0c0e] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#d8d9da] transition hover:border-[#5794f2] hover:text-white"
          >
            Detalhes
          </button>
        </div>
      </div>

      {/* Grid interno estilo Grafana */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        {/* CPU Gauge */}
        <div className="rounded border border-[#22262a] bg-[#0b0c0e] p-2 sm:col-span-3">
          <div className="text-center font-mono text-[10px] font-semibold text-[#8e9297] uppercase">
            CPU
          </div>
          <EChart option={cpuGaugeOption} height={105} />
        </div>

        {/* Memória Donut */}
        <div className="rounded border border-[#22262a] bg-[#0b0c0e] p-2 sm:col-span-3">
          <div className="text-center font-mono text-[10px] font-semibold text-[#8e9297] uppercase">
            Memória
          </div>
          <EChart option={memoryDonutOption} height={105} />
        </div>

        {/* Histórico Temporal (CPU, RAM, Temperatura) */}
        <div className="rounded border border-[#22262a] bg-[#0b0c0e] p-2 sm:col-span-6">
          <div className="mb-0.5 flex items-center justify-between font-mono text-[10px] font-semibold text-[#8e9297] uppercase">
            <span>Recursos &amp; Temperatura ({period})</span>
            <span className="text-[9px] font-normal text-[#5794f2]">Histórico</span>
          </div>
          {hasHistory ? (
            <EChart option={historyOption} height={115} />
          ) : (
            <div className="flex h-[115px] items-center justify-center font-mono text-[10px] text-[#8e9297]">
              {sensorsQuery.isLoading || cpuSeriesQuery.isLoading
                ? 'Carregando histórico...'
                : 'Sem amostras históricas neste período'}
            </div>
          )}
        </div>
      </div>

      {/* Rodapé com Stats rápidos */}
      <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded border border-[#22262a] bg-[#0b0c0e] px-2.5 py-1.5">
          <div className="text-[10px] text-[#8e9297]">Disco Máx.</div>
          <div className="font-mono text-sm font-bold tabular-nums" style={{ color: metricColor(disk, 75, 90) }}>
            {formatPercent(disk)}
          </div>
        </div>
        <div className="rounded border border-[#22262a] bg-[#0b0c0e] px-2.5 py-1.5">
          <div className="text-[10px] text-[#8e9297]">Temperatura</div>
          <div
            className="font-mono text-sm font-bold tabular-nums"
            style={{ color: temp > 0 ? metricColor(temp, 65, 80) : '#8e9297' }}
          >
            {temp > 0 ? formatTemp(temp) : '—'}
          </div>
        </div>
        <div className="rounded border border-[#22262a] bg-[#0b0c0e] px-2.5 py-1.5">
          <div className="text-[10px] text-[#8e9297]">Saúde</div>
          <div
            className="font-mono text-sm font-bold tabular-nums"
            style={{ color: health >= 80 ? '#73bf69' : health >= 50 ? '#ff9830' : '#f2495c' }}
          >
            {health}%
          </div>
        </div>
        <div className="rounded border border-[#22262a] bg-[#0b0c0e] px-2.5 py-1.5">
          <div className="text-[10px] text-[#8e9297]">Conformidade</div>
          <div
            className="font-mono text-sm font-bold tabular-nums"
            style={{ color: compliance >= 80 ? '#5794f2' : compliance >= 50 ? '#ff9830' : '#8e9297' }}
          >
            {compliance > 0 ? `${compliance}%` : '—'}
          </div>
        </div>
      </div>
    </div>
  );
}
