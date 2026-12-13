import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type * as echarts from 'echarts';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  GitCompareArrows,
  Monitor,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  Stethoscope,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { formatDateTime, formatPercent, formatRelativeTime, healthScoreColor } from '@/lib/format';
import { KpiCard } from '@/components/ui/KpiCard';
import { EChart } from '@/components/ui/EChart';
import { AlertSeverityBadge, AlertStatusBadge, DeviceStatusBadge } from '@/components/ui/StatusBadge';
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

  const totalDevices = data?.fleet?.totalDevices ?? 0;
  const onlineDevices = data?.fleet?.online ?? 0;
  const offlineDevices = data?.fleet?.offline ?? 0;
  const warningDevices = data?.fleet?.warning ?? 0;
  const criticalDevices = data?.fleet?.critical ?? 0;
  const serversCount = data?.fleet?.servers ?? 0;
  const workstationsCount = data?.fleet?.workstations ?? 0;
  const pendingRebootCount = data?.fleet?.pendingReboot ?? 0;

  const avgOperationalHealth = data?.scores?.averageOperationalHealth ?? 0;
  const avgPatrimonialCompliance = data?.scores?.averagePatrimonialCompliance ?? 0;

  const totalOpenAlerts = data?.alerts?.totalOpen ?? 0;
  const criticalAlerts = data?.alerts?.critical ?? 0;
  const warningAlerts = data?.alerts?.warning ?? 0;

  const pendingHardwareChanges = data?.inventory?.pendingHardwareChangesCount ?? 0;
  const expiringWarranties = data?.inventory?.expiringWarranties30Days ?? 0;
  const activeDiagnosticFindings = data?.diagnostics?.activeHighSeverityFindings ?? 0;

  const topRiskDevices = data?.topRiskDevices ?? [];
  const osDistribution = data?.osDistribution ?? [];
  const healthTrend = data?.healthTrend ?? [];
  const recentIncidents = data?.recentIncidents ?? [];

  const statusChartOption = useMemo<echarts.EChartsOption>(() => {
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
            { value: onlineDevices, name: 'Online' },
            { value: warningDevices, name: 'Alerta' },
            { value: criticalDevices, name: 'Crítico' },
            { value: offlineDevices, name: 'Offline' },
          ],
        },
      ],
    };
  }, [onlineDevices, warningDevices, criticalDevices, offlineDevices]);

  const osChartOption = useMemo<echarts.EChartsOption>(() => {
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 12, right: 20, top: 16, bottom: 16, containLabel: true },
      xAxis: { type: 'value', minInterval: 1 },
      yAxis: {
        type: 'category',
        data: osDistribution.map((i) => i.name),
        axisLabel: { width: 130, overflow: 'truncate' },
      },
      series: [
        {
          name: 'Equipamentos',
          type: 'bar',
          barMaxWidth: 24,
          itemStyle: { color: '#2563eb', borderRadius: [0, 6, 6, 0] },
          data: osDistribution.map((i) => i.count),
        },
      ],
    };
  }, [osDistribution]);

  const healthTrendOption = useMemo<echarts.EChartsOption>(() => {
    return {
      tooltip: { trigger: 'axis' },
      grid: { left: 16, right: 20, top: 20, bottom: 28, containLabel: true },
      xAxis: {
        type: 'category',
        data: healthTrend.map((p) => formatDateTime(p.timestampUtc)),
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
          data: healthTrend.map((p) => p.averageHealth),
        },
      ],
    };
  }, [healthTrend]);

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
          title="Total de Equipamentos"
          value={totalDevices}
          subtitle={`Saúde média: ${avgOperationalHealth.toFixed(0)}/100`}
          icon={<Monitor className="h-5 w-5" />}
          tone="default"
          onClick={() => navigate('/devices')}
        />
        <KpiCard
          title="Online"
          value={onlineDevices}
          subtitle={`${workstationsCount} estações · ${serversCount} servidores`}
          icon={<CheckCircle2 className="h-5 w-5" />}
          tone="normal"
          onClick={() => navigate('/devices?status=Online')}
        />
        <KpiCard
          title="Em Alerta / Crítico"
          value={`${warningDevices} / ${criticalDevices}`}
          subtitle="Atenção imediata"
          icon={<XCircle className="h-5 w-5" />}
          tone={criticalDevices > 0 ? 'critical' : warningDevices > 0 ? 'warning' : 'normal'}
          onClick={() => navigate('/devices?status=Critical')}
        />
        <KpiCard
          title="Offline"
          value={offlineDevices}
          icon={<WifiOff className="h-5 w-5" />}
          tone={offlineDevices > 0 ? 'attention' : 'default'}
          onClick={() => navigate('/devices?status=Offline')}
        />
        <KpiCard
          title="Conformidade Patrimonial"
          value={`${avgPatrimonialCompliance.toFixed(0)}%`}
          subtitle="Índice médio do parque"
          icon={<ClipboardCheck className="h-5 w-5" />}
          tone={avgPatrimonialCompliance >= 85 ? 'normal' : 'attention'}
          onClick={() => navigate('/inventory')}
        />
      </div>

      {/* Secondary Risk & Governance KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard
          title="Alertas Abertos"
          value={totalOpenAlerts}
          subtitle={`${criticalAlerts} críticos · ${warningAlerts} alertas`}
          icon={<Bell className="h-5 w-5" />}
          tone={criticalAlerts > 0 ? 'critical' : totalOpenAlerts > 0 ? 'warning' : 'normal'}
          onClick={() => navigate('/alerts')}
        />
        <KpiCard
          title="Alterações Pendentes"
          value={pendingHardwareChanges}
          subtitle="Auditoria de hardware"
          icon={<GitCompareArrows className="h-5 w-5" />}
          tone={pendingHardwareChanges > 0 ? 'warning' : 'normal'}
          onClick={() => navigate('/changes')}
        />
        <KpiCard
          title="Garantias (30 dias)"
          value={expiringWarranties}
          icon={<FileCheck2 className="h-5 w-5" />}
          tone={expiringWarranties > 0 ? 'attention' : 'default'}
          onClick={() => navigate('/warranties')}
        />
        <KpiCard
          title="Diagnósticos Críticos"
          value={activeDiagnosticFindings}
          icon={<Stethoscope className="h-5 w-5" />}
          tone={activeDiagnosticFindings > 0 ? 'warning' : 'normal'}
          onClick={() => navigate('/diagnostics')}
        />
        <KpiCard
          title="Reinício Pendente"
          value={pendingRebootCount}
          subtitle={`${serversCount} servidores monitorados`}
          icon={pendingRebootCount > 0 ? <RotateCcw className="h-5 w-5" /> : <Server className="h-5 w-5" />}
          tone={pendingRebootCount > 0 ? 'attention' : 'default'}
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
          {totalDevices === 0 ? (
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
          {osDistribution.length === 0 ? (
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
          {healthTrend.length === 0 ? (
            <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">
              Aguardando histórico de telemetria para série temporal.
            </div>
          ) : (
            <EChart option={healthTrendOption} height={250} />
          )}
        </div>
      </div>

      {/* Top Risk Devices */}
      <div className="iw-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-orange-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Equipamentos com Maior Risco Operacional
            </h2>
          </div>
          <button
            type="button"
            onClick={() => navigate('/devices')}
            className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-400"
          >
            Ver todos os equipamentos
          </button>
        </div>

        {topRiskDevices.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="Nenhum equipamento monitorado"
              description="Conecte agentes Windows para acompanhar o ranking de saúde e risco do parque."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-3 font-semibold">Equipamento</th>
                  <th className="px-5 py-3 font-semibold">Status</th>
                  <th className="px-5 py-3 font-semibold">Saúde</th>
                  <th className="px-5 py-3 font-semibold">CPU</th>
                  <th className="px-5 py-3 font-semibold">Memória</th>
                  <th className="px-5 py-3 font-semibold">Disco Máx.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {topRiskDevices.map((dev) => (
                  <tr key={dev.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3">
                      <button
                        type="button"
                        onClick={() => navigate(`/devices/${dev.id}`)}
                        className="font-mono text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400"
                      >
                        {dev.hostname}
                      </button>
                    </td>
                    <td className="px-5 py-3">
                      <DeviceStatusBadge status={dev.status} />
                    </td>
                    <td className={`px-5 py-3 font-mono text-xs font-bold ${healthScoreColor(dev.lastHealthScore ?? 100)}`}>
                      {dev.lastHealthScore != null ? `${dev.lastHealthScore}/100` : '—'}
                    </td>
                    <td className="px-5 py-3 font-mono text-xs">{formatPercent(dev.lastCpuUsagePercent)}</td>
                    <td className="px-5 py-3 font-mono text-xs">{formatPercent(dev.lastMemoryUsagePercent)}</td>
                    <td className="px-5 py-3 font-mono text-xs">{formatPercent(dev.lastHighestDiskUsagePercent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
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

        {recentIncidents.length === 0 ? (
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
                {recentIncidents.map((inc) => (
                  <tr key={inc.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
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
                          {inc.deviceHostname || inc.deviceName || '—'}
                        </button>
                      ) : (
                        <span className="font-mono text-xs">{inc.deviceHostname || inc.deviceName || '—'}</span>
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
                      {formatRelativeTime(inc.occurredAtUtc || inc.openedAtUtc)}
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
