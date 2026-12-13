import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type * as echarts from 'echarts';
import {
  AlertTriangle,
  Bell,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  Flame,
  GitCompareArrows,
  HardDrive,
  Monitor,
  RefreshCw,
  ShieldAlert,
  ShieldOff,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { formatDateTime, formatRelativeTime } from '@/lib/format';
import { KpiCard } from '@/components/ui/KpiCard';
import { EChart } from '@/components/ui/EChart';
import { AlertSeverityBadge, AlertStatusBadge } from '@/components/ui/StatusBadge';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { DashboardSummary } from '@/types/api';

export function DashboardPage() {
  const { selectedCompanyId } = useAuth();
  const navigate = useNavigate();

  const summaryQuery = useQuery({
    queryKey: ['dashboard', 'summary', selectedCompanyId],
    queryFn: () =>
      api.get<DashboardSummary>('/api/v1/dashboard/summary', {
        companyId: selectedCompanyId || undefined,
      }),
    refetchInterval: 30_000,
  });

  const data = summaryQuery.data;

  const statusChartOption = useMemo<echarts.EChartsOption>(() => {
    if (!data) return {};
    return {
      tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
      legend: { bottom: 0, icon: 'circle', itemWidth: 10, itemHeight: 10 },
      color: ['#10b981', '#f97316', '#ef4444', '#64748b'],
      series: [
        {
          name: 'Status dos Equipamentos',
          type: 'pie',
          radius: ['52%', '74%'],
          center: ['50%', '44%'],
          avoidLabelOverlap: true,
          label: { show: false },
          data: [
            { value: data.onlineDevices, name: 'Online' },
            { value: data.warningDevices, name: 'Alerta' },
            { value: data.criticalDevices, name: 'Crítico' },
            { value: data.offlineDevices, name: 'Offline' },
          ],
        },
      ],
    };
  }, [data]);

  const osChartOption = useMemo<echarts.EChartsOption>(() => {
    const items = data?.osDistribution ?? [];
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 12, right: 20, top: 16, bottom: 16, containLabel: true },
      xAxis: { type: 'value', minInterval: 1 },
      yAxis: {
        type: 'category',
        data: items.map((i) => i.name),
        axisLabel: { width: 130, overflow: 'truncate' },
      },
      series: [
        {
          name: 'Equipamentos',
          type: 'bar',
          barMaxWidth: 24,
          itemStyle: { color: '#2563eb', borderRadius: [0, 6, 6, 0] },
          data: items.map((i) => i.count),
        },
      ],
    };
  }, [data]);

  const healthTrendOption = useMemo<echarts.EChartsOption>(() => {
    const points = data?.healthTrend ?? [];
    return {
      tooltip: { trigger: 'axis' },
      grid: { left: 16, right: 20, top: 20, bottom: 28, containLabel: true },
      xAxis: {
        type: 'category',
        data: points.map((p) => formatDateTime(p.timestampUtc)),
        axisLabel: { rotate: 0 },
      },
      yAxis: {
        type: 'value',
        min: 0,
        max: 100,
        axisLabel: { formatter: '{value}%' },
      },
      series: [
        {
          name: 'Saúde Média',
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 2.5, color: '#2563eb' },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: 'rgba(37, 99, 235, 0.25)' },
                { offset: 1, color: 'rgba(37, 99, 235, 0.02)' },
              ],
            },
          },
          data: points.map((p) => p.averageHealth),
        },
      ],
    };
  }, [data]);

  if (summaryQuery.isLoading) {
    return <LoadingState message="Carregando visão geral executiva..." />;
  }

  if (summaryQuery.isError || !data) {
    return <ErrorState error={summaryQuery.error} onRetry={() => void summaryQuery.refetch()} />;
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Visão Geral Corporativa
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Resumo operacional de disponibilidade, saúde, segurança, alertas e inventário patrimonial.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void summaryQuery.refetch()}
          className="iw-btn-secondary"
          disabled={summaryQuery.isFetching}
        >
          <RefreshCw className={`h-4 w-4 ${summaryQuery.isFetching ? 'animate-spin' : ''}`} />
          Atualizar
        </button>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <KpiCard
          title="Empresas Ativas"
          value={data.totalCompanies}
          icon={<Building2 className="h-5 w-5" />}
          tone="info"
          onClick={() => navigate('/companies')}
        />
        <KpiCard
          title="Total de Equipamentos"
          value={data.totalDevices}
          subtitle={
            data.averageHealthScore !== undefined
              ? `Saúde média: ${data.averageHealthScore.toFixed(0)}/100`
              : undefined
          }
          icon={<Monitor className="h-5 w-5" />}
          tone="default"
          onClick={() => navigate('/devices')}
        />
        <KpiCard
          title="Online"
          value={data.onlineDevices}
          icon={<CheckCircle2 className="h-5 w-5" />}
          tone="normal"
          onClick={() => navigate('/devices?status=Online')}
        />
        <KpiCard
          title="Em Alerta / Crítico"
          value={`${data.warningDevices} / ${data.criticalDevices}`}
          subtitle="Atenção imediata"
          icon={<XCircle className="h-5 w-5" />}
          tone={data.criticalDevices > 0 ? 'critical' : data.warningDevices > 0 ? 'warning' : 'normal'}
          onClick={() => navigate('/devices?status=Critical')}
        />
        <KpiCard
          title="Offline"
          value={data.offlineDevices}
          icon={<WifiOff className="h-5 w-5" />}
          tone={data.offlineDevices > 0 ? 'attention' : 'default'}
          onClick={() => navigate('/devices?status=Offline')}
        />
      </div>

      {/* Secondary Risk & Governance KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          title="Alertas Abertos"
          value={data.openAlerts}
          icon={<Bell className="h-5 w-5" />}
          tone={data.openAlerts > 0 ? 'critical' : 'normal'}
          onClick={() => navigate('/alerts')}
        />
        <KpiCard
          title="Alterações Pendentes"
          value={data.pendingHardwareChanges}
          subtitle="Auditoria de hardware"
          icon={<GitCompareArrows className="h-5 w-5" />}
          tone={data.pendingHardwareChanges > 0 ? 'warning' : 'normal'}
          onClick={() => navigate('/changes')}
        />
        <KpiCard
          title="Sem Inventário Aprovado"
          value={data.devicesWithoutApprovedInventory}
          icon={<ClipboardCheck className="h-5 w-5" />}
          tone={data.devicesWithoutApprovedInventory > 0 ? 'attention' : 'normal'}
          onClick={() => navigate('/inventory')}
        />
        <KpiCard
          title="Garantias Vencendo"
          value={data.expiringWarranties}
          icon={<FileCheck2 className="h-5 w-5" />}
          tone={data.expiringWarranties > 0 ? 'attention' : 'default'}
          onClick={() => navigate('/warranties')}
        />
        <KpiCard
          title="Discos em Risco (SMART)"
          value={data.disksAtRisk}
          icon={<HardDrive className="h-5 w-5" />}
          tone={data.disksAtRisk > 0 ? 'critical' : 'normal'}
          onClick={() => navigate('/sensors')}
        />
        <KpiCard
          title="Temperatura Alta"
          value={data.highTemperatureDevices}
          icon={<Flame className="h-5 w-5" />}
          tone={data.highTemperatureDevices > 0 ? 'warning' : 'normal'}
          onClick={() => navigate('/monitoring')}
        />
        <KpiCard
          title="Disco Cheio"
          value={data.fullDiskDevices}
          icon={<AlertTriangle className="h-5 w-5" />}
          tone={data.fullDiskDevices > 0 ? 'warning' : 'normal'}
          onClick={() => navigate('/monitoring')}
        />
        <KpiCard
          title="Antivírus Desativado"
          value={data.antivirusDisabledDevices}
          icon={<ShieldOff className="h-5 w-5" />}
          tone={data.antivirusDisabledDevices > 0 ? 'critical' : 'normal'}
          onClick={() => navigate('/devices')}
        />
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="iw-card p-5 lg:col-span-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Status dos Equipamentos
          </h2>
          <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
            Distribuição atual do parque monitorado
          </p>
          {data.totalDevices === 0 ? (
            <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">
              Nenhum equipamento cadastrado ainda.
            </div>
          ) : (
            <EChart option={statusChartOption} height={250} />
          )}
        </div>

        <div className="iw-card p-5 lg:col-span-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Distribuição por Sistema Operacional
          </h2>
          <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
            Versões Windows detectadas pelos agentes
          </p>
          {data.osDistribution.length === 0 ? (
            <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">
              Sem dados de sistemas operacionais coletados.
            </div>
          ) : (
            <EChart option={osChartOption} height={250} />
          )}
        </div>

        <div className="iw-card p-5 lg:col-span-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Tendência de Saúde do Parque
          </h2>
          <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
            Índice médio consolidado (0 a 100)
          </p>
          {data.healthTrend.length === 0 ? (
            <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">
              Aguardando histórico de telemetria para série temporal.
            </div>
          ) : (
            <EChart option={healthTrendOption} height={250} />
          )}
        </div>
      </div>

      {/* Recent Incidents */}
      <div className="iw-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-brand-600 dark:text-brand-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Incidentes e Alertas Recentes
            </h2>
          </div>
          <button
            type="button"
            onClick={() => navigate('/alerts')}
            className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-400"
          >
            Ver todos os alertas
          </button>
        </div>

        {data.recentIncidents.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="Nenhum incidente recente registrado"
              description="Quando regras de alerta forem disparadas ou alterações críticas forem detectadas, elas aparecerão aqui."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-3 font-semibold">Incidente</th>
                  <th className="px-5 py-3 font-semibold">Equipamento</th>
                  <th className="px-5 py-3 font-semibold">Empresa</th>
                  <th className="px-5 py-3 font-semibold">Severidade</th>
                  <th className="px-5 py-3 font-semibold">Status</th>
                  <th className="px-5 py-3 font-semibold">Ocorrência</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {data.recentIncidents.map((inc) => (
                  <tr
                    key={inc.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                      {inc.title}
                    </td>
                    <td className="px-5 py-3">
                      {inc.deviceId ? (
                        <button
                          type="button"
                          onClick={() => navigate(`/devices/${inc.deviceId}`)}
                          className="font-mono text-xs font-medium text-brand-600 hover:underline dark:text-brand-400"
                        >
                          {inc.deviceName}
                        </button>
                      ) : (
                        <span className="font-mono text-xs">{inc.deviceName}</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-slate-600 dark:text-slate-400">
                      {inc.companyName || '—'}
                    </td>
                    <td className="px-5 py-3">
                      <AlertSeverityBadge severity={inc.severity} />
                    </td>
                    <td className="px-5 py-3">
                      <AlertStatusBadge status={inc.status} />
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-500 dark:text-slate-400">
                      {formatRelativeTime(inc.occurredAtUtc)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
