import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type * as echarts from 'echarts';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  GitCompareArrows,
  HardDrive,
  Headset,
  Lock,
  Monitor,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  Stethoscope,
  User,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { cn, formatBytes, formatDateTime, formatPercent, formatRelativeTime, healthScoreColor } from '@/lib/format';
import { KpiCard } from '@/components/ui/KpiCard';
import { EChart } from '@/components/ui/EChart';
import {
  AlertSeverityBadge,
  AlertStatusBadge,
  BitLockerStatusBadge,
  DeviceStatusBadge,
  DiskRiskBadge,
} from '@/components/ui/StatusBadge';
import { diskScoreColors } from '@/components/storage/DiskHealthPanel';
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

  const supportTickets = data?.supportTickets;
  const openTicketsCount = supportTickets?.openCount ?? 0;
  const inProgressTicketsCount = supportTickets?.inProgressCount ?? 0;
  const unreadTicketMessagesCount = supportTickets?.unreadMessagesCount ?? 0;
  const recentOpenTickets = supportTickets?.recentOpenTickets ?? [];
  const hasActiveTicketAlert = openTicketsCount > 0 || unreadTicketMessagesCount > 0;

  const storageHealth = data?.storageHealth;
  const worstDisks = storageHealth?.worstDisks ?? [];
  const totalMonitoredDisks = storageHealth?.totalDisks ?? 0;
  const healthyDisksCount = storageHealth?.healthyDisks ?? 0;
  const atRiskDisksCount =
    storageHealth?.disksAtRisk ??
    (storageHealth?.attentionDisks ?? 0) +
      (storageHealth?.warningDisks ?? 0) +
      (storageHealth?.criticalDisks ?? 0);
  const criticalDisksCount = storageHealth?.criticalDisks ?? 0;
  const totalBadBlocksCount =
    storageHealth?.totalBadBlocks ??
    (storageHealth?.totalReallocatedSectors ?? 0) +
      (storageHealth?.totalPendingSectors ?? 0) +
      (storageHealth?.totalUncorrectableSectors ?? 0);
  const disksWithBadBlocks = storageHealth?.disksWithBadBlocks ?? 0;
  const totalReadWriteErrors =
    storageHealth?.totalReadWriteErrors ??
    (storageHealth?.totalReadErrorsUncorrected ?? 0) +
      (storageHealth?.totalWriteErrorsUncorrected ?? 0);
  const disksWithRwErrors = storageHealth?.disksWithReadWriteErrors ?? 0;
  const encryptedDisksCount = storageHealth?.encryptedDisks ?? 0;
  const unencryptedDisksCount = storageHealth?.unencryptedDisks ?? 0;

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

      {/* Banner de Alerta de Chamados Abertos */}
      {hasActiveTicketAlert && (
        <div
          role="region"
          aria-label="Alerta de chamados de suporte abertos"
          className="overflow-hidden rounded-xl border-2 border-red-300 bg-gradient-to-r from-red-50 via-amber-50/70 to-white shadow-sm dark:border-red-800/80 dark:from-red-950/50 dark:via-amber-950/30 dark:to-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <div className="flex items-start gap-3.5">
              <div className="relative mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-600 text-white shadow-sm">
                <span className="absolute -right-1 -top-1 flex h-3.5 w-3.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-80" />
                  <span className="relative inline-flex h-3.5 w-3.5 rounded-full border-2 border-white bg-red-500 dark:border-slate-900" />
                </span>
                <Headset className="h-5 w-5" />
              </div>

              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-red-950 dark:text-red-100">
                    {openTicketsCount > 0
                      ? `${openTicketsCount} ${
                          openTicketsCount === 1
                            ? 'chamado aguardando atendimento'
                            : 'chamados aguardando atendimento'
                        }`
                      : 'Novas mensagens de usuários em chamados'}
                  </h2>
                  {unreadTicketMessagesCount > 0 && (
                    <span className="inline-flex items-center rounded-full bg-red-600 px-2.5 py-0.5 font-mono text-[11px] font-bold text-white">
                      {unreadTicketMessagesCount}{' '}
                      {unreadTicketMessagesCount === 1 ? 'mensagem não lida' : 'mensagens não lidas'}
                    </span>
                  )}
                  {inProgressTicketsCount > 0 && (
                    <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-100/80 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                      {inProgressTicketsCount} em atendimento
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-red-900/80 dark:text-red-200/80">
                  Usuários solicitaram suporte diretamente pela estação de trabalho. Clique em um chamado abaixo para iniciar o chat ao vivo ou o acesso remoto.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigate('/tickets')}
              className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-500/30"
            >
              <span>Abrir Chamados</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          {recentOpenTickets.length > 0 && (
            <div className="grid grid-cols-1 gap-2 border-t border-red-200/80 bg-white/75 px-5 py-3 dark:border-red-900/50 dark:bg-slate-900/60 md:grid-cols-2 xl:grid-cols-4">
              {recentOpenTickets.slice(0, 4).map((ticket) => (
                <button
                  key={ticket.id}
                  type="button"
                  onClick={() => navigate(`/tickets?ticketId=${encodeURIComponent(ticket.id)}`)}
                  className="group flex flex-col items-start rounded-lg border border-red-200/70 bg-white px-3 py-2 text-left transition hover:border-red-400 hover:bg-red-50/40 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-red-700/70 dark:hover:bg-red-950/20"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold text-red-700 dark:text-red-400">
                      {ticket.ticketNumber}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {formatRelativeTime(ticket.lastMessageAtUtc || ticket.openedAtUtc)}
                    </span>
                  </div>
                  <p className="mt-0.5 w-full truncate text-xs font-semibold text-slate-900 group-hover:text-brand-700 dark:text-slate-100 dark:group-hover:text-brand-400">
                    {ticket.subject}
                  </p>
                  <div className="mt-1 flex w-full items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                    <span className="inline-flex min-w-0 items-center gap-1 truncate">
                      <User className="h-3 w-3 shrink-0 text-slate-400" />
                      <span className="truncate">{ticket.requesterName}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] font-semibold text-brand-700 dark:text-brand-400">
                      {ticket.deviceHostname}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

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

      {/* Saúde dos Discos (SMART, Bad Blocks, Leitura/Gravação e Segurança) */}
      <div className="iw-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400">
              <HardDrive className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Saúde dos Discos (SMART, Bad Blocks, Leitura/Gravação e Segurança)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Monitoramento preditivo de integridade física, erros de mídia, desgaste e criptografia BitLocker
              </p>
            </div>
          </div>
          {storageHealth?.averageHealthScore != null && totalMonitoredDisks > 0 && (
            <span
              className={cn(
                'rounded-full border border-slate-200 bg-slate-50 px-3 py-1 font-mono text-xs font-bold dark:border-slate-700 dark:bg-slate-800',
                healthScoreColor(storageHealth.averageHealthScore)
              )}
            >
              Saúde Média: {storageHealth.averageHealthScore.toFixed(0)}%
            </span>
          )}
        </div>

        {/* Mini-cards de Indicadores de Armazenamento */}
        <div className="grid grid-cols-1 gap-3 border-b border-slate-200 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-900/40 sm:grid-cols-2 xl:grid-cols-4">
          <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Discos Monitorados</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {totalMonitoredDisks}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">{healthyDisksCount} saudáveis</span>
                {' · '}
                <span className={cn(atRiskDisksCount > 0 ? 'font-semibold text-orange-600 dark:text-orange-400' : '')}>
                  {atRiskDisksCount} em risco{criticalDisksCount > 0 ? ` (${criticalDisksCount} críticos)` : ''}
                </span>
              </p>
            </div>
            <div
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                criticalDisksCount > 0
                  ? 'bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400'
                  : atRiskDisksCount > 0
                    ? 'bg-orange-50 text-orange-600 dark:bg-orange-950/60 dark:text-orange-400'
                    : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400'
              )}
            >
              <HardDrive className="h-4 w-4" />
            </div>
          </div>

          <div
            className={cn(
              'flex items-start justify-between gap-3 rounded-xl border p-3.5',
              totalBadBlocksCount > 0
                ? 'border-red-200 bg-red-50/70 dark:border-red-900/70 dark:bg-red-950/30'
                : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
            )}
          >
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Bad Blocks Detectados</p>
              <p
                className={cn(
                  'mt-1 font-mono text-2xl font-bold tabular-nums',
                  totalBadBlocksCount > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-white'
                )}
              >
                {totalBadBlocksCount.toLocaleString('pt-BR')}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {totalBadBlocksCount > 0
                  ? `${disksWithBadBlocks} disco(s) com setores defeituosos`
                  : 'Realocados, pendentes e incorrigíveis'}
              </p>
            </div>
            <div
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                totalBadBlocksCount > 0
                  ? 'bg-red-100 text-red-600 dark:bg-red-900/60 dark:text-red-400'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
              )}
            >
              <AlertTriangle className="h-4 w-4" />
            </div>
          </div>

          <div
            className={cn(
              'flex items-start justify-between gap-3 rounded-xl border p-3.5',
              totalReadWriteErrors > 0
                ? 'border-orange-200 bg-orange-50/70 dark:border-orange-900/70 dark:bg-orange-950/30'
                : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
            )}
          >
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Erros de Leitura / Gravação</p>
              <p
                className={cn(
                  'mt-1 font-mono text-2xl font-bold tabular-nums',
                  totalReadWriteErrors > 0 ? 'text-orange-600 dark:text-orange-400' : 'text-slate-900 dark:text-white'
                )}
              >
                {totalReadWriteErrors.toLocaleString('pt-BR')}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {totalReadWriteErrors > 0
                  ? `${disksWithRwErrors} disco(s) com erros R/W não corrigidos`
                  : 'Sem erros R/W não corrigidos'}
              </p>
            </div>
            <div
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                totalReadWriteErrors > 0
                  ? 'bg-orange-100 text-orange-600 dark:bg-orange-900/60 dark:text-orange-400'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
              )}
            >
              <Activity className="h-4 w-4" />
            </div>
          </div>

          <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Segurança BitLocker</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {encryptedDisksCount} / {totalMonitoredDisks}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">{encryptedDisksCount} protegidos</span>
                {' · '}
                <span className={cn(unencryptedDisksCount > 0 ? 'font-semibold text-amber-600 dark:text-amber-400' : '')}>
                  {unencryptedDisksCount} sem criptografia
                </span>
              </p>
            </div>
            <div
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                unencryptedDisksCount > 0
                  ? 'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400'
                  : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400'
              )}
            >
              <Lock className="h-4 w-4" />
            </div>
          </div>
        </div>

        {/* Tabela de Discos Monitorados (worstDisks) */}
        {worstDisks.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="Nenhuma leitura SMART de disco recebida ainda"
              description="Assim que os agentes Windows concluírem o primeiro ciclo de coleta SMART e BitLocker, os discos físicos e predições de falha aparecerão aqui."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-semibold">Equipamento</th>
                  <th className="px-4 py-3 font-semibold">Disco</th>
                  <th className="px-4 py-3 font-semibold">Saúde Geral</th>
                  <th className="px-4 py-3 font-semibold">Bad Blocks (R / P / I)</th>
                  <th className="px-4 py-3 font-semibold">Erros R/W</th>
                  <th className="px-4 py-3 font-semibold">Desgaste / Temp.</th>
                  <th className="px-4 py-3 font-semibold">Segurança</th>
                  <th className="px-4 py-3 font-semibold">Predição / Diagnóstico</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {worstDisks.map((disk) => {
                  const score = Math.max(0, Math.min(100, Math.round(disk.healthScore ?? 0)));
                  const scoreStyle = diskScoreColors(score, disk.riskLevel);
                  const reallocated = disk.reallocatedSectorCount ?? 0;
                  const pending = disk.currentPendingSectorCount ?? 0;
                  const uncorrectable = disk.offlineUncorrectableCount ?? 0;
                  const badSum = reallocated + pending + uncorrectable;
                  const readErr = disk.readErrorsUncorrected ?? 0;
                  const writeErr = disk.writeErrorsUncorrected ?? 0;
                  const rwSum = readErr + writeErr;
                  const driveType =
                    disk.mediaType && disk.mediaType !== 'Unknown'
                      ? disk.mediaType
                      : disk.interfaceType && disk.interfaceType !== 'Unknown'
                        ? disk.interfaceType
                        : null;

                  return (
                    <tr
                      key={disk.id || `${disk.deviceId}-${disk.diskIndex}-${disk.serialNumber || disk.model}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => navigate(`/devices/${disk.deviceId}`)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          navigate(`/devices/${disk.deviceId}`);
                        }
                      }}
                      className="cursor-pointer transition hover:bg-slate-50 focus:bg-slate-50 focus:outline-none dark:hover:bg-slate-800/50 dark:focus:bg-slate-800/50"
                    >
                      <td className="px-4 py-3">
                        <span className="font-mono text-xs font-semibold text-brand-600 dark:text-brand-400">
                          {disk.deviceHostname || disk.deviceId.slice(0, 8)}
                        </span>
                        {disk.companyName && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">{disk.companyName}</p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="max-w-[200px] truncate text-xs font-semibold text-slate-900 dark:text-slate-100" title={disk.model}>
                            {disk.model || `Disco #${disk.diskIndex}`}
                          </span>
                          {driveType && (
                            <span className="shrink-0 rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                              {driveType}
                            </span>
                          )}
                        </div>
                        {disk.capacityBytes != null && (
                          <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {formatBytes(disk.capacityBytes)}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center gap-2">
                            <div className="h-2 w-16 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                              <div
                                className={cn('h-full rounded-full', scoreStyle.bar)}
                                style={{ width: `${score}%` }}
                              />
                            </div>
                            <span className={cn('font-mono text-xs font-bold tabular-nums', scoreStyle.text)}>
                              {score}%
                            </span>
                          </div>
                          <div>
                            <DiskRiskBadge riskLevel={disk.riskLevel} className="text-[11px] py-0 px-2" />
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">
                        <span
                          className={cn(
                            badSum > 0
                              ? 'font-bold text-red-600 dark:text-red-400'
                              : 'text-slate-600 dark:text-slate-400'
                          )}
                          title={`Realocados: ${reallocated} | Pendentes: ${pending} | Incorrigíveis: ${uncorrectable}`}
                        >
                          {reallocated} / {pending} / {uncorrectable}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">
                        <span
                          className={cn(
                            rwSum > 0
                              ? 'font-bold text-orange-600 dark:text-orange-400'
                              : 'text-slate-600 dark:text-slate-400'
                          )}
                          title={`Leitura não corrigidos: ${readErr} | Gravação não corrigidos: ${writeErr}`}
                        >
                          {readErr} / {writeErr}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums whitespace-nowrap">
                        <span className="text-slate-700 dark:text-slate-300">
                          {disk.wearPercentage != null ? `${disk.wearPercentage.toFixed(0)}%` : '—'}
                        </span>
                        <span className="mx-1 text-slate-400">·</span>
                        <span
                          className={cn(
                            disk.temperatureC != null && disk.temperatureC >= 60
                              ? 'font-bold text-red-600 dark:text-red-400'
                              : disk.temperatureC != null && disk.temperatureC >= 50
                                ? 'font-semibold text-orange-600 dark:text-orange-400'
                                : 'text-slate-700 dark:text-slate-300'
                          )}
                        >
                          {disk.temperatureC != null ? `${disk.temperatureC.toFixed(0)} °C` : '—'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-0.5">
                          <BitLockerStatusBadge status={disk.bitLockerStatus} className="text-[11px] py-0 px-2" />
                          {disk.encryptionMethod && (
                            <span className="font-mono text-[10px] text-slate-400">
                              {disk.encryptionMethod}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <p
                          className={cn(
                            'max-w-[240px] truncate text-xs',
                            disk.riskLevel === 'Critical' || disk.predictFailure
                              ? 'font-semibold text-red-600 dark:text-red-400'
                              : disk.riskLevel === 'Warning'
                                ? 'font-medium text-orange-600 dark:text-orange-400'
                                : 'text-slate-600 dark:text-slate-400'
                          )}
                          title={disk.estimatedFailureSummary || undefined}
                        >
                          {disk.estimatedFailureSummary || 'Operando dentro dos parâmetros normais'}
                        </p>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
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
