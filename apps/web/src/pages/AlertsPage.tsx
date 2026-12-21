import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  ExternalLink,
  Filter,
  Monitor,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { cn, DEVICE_STATUS_LABEL, formatRelativeTime, SENSOR_CATEGORY_LABEL } from '@/lib/format';
import { AlertSeverityBadge, AlertStatusBadge } from '@/components/ui/StatusBadge';
import { Modal } from '@/components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import {
  CompanySelectorGrid,
  HierarchyBreadcrumb,
  type CompanyCardItem,
} from '@/components/hierarchy/CompanySelectorGrid';
import type {
  AlertItem,
  AlertRuleItem,
  AlertSeverity,
  Company,
  DeviceStatus,
  DeviceSummary,
  SensorCategory,
} from '@/types/api';

const RULE_TYPES = [
  { value: 'ThresholdUpper', label: 'Limite Superior (>=)' },
  { value: 'ThresholdLower', label: 'Limite Inferior (<=)' },
  { value: 'Offline', label: 'Equipamento Offline' },
  { value: 'SmartFailure', label: 'Falha S.M.A.R.T.' },
  { value: 'HardwareChange', label: 'Alteração de Hardware' },
];

const STATUS_DOT_CLASS: Record<DeviceStatus, string> = {
  Online: 'bg-emerald-500',
  Warning: 'bg-amber-500',
  Critical: 'bg-red-500',
  PendingApproval: 'bg-sky-500',
  Offline: 'bg-slate-400',
};

type AlertWithCompany = AlertItem & { companyId?: string | null };

