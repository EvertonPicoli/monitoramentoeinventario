import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type * as echarts from 'echarts';
import { Activity, Flame, HardDrive, Monitor } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { formatPercent, formatRelativeTime, formatTemp, healthScoreColor } from '@/lib/format';
import { DeviceStatusBadge } from '@/components/ui/StatusBadge';
import { EChart } from '@/components/ui/EChart';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { DeviceSummary, PagedResult } from '@/types/api';

export function MonitoringPage() {
  const { selectedCompanyId } = useAuth();
  const navigate = useNavigate();

  const devicesQuery = useQuery({
    queryKey: ['devices', 'monitoring', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<PagedResult<DeviceSummary> | DeviceSummary[]>('/api/v1/devices', {
        companyId: selectedCompanyId || undefined,
        pageSize: 200,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    refetchInterval: 15_000,
  });

  const devices = devicesQuery.data ?? [];

  const topResourcesOption = useMemo<echarts.EChartsOption>(() => {
    const top = [...devices]
      .sort((a, b) => (b.lastCpuUsagePercent ?? b.cpuUsagePercent ?? 0) - (a.lastCpuUsagePercent ?? a.cpuUsagePercent ?? 0))
      .slice(0, 10);
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { top: 0 },
      grid: { left: 12, right: 16, top: 32, bottom: 24, containLabel: true },
      xAxis: { type: 'category', data: top.map((d) => d.hostname), axisLabel: { rotate: 20 } },
      yAxis: { type: 'value', max: 100, axisLabel: { formatter: '{value}%' } },
      series: [
        { name: 'CPU %', type: 'bar', data: top.map((d) => d.lastCpuUsagePercent ?? d.cpuUsagePercent ?? 0), itemStyle: { color: '#2563eb' } },
        { name: 'Memória %', type: 'bar', data: top.map((d) => d.lastMemoryUsagePercent ?? d.memoryUsagePercent ?? 0), itemStyle: { color: '#10b981' } },
        { name: 'Disco %', type: 'bar', data: top.map((d) => d.lastHighestDiskUsagePercent ?? d.diskUsagePercent ?? 0), itemStyle: { color: '#f97316' } },
      ],
    };
  }, [devices]);

  if (devicesQuery.isLoading) return <LoadingState message="Carregando telemetria em tempo real..." />;
  if (devicesQuery.isError) {
    return <ErrorState error={devicesQuery.error} onRetry={() => void devicesQuery.refetch()} />;
  }

  const hotDevices = devices.filter((d) => (d.maxTemperatureC ?? 0) >= 75);
  const criticalDisk = devices.filter((d) => (d.lastHighestDiskUsagePercent ?? d.diskUsagePercent ?? 0) >= 85);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Monitoramento em Tempo Real
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Visão consolidada de carga de CPU, memória, disco e temperatura em todo o parque ativo.
        </p>
      </div>

      {devices.length === 0 ? (
        <EmptyState
          title="Nenhum equipamento em monitoramento"
          description="Conecte agentes Windows para acompanhar gráficos comparativos e métricas em tempo real."
          icon={<Activity className="h-6 w-6" />}
        />
      ) : (
        <>
          <div className="iw-card p-5">
            <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">
              Top 10 Equipamentos por Consumo de Recursos
            </h2>
            <EChart option={topResourcesOption} height={300} />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="iw-card p-5">
              <div className="mb-3 flex items-center gap-2">
                <Flame className="h-4 w-4 text-orange-500" />
                <h2 className="text-sm font-semibold">Equipamentos com Temperatura Elevada (&ge; 75 °C)</h2>
              </div>
              {hotDevices.length === 0 ? (
                <p className="text-xs text-slate-500">Nenhum equipamento acima do limiar térmico.</p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {hotDevices.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => navigate(`/devices/${d.id}`)}
                      className="flex w-full items-center justify-between py-2.5 text-left text-sm hover:text-brand-600"
                    >
                      <span className="font-mono font-medium">{d.hostname}</span>
                      <span className="font-mono font-bold text-orange-600">{formatTemp(d.maxTemperatureC)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="iw-card p-5">
              <div className="mb-3 flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-red-500" />
                <h2 className="text-sm font-semibold">Armazenamento Crítico (&ge; 85%)</h2>
              </div>
              {criticalDisk.length === 0 ? (
                <p className="text-xs text-slate-500">Nenhum equipamento com disco próximo do limite.</p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {criticalDisk.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => navigate(`/devices/${d.id}`)}
                      className="flex w-full items-center justify-between py-2.5 text-left text-sm hover:text-brand-600"
                    >
                      <span className="font-mono font-medium">{d.hostname}</span>
                      <span className="font-mono font-bold text-red-600">
                        {formatPercent(d.lastHighestDiskUsagePercent ?? d.diskUsagePercent)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="iw-card overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
                <tr>
                  <th className="px-4 py-3">Equipamento</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Saúde</th>
                  <th className="px-4 py-3">CPU</th>
                  <th className="px-4 py-3">RAM</th>
                  <th className="px-4 py-3">Temp.</th>
                  <th className="px-4 py-3">Disco</th>
                  <th className="px-4 py-3">Última Coleta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {devices.map((d) => (
                  <tr
                    key={d.id}
                    onClick={() => navigate(`/devices/${d.id}`)}
                    className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-4 py-2.5 font-mono text-xs font-semibold text-brand-700 dark:text-brand-400">
                      <span className="inline-flex items-center gap-1.5">
                        <Monitor className="h-3.5 w-3.5" />
                        {d.hostname}
                      </span>
                    </td>
                    <td className="px-4 py-2.5"><DeviceStatusBadge status={d.status} /></td>
                    <td className={`px-4 py-2.5 font-mono text-xs font-bold ${healthScoreColor(d.lastHealthScore ?? d.healthScore ?? 100)}`}>
                      {(d.lastHealthScore ?? d.healthScore) != null ? `${d.lastHealthScore ?? d.healthScore}/100` : '—'}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs">{formatPercent(d.lastCpuUsagePercent ?? d.cpuUsagePercent)}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">{formatPercent(d.lastMemoryUsagePercent ?? d.memoryUsagePercent)}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">{formatTemp(d.maxTemperatureC)}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">{formatPercent(d.lastHighestDiskUsagePercent ?? d.diskUsagePercent)}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-500">{formatRelativeTime(d.lastSeenAtUtc ?? d.lastSeenUtc)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