export function AlertsPage() {
  const { selectedCompanyId } = useAuth();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<'alerts' | 'rules'>('alerts');
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(null);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('Open');
  const [severityFilter, setSeverityFilter] = useState<string>('');
  const [search, setSearch] = useState<string>('');
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [ruleForm, setRuleForm] = useState({
    name: '',
    description: '',
    ruleType: 'ThresholdUpper',
    sensorCategory: 'Cpu' as SensorCategory,
    sensorKeyPattern: 'cpu.load.*',
    thresholdValue: 90,
    cooldownMinutes: 15,
    severity: 'Warning' as AlertSeverity,
  });

  const companiesQuery = useQuery({
    queryKey: ['alerts-companies', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<Company[] | { items: Company[] }>('/api/v1/companies');
      const list = Array.isArray(res) ? res : res?.items ?? [];
      return selectedCompanyId ? list.filter((c) => c.id === selectedCompanyId) : list;
    },
    staleTime: 60_000,
    enabled: tab === 'alerts',
  });

  const devicesQuery = useQuery({
    queryKey: ['alerts-devices', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<DeviceSummary[] | { items: DeviceSummary[] }>('/api/v1/devices', {
        companyId: selectedCompanyId || undefined,
        pageSize: 500,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    staleTime: 30_000,
    enabled: tab === 'alerts',
  });

  const alertsQuery = useQuery({
    queryKey: ['alerts', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<AlertWithCompany[] | { items: AlertWithCompany[] }>('/api/v1/alerts');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    refetchInterval: 20_000,
    enabled: tab === 'alerts',
  });

  const rulesQuery = useQuery({
    queryKey: ['alert-rules', selectedCompanyId, activeCompanyId],
    queryFn: async () => {
      const res = await api.get<AlertRuleItem[] | { items: AlertRuleItem[] }>('/api/v1/alerts/rules');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: tab === 'rules',
  });

  const alertActionMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'acknowledge' | 'resolve' | 'silence' }) =>
      api.post(
        `/api/v1/alerts/${id}/${action}`,
        action === 'silence' ? { durationMinutes: 60 } : {}
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alerts'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  const createRuleMutation = useMutation({
    mutationFn: () =>
      api.post('/api/v1/alerts/rules', {
        companyId: activeCompanyId || selectedCompanyId || null,
        name: ruleForm.name.trim(),
        description: ruleForm.description.trim() || undefined,
        ruleType: ruleForm.ruleType,
        sensorCategory: ruleForm.sensorCategory,
        sensorKeyPattern: ruleForm.sensorKeyPattern.trim() || undefined,
        thresholdValue: ruleForm.thresholdValue,
        cooldownMinutes: ruleForm.cooldownMinutes,
        severity: ruleForm.severity,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alert-rules'] });
      setRuleModalOpen(false);
      setRuleForm({
        name: '',
        description: '',
        ruleType: 'ThresholdUpper',
        sensorCategory: 'Cpu',
        sensorKeyPattern: 'cpu.load.*',
        thresholdValue: 90,
        cooldownMinutes: 15,
        severity: 'Warning',
      });
      setErrorMsg(null);
    },
    onError: (err) => setErrorMsg(err instanceof ApiError ? err.message : 'Erro ao criar regra de alerta.'),
  });

  const companies = companiesQuery.data ?? [];
  const devices = devicesQuery.data ?? [];
  const allAlerts = alertsQuery.data ?? [];

  const deviceById = useMemo(() => new Map(devices.map((d) => [d.id, d])), [devices]);

  const companyByName = useMemo(
    () => new Map(companies.map((c) => [c.name.trim().toLowerCase(), c.id])),
    [companies]
  );

  // Agrupamento de equipamentos e alertas por empresa
  const groupedByCompany = useMemo(() => {
    const devicesMap = new Map<string, DeviceSummary[]>();
    const alertsMap = new Map<string, AlertWithCompany[]>();

    for (const dev of devices) {
      if (!dev.companyId) continue;
      const list = devicesMap.get(dev.companyId);
      if (list) list.push(dev);
      else devicesMap.set(dev.companyId, [dev]);
    }

    for (const alert of allAlerts) {
      let compId: string | null = alert.companyId ?? null;
      if (!compId && alert.deviceId) {
        compId = deviceById.get(alert.deviceId)?.companyId ?? null;
      }
      if (!compId && alert.companyName) {
        compId = companyByName.get(alert.companyName.trim().toLowerCase()) ?? null;
      }
      if (!compId) continue;

      const list = alertsMap.get(compId);
      if (list) list.push(alert);
      else alertsMap.set(compId, [alert]);
    }

    return { devicesMap, alertsMap };
  }, [devices, allAlerts, deviceById, companyByName]);

  // Cards das empresas (Nível 1)
  const companyCards = useMemo<CompanyCardItem[]>(() => {
    const items = companies.map((company) => {
      const compDevices = groupedByCompany.devicesMap.get(company.id) ?? [];
      const compAlerts = groupedByCompany.alertsMap.get(company.id) ?? [];
      const openAlerts = compAlerts.filter((a) => a.status === 'Open');
      const criticalOpen = openAlerts.filter((a) => a.severity === 'Critical');
      const onlineCount = compDevices.filter((d) => d.status === 'Online').length;

      let badgeText: string | null = null;
      let badgeTone: CompanyCardItem['badgeTone'] = 'warning';
      if (criticalOpen.length > 0) {
        badgeText = `${criticalOpen.length} ${criticalOpen.length === 1 ? 'crítico' : 'críticos'}`;
        badgeTone = 'danger';
      } else if (openAlerts.length > 0) {
        badgeText = `${openAlerts.length} ${openAlerts.length === 1 ? 'aberto' : 'abertos'}`;
        badgeTone = 'warning';
      }

      return {
        sortCritical: criticalOpen.length,
        sortOpen: openAlerts.length,
        card: {
          id: company.id,
          name: company.name,
          legalName: company.legalName,
          taxId: company.taxId,
          badgeText,
          badgeTone,
          footerHint: `${onlineCount} online · ${compAlerts.length} ${compAlerts.length === 1 ? 'alerta registrado' : 'alertas registrados'}`,
          metrics: [
            {
              label: 'Computadores',
              value: compDevices.length,
              tone: 'default' as const,
            },
            {
              label: 'Alertas Abertos',
              value: openAlerts.length,
              tone:
                openAlerts.length === 0
                  ? ('success' as const)
                  : criticalOpen.length > 0
                    ? ('danger' as const)
                    : ('warning' as const),
            },
            {
              label: 'Críticos',
              value: criticalOpen.length,
              tone: criticalOpen.length > 0 ? ('danger' as const) : ('muted' as const),
            },
          ],
        },
      };
    });

    items.sort((a, b) => {
      if (b.sortCritical !== a.sortCritical) return b.sortCritical - a.sortCritical;
      if (b.sortOpen !== a.sortOpen) return b.sortOpen - a.sortOpen;
      return a.card.name.localeCompare(b.card.name, 'pt-BR');
    });

    return items.map((i) => i.card);
  }, [companies, groupedByCompany]);

  const activeCompany = useMemo(
    () => (activeCompanyId ? companies.find((c) => c.id === activeCompanyId) ?? null : null),
    [companies, activeCompanyId]
  );

  const companyDevices = useMemo(() => {
    if (!activeCompanyId) return [];
    const list = groupedByCompany.devicesMap.get(activeCompanyId) ?? [];
    const compAlerts = groupedByCompany.alertsMap.get(activeCompanyId) ?? [];

    const openCountByDevice = new Map<string, number>();
    const totalCountByDevice = new Map<string, number>();
    const criticalCountByDevice = new Map<string, number>();

    for (const a of compAlerts) {
      if (!a.deviceId) continue;
      totalCountByDevice.set(a.deviceId, (totalCountByDevice.get(a.deviceId) ?? 0) + 1);
      if (a.status === 'Open') {
        openCountByDevice.set(a.deviceId, (openCountByDevice.get(a.deviceId) ?? 0) + 1);
        if (a.severity === 'Critical') {
          criticalCountByDevice.set(a.deviceId, (criticalCountByDevice.get(a.deviceId) ?? 0) + 1);
        }
      }
    }

    return [...list]
      .map((dev) => ({
        device: dev,
        openAlerts: openCountByDevice.get(dev.id) ?? 0,
        criticalAlerts: criticalCountByDevice.get(dev.id) ?? 0,
        totalAlerts: totalCountByDevice.get(dev.id) ?? 0,
      }))
      .sort((a, b) => {
        if (b.criticalAlerts !== a.criticalAlerts) return b.criticalAlerts - a.criticalAlerts;
        if (b.openAlerts !== a.openAlerts) return b.openAlerts - a.openAlerts;
        const nameA = a.device.displayName || a.device.hostname || '';
        const nameB = b.device.displayName || b.device.hostname || '';
        return nameA.localeCompare(nameB, 'pt-BR');
      });
  }, [activeCompanyId, groupedByCompany]);

  const companyAlerts = useMemo(() => {
    if (!activeCompanyId) return [];
    return groupedByCompany.alertsMap.get(activeCompanyId) ?? [];
  }, [activeCompanyId, groupedByCompany]);

  const companyOpenAlertsCount = useMemo(
    () => companyAlerts.filter((a) => a.status === 'Open').length,
    [companyAlerts]
  );

  const filteredAlerts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return companyAlerts.filter((alert) => {
      if (selectedDeviceId && alert.deviceId !== selectedDeviceId) return false;
      if (statusFilter && alert.status !== statusFilter) return false;
      if (severityFilter && alert.severity !== severityFilter) return false;
      if (q) {
        const haystack = [
          alert.title,
          alert.message,
          alert.deviceHostname,
          alert.deviceName,
          alert.ruleName,
          alert.category,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [companyAlerts, selectedDeviceId, statusFilter, severityFilter, search]);

  const hasActiveFilters = Boolean(
    selectedDeviceId || statusFilter !== 'Open' || severityFilter || search.trim()
  );

  const handleSelectCompany = (companyId: string) => {
    setActiveCompanyId(companyId);
    setSelectedDeviceId('');
    setSearch('');
    setSeverityFilter('');
    setStatusFilter('Open');
  };

  const handleBackToCompanies = () => {
    setActiveCompanyId(null);
    setSelectedDeviceId('');
    setSearch('');
    setSeverityFilter('');
  };

  const handleClearFilters = () => {
    setSelectedDeviceId('');
    setStatusFilter('');
    setSeverityFilter('');
    setSearch('');
  };

  const isLoadingLevel1 =
    companiesQuery.isLoading || devicesQuery.isLoading || alertsQuery.isLoading;
  const level1Error = companiesQuery.error || devicesQuery.error || alertsQuery.error;

  return (
    <div className="space-y-5">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Alertas &amp; Regras
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Acompanhamento de incidentes operacionais por empresa e computador, com reconhecimento, silenciamento, resolução e motor de regras.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setTab('alerts')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition',
                tab === 'alerts'
                  ? 'bg-brand-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              )}
            >
              <Bell className="h-3.5 w-3.5" />
              Alertas por Empresa
            </button>
            <button
              type="button"
              onClick={() => setTab('rules')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition',
                tab === 'rules'
                  ? 'bg-brand-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              )}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Regras de Alerta
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setRuleModalOpen(true);
            }}
            className="iw-btn-primary text-xs"
          >
            <Plus className="h-4 w-4" />
            Nova Regra
          </button>
        </div>
      </div>

      {tab === 'alerts' ? (
        activeCompanyId === null ? (
          /* Nível 1: Seleção de Empresa */
          isLoadingLevel1 ? (
            <LoadingState message="Carregando empresas, equipamentos e alertas..." />
          ) : level1Error ? (
            <ErrorState
              error={level1Error}
              onRetry={() => {
                void companiesQuery.refetch();
                void devicesQuery.refetch();
                void alertsQuery.refetch();
              }}
            />
          ) : (
            <CompanySelectorGrid
              companies={companyCards}
              onSelectCompany={handleSelectCompany}
              searchPlaceholder="Buscar empresa por nome, razão social ou CNPJ..."
              emptyTitle="Nenhuma empresa encontrada"
              emptyDescription="Cadastre uma empresa ou ajuste o filtro de busca para visualizar alertas."
              actionLabel="Ver computadores e alertas"
            />
          )
        ) : (
          /* Nível 2: Computadores & Alertas da Empresa */
          <div className="space-y-4">
            <HierarchyBreadcrumb
              crumbs={[
                { label: 'Alertas', onClick: handleBackToCompanies },
                { label: activeCompany?.name ?? 'Empresa selecionada' },
              ]}
              backLabel="Voltar às Empresas"
              onBack={handleBackToCompanies}
              rightSlot={
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {companyDevices.length}{' '}
                  {companyDevices.length === 1 ? 'computador' : 'computadores'} ·{' '}
                  {companyOpenAlertsCount}{' '}
                  {companyOpenAlertsCount === 1 ? 'alerta aberto' : 'alertas abertos'}
                </span>
              }
            />

            {/* Faixa de Computadores da Empresa */}
            <section className="iw-card p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Monitor className="h-4 w-4 text-brand-600 dark:text-brand-400" />
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                    Computadores da Empresa
                  </h2>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Clique em um computador para filtrar os alertas específicos
                </span>
              </div>

              <div className="flex gap-2.5 overflow-x-auto pb-1">
                {/* Card: Todos os Computadores */}
                <button
                  type="button"
                  onClick={() => setSelectedDeviceId('')}
                  className={cn(
                    'flex min-w-[190px] shrink-0 flex-col justify-between rounded-xl border p-3 text-left transition',
                    selectedDeviceId === ''
                      ? 'border-brand-500 bg-brand-50/60 ring-2 ring-brand-500/20 dark:border-brand-400 dark:bg-brand-950/30'
                      : 'border-slate-200 bg-slate-50/70 hover:border-brand-300 hover:bg-white dark:border-slate-800 dark:bg-slate-800/40 dark:hover:border-brand-700'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
                      Todos os Computadores
                    </span>
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums',
                        companyOpenAlertsCount > 0
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                          : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                      )}
                    >
                      {companyOpenAlertsCount}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {companyDevices.length}{' '}
                    {companyDevices.length === 1 ? 'equipamento' : 'equipamentos'} ·{' '}
                    {companyAlerts.length} no total
                  </p>
                </button>

                {companyDevices.map(({ device, openAlerts, criticalAlerts, totalAlerts }) => {
                  const isSelected = selectedDeviceId === device.id;
                  const label = device.displayName || device.hostname;
                  return (
                    <button
                      key={device.id}
                      type="button"
                      onClick={() => setSelectedDeviceId(isSelected ? '' : device.id)}
                      className={cn(
                        'flex min-w-[200px] max-w-[240px] shrink-0 flex-col justify-between rounded-xl border p-3 text-left transition',
                        isSelected
                          ? 'border-brand-500 bg-brand-50/60 ring-2 ring-brand-500/20 dark:border-brand-400 dark:bg-brand-950/30'
                          : 'border-slate-200 bg-white hover:border-brand-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-brand-700'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={cn(
                              'h-2 w-2 shrink-0 rounded-full',
                              STATUS_DOT_CLASS[device.status] ?? 'bg-slate-400'
                            )}
                            title={DEVICE_STATUS_LABEL[device.status] || device.status}
                          />
                          <span className="truncate font-mono text-xs font-semibold text-slate-900 dark:text-white">
                            {label}
                          </span>
                        </div>
                        <span
                          className={cn(
                            'shrink-0 rounded-full px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums',
                            criticalAlerts > 0
                              ? 'bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300'
                              : openAlerts > 0
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                          )}
                          title={`${openAlerts} abertos · ${totalAlerts} no total`}
                        >
                          {openAlerts}
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="truncate">
                          {DEVICE_STATUS_LABEL[device.status] || device.status}
                        </span>
                        <span className="shrink-0 tabular-nums">
                          {totalAlerts} {totalAlerts === 1 ? 'alerta' : 'alertas'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Barra de Filtros */}
            <div className="iw-card space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative min-w-[240px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Buscar alerta por título, mensagem, regra ou computador..."
                    aria-label="Buscar alertas"
                    className="iw-input pl-9"
                  />
                </div>
                <select
                  aria-label="Filtrar status de alerta"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="iw-input w-auto min-w-[170px]"
                >
                  <option value="">Todos os status</option>
                  <option value="Open">Abertos</option>
                  <option value="Acknowledged">Reconhecidos</option>
                  <option value="Silenced">Silenciados</option>
                  <option value="Resolved">Resolvidos</option>
                </select>
                <select
                  aria-label="Filtrar severidade de alerta"
                  value={severityFilter}
                  onChange={(e) => setSeverityFilter(e.target.value)}
                  className="iw-input w-auto min-w-[180px]"
                >
                  <option value="">Todas as severidades</option>
                  <option value="Critical">Crítico</option>
                  <option value="Warning">Alerta</option>
                  <option value="Attention">Atenção</option>
                  <option value="Info">Informação</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-500 dark:border-slate-800/80 dark:text-slate-400">
                <div className="flex items-center gap-2">
                  <Filter className="h-3.5 w-3.5" />
                  <span>
                    Exibindo{' '}
                    <strong className="text-slate-800 tabular-nums dark:text-slate-200">
                      {filteredAlerts.length}
                    </strong>{' '}
                    {filteredAlerts.length === 1 ? 'alerta' : 'alertas'}
                    {selectedDeviceId && (
                      <>
                        {' '}no computador{' '}
                        <span className="font-mono font-semibold text-brand-700 dark:text-brand-400">
                          {deviceById.get(selectedDeviceId)?.displayName ||
                            deviceById.get(selectedDeviceId)?.hostname ||
                            selectedDeviceId}
                        </span>
                      </>
                    )}
                  </span>
                </div>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleClearFilters}
                    className="inline-flex items-center gap-1 font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400 dark:hover:text-brand-300"
                  >
                    <X className="h-3.5 w-3.5" />
                    Limpar filtros
                  </button>
                )}
              </div>
            </div>

            {/* Tabela de Alertas */}
            {alertsQuery.isLoading ? (
              <LoadingState message="Carregando alertas..." />
            ) : alertsQuery.isError ? (
              <ErrorState error={alertsQuery.error} onRetry={() => void alertsQuery.refetch()} />
            ) : filteredAlerts.length === 0 ? (
              <EmptyState
                title="Nenhum alerta neste filtro"
                description="Não há alertas correspondentes aos critérios selecionados para esta empresa."
                icon={<Bell className="h-6 w-6" />}
                action={
                  statusFilter !== '' || severityFilter || search.trim() || selectedDeviceId ? (
                    <button type="button" onClick={handleClearFilters} className="iw-btn-secondary">
                      Exibir todos os alertas da empresa
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <div className="iw-card overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
                    <tr>
                      <th className="px-4 py-3">Alerta</th>
                      <th className="px-4 py-3">Equipamento</th>
                      <th className="px-4 py-3">Severidade</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Disparado</th>
                      <th className="px-4 py-3 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {filteredAlerts.map((alert) => {
                      const dev = alert.deviceId ? deviceById.get(alert.deviceId) : undefined;
                      const deviceLabel =
                        dev?.displayName ||
                        alert.deviceHostname ||
                        alert.deviceName ||
                        dev?.hostname ||
                        '—';
                      return (
                        <tr key={alert.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-3">
                            <p className="font-medium text-slate-900 dark:text-white">{alert.title}</p>
                            <p className="text-xs text-slate-500">{alert.message}</p>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs">
                            {alert.deviceId ? (
                              <Link
                                to={`/devices/${alert.deviceId}`}
                                className="inline-flex items-center gap-1.5 font-semibold text-brand-700 hover:underline dark:text-brand-400"
                              >
                                <Monitor className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                <span>{deviceLabel}</span>
                                <ExternalLink className="h-3 w-3 shrink-0 opacity-70" />
                              </Link>
                            ) : (
                              <span>{deviceLabel}</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <AlertSeverityBadge severity={alert.severity} />
                          </td>
                          <td className="px-4 py-3">
                            <AlertStatusBadge status={alert.status} />
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-500">
                            {formatRelativeTime(alert.openedAtUtc || alert.triggeredAtUtc)}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex justify-end gap-1.5">
                              {alert.status === 'Open' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    alertActionMutation.mutate({ id: alert.id, action: 'acknowledge' })
                                  }
                                  className="iw-btn-secondary px-2 py-1 text-xs"
                                  title="Reconhecer"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {alert.status !== 'Resolved' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      alertActionMutation.mutate({ id: alert.id, action: 'silence' })
                                    }
                                    className="iw-btn-secondary px-2 py-1 text-xs"
                                    title="Silenciar por 60 min"
                                  >
                                    <BellOff className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      alertActionMutation.mutate({ id: alert.id, action: 'resolve' })
                                    }
                                    className="iw-btn-primary px-2.5 py-1 text-xs"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    Resolver
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )
      ) : rulesQuery.isLoading ? (
        <LoadingState message="Carregando regras de alerta..." />
      ) : rulesQuery.isError ? (
        <ErrorState error={rulesQuery.error} onRetry={() => void rulesQuery.refetch()} />
      ) : (rulesQuery.data?.length ?? 0) === 0 ? (
        <EmptyState
          title="Nenhuma regra configurada"
          description="Crie regras para temperatura, uso de CPU/RAM, espaço em disco, SMART ou offline."
          action={
            <button type="button" onClick={() => setRuleModalOpen(true)} className="iw-btn-primary">
              <Plus className="h-4 w-4" />
              Criar Primeira Regra
            </button>
          }
        />
      ) : (
        <div className="iw-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Regra</th>
                <th className="px-4 py-3">Tipo / Padrão de Sensor</th>
                <th className="px-4 py-3">Limiar / Cooldown</th>
                <th className="px-4 py-3">Severidade</th>
                <th className="px-4 py-3">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {rulesQuery.data!.map((rule) => (
                <tr key={rule.id}>
                  <td className="px-4 py-3">
                    <p className="font-medium">{rule.name}</p>
                    {rule.description && <p className="text-xs text-slate-500">{rule.description}</p>}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span className="font-medium">{rule.ruleType}</span>
                    {rule.sensorCategory && (
                      <> · {SENSOR_CATEGORY_LABEL[rule.sensorCategory] || rule.sensorCategory}</>
                    )}
                    {rule.sensorKeyPattern && (
                      <>
                        {' '}· <span className="font-mono text-slate-500">{rule.sensorKeyPattern}</span>
                      </>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">
                    {rule.thresholdValue != null ? rule.thresholdValue : '—'} · {rule.cooldownMinutes ?? 15} min
                  </td>
                  <td className="px-4 py-3">
                    <AlertSeverityBadge severity={rule.severity} />
                  </td>
                  <td className="px-4 py-3 text-xs font-medium">
                    {rule.isEnabled ? 'Ativa' : 'Desativada'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal Nova Regra */}
      <Modal open={ruleModalOpen} onClose={() => setRuleModalOpen(false)} title="Nova Regra de Alerta">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createRuleMutation.mutate();
          }}
          className="space-y-4"
        >
          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              {errorMsg}
            </div>
          )}
          <div>
            <label className="iw-label">Nome da Regra</label>
            <input
              required
              className="iw-input"
              placeholder="Ex.: CPU acima de 90%"
              value={ruleForm.name}
              onChange={(e) => setRuleForm((f) => ({ ...f, name: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="iw-label">Tipo da Regra</label>
              <select
                value={ruleForm.ruleType}
                onChange={(e) => setRuleForm((f) => ({ ...f, ruleType: e.target.value }))}
                className="iw-input"
              >
                {RULE_TYPES.map((rt) => (
                  <option key={rt.value} value={rt.value}>
                    {rt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="iw-label">Severidade</label>
              <select
                value={ruleForm.severity}
                onChange={(e) => setRuleForm((f) => ({ ...f, severity: e.target.value as AlertSeverity }))}
                className="iw-input"
              >
                <option value="Info">Informação</option>
                <option value="Attention">Atenção</option>
                <option value="Warning">Alerta</option>
                <option value="Critical">Crítico</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="iw-label">Categoria de Sensor</label>
              <select
                value={ruleForm.sensorCategory}
                onChange={(e) => setRuleForm((f) => ({ ...f, sensorCategory: e.target.value as SensorCategory }))}
                className="iw-input"
              >
                {(Object.keys(SENSOR_CATEGORY_LABEL) as SensorCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {SENSOR_CATEGORY_LABEL[cat]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="iw-label">Padrão da Chave do Sensor</label>
              <input
                className="iw-input font-mono"
                placeholder="cpu.load.*"
                value={ruleForm.sensorKeyPattern}
                onChange={(e) => setRuleForm((f) => ({ ...f, sensorKeyPattern: e.target.value }))}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="iw-label">Limiar (Threshold)</label>
              <input
                type="number"
                step="any"
                required
                className="iw-input font-mono"
                value={ruleForm.thresholdValue}
                onChange={(e) => setRuleForm((f) => ({ ...f, thresholdValue: Number(e.target.value) }))}
              />
            </div>
            <div>
              <label className="iw-label">Cooldown (minutos)</label>
              <input
                type="number"
                required
                min={0}
                max={1440}
                className="iw-input font-mono"
                value={ruleForm.cooldownMinutes}
                onChange={(e) => setRuleForm((f) => ({ ...f, cooldownMinutes: Number(e.target.value) }))}
              />
            </div>
          </div>
          <div>
            <label className="iw-label">Descrição (opcional)</label>
            <input
              className="iw-input"
              placeholder="Detalhes adicionais sobre o critério de disparo"
              value={ruleForm.description}
              onChange={(e) => setRuleForm((f) => ({ ...f, description: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setRuleModalOpen(false)} className="iw-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={createRuleMutation.isPending} className="iw-btn-primary">
              {createRuleMutation.isPending ? 'Criando...' : 'Criar Regra'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
