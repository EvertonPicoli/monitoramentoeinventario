import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Cpu,
  HardDrive,
  Laptop,
  MemoryStick,
  Monitor,
  Plus,
  Printer,
  QrCode,
  Search,
  ShieldCheck,
  Tag,
  User,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import {
  cn,
  COMPONENT_CATEGORY_LABEL,
  formatDateTime,
  formatPercent,
  healthScoreColor,
} from '@/lib/format';
import { DeviceStatusBadge } from '@/components/ui/StatusBadge';
import { Modal } from '@/components/ui/Modal';
import { QrCodeSvg } from '@/components/ui/QrCodeSvg';
import { BarcodeSvg, buildCode39Bars } from '@/components/ui/BarcodeSvg';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type {
  Company,
  DeviceSummary,
  HardwareComponentCategory,
  HardwareComponentItem,
  PagedResult,
} from '@/types/api';

const MANUAL_CATEGORIES: HardwareComponentCategory[] = [
  'Psu',
  'Chassis',
  'Cooler',
  'Ups',
  'Fan',
  'Monitor',
  'Other',
];

type DeviceStatusFilter = 'all' | 'online' | 'offline' | 'alert';

interface DetectedResponse {
  snapshot?: {
    id: string;
    collectedAtUtc: string;
    componentCount: number;
  } | null;
  components?: HardwareComponentItem[];
}

interface OfficialResponse {
  approved: boolean;
  official?: {
    id: string;
    currentVersion: number;
    approvedByName?: string | null;
    approvedAtUtc?: string | null;
    approvalNotes?: string | null;
  } | null;
  components?: HardwareComponentItem[];
}

interface CompanyCardMetrics {
  company: Company;
  totalDevices: number;
  onlineCount: number;
  offlineCount: number;
  alertCount: number;
  pendingChangesCount: number;
}

export function InventoryPage() {
  const { selectedCompanyId, hasPermission } = useAuth();
  const canManageInventory = hasPermission('inventory.approve') || hasPermission('devices.manage');
  const canRemoteConnect = hasPermission('remote.connect');
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Navegação em 3 níveis: Empresa -> Computadores -> Inventário do Computador
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(null);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);

  // Filtros Nível 1 e Nível 2
  const [companySearch, setCompanySearch] = useState('');
  const [deviceSearch, setDeviceSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<DeviceStatusFilter>('all');

  // Estado Nível 3
  const [viewTab, setViewTab] = useState<'detected' | 'official' | 'manual'>('detected');
  const [assetModalOpen, setAssetModalOpen] = useState(false);
  const [labelModalOpen, setLabelModalOpen] = useState(false);
  const [labelAssetTag, setLabelAssetTag] = useState('');
  const [companyLogoDataUrl, setCompanyLogoDataUrl] = useState<string>('');
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [assetForm, setAssetForm] = useState({
    displayName: '',
    assetTag: '',
    assignedUser: '',
    notes: '',
  });

  const [manualForm, setManualForm] = useState({
    category: 'Psu' as HardwareComponentCategory,
    name: '',
    manufacturer: '',
    model: '',
    serialNumber: '',
    assetTag: '',
    specifications: '',
    notes: '',
  });

  // Se o filtro global de empresa mudar e não corresponder à empresa aberta, retorna ao Nível 1
  useEffect(() => {
    if (selectedCompanyId && activeCompanyId && activeCompanyId !== selectedCompanyId) {
      setActiveCompanyId(null);
      setSelectedDeviceId(null);
    }
  }, [selectedCompanyId, activeCompanyId]);

  const companiesQuery = useQuery({
    queryKey: ['inventory', 'companies'],
    queryFn: async () => {
      const res = await api.get<PagedResult<Company> | Company[]>('/api/v1/companies');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  const devicesQuery = useQuery({
    queryKey: ['inventory', 'devices', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<PagedResult<DeviceSummary> | DeviceSummary[]>('/api/v1/devices', {
        companyId: selectedCompanyId || undefined,
        pageSize: 500,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  const devices = devicesQuery.data ?? [];
  const companies = companiesQuery.data ?? [];

  // Agrupamento de equipamentos por empresa com fallback caso algum device referencie empresa fora da lista
  const companyCards = useMemo<CompanyCardMetrics[]>(() => {
    const devicesByCompany = new Map<string, DeviceSummary[]>();
    for (const dev of devices) {
      const key = dev.companyId || 'unknown';
      const list = devicesByCompany.get(key) ?? [];
      list.push(dev);
      devicesByCompany.set(key, list);
    }

    const companyMap = new Map<string, Company>();
    for (const comp of companies) {
      companyMap.set(comp.id, comp);
    }

    for (const [compId, compDevices] of devicesByCompany.entries()) {
      if (!companyMap.has(compId)) {
        companyMap.set(compId, {
          id: compId,
          name: compDevices[0]?.companyName || 'Empresa não identificada',
          isActive: true,
        });
      }
    }

    let list = Array.from(companyMap.values());

    // Se o distribuidor selecionou uma empresa no filtro global, exibe apenas o card dela (sem pular direto)
    if (selectedCompanyId) {
      list = list.filter((c) => c.id === selectedCompanyId);
    }

    return list
      .map((company) => {
        const compDevices = devicesByCompany.get(company.id) ?? [];
        let onlineCount = 0;
        let offlineCount = 0;
        let alertCount = 0;
        let pendingChangesCount = 0;

        for (const d of compDevices) {
          if (d.status === 'Online') {
            onlineCount += 1;
          } else if (d.status === 'Offline') {
            offlineCount += 1;
          } else if (d.status === 'Warning' || d.status === 'Critical') {
            alertCount += 1;
            onlineCount += 1;
          }
          pendingChangesCount += d.pendingChangesCount ?? 0;
        }

        return {
          company,
          totalDevices: compDevices.length,
          onlineCount,
          offlineCount,
          alertCount,
          pendingChangesCount,
        };
      })
      .sort((a, b) => a.company.name.localeCompare(b.company.name, 'pt-BR'));
  }, [companies, devices, selectedCompanyId]);

  const filteredCompanyCards = useMemo(() => {
    const term = companySearch.trim().toLowerCase();
    if (!term) return companyCards;
    return companyCards.filter(({ company }) => {
      const haystack = [company.name, company.legalName, company.taxId]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(term);
    });
  }, [companyCards, companySearch]);

  const activeCompanyCard = useMemo(
    () => (activeCompanyId ? companyCards.find((c) => c.company.id === activeCompanyId) ?? null : null),
    [companyCards, activeCompanyId]
  );

  const companyDevices = useMemo(() => {
    if (!activeCompanyId) return [];
    return devices
      .filter((d) => (d.companyId || 'unknown') === activeCompanyId)
      .sort((a, b) =>
        (a.displayName?.trim() || a.hostname).localeCompare(b.displayName?.trim() || b.hostname, 'pt-BR')
      );
  }, [devices, activeCompanyId]);

  const companyStatusCounts = useMemo(() => {
    let online = 0;
    let offline = 0;
    let alert = 0;
    for (const d of companyDevices) {
      if (d.status === 'Online') online += 1;
      else if (d.status === 'Offline') offline += 1;
      else if (d.status === 'Warning' || d.status === 'Critical') alert += 1;
    }
    return {
      all: companyDevices.length,
      online,
      offline,
      alert,
    };
  }, [companyDevices]);

  const filteredCompanyDevices = useMemo(() => {
    const term = deviceSearch.trim().toLowerCase();
    return companyDevices.filter((dev) => {
      if (statusFilter === 'online' && dev.status !== 'Online') return false;
      if (statusFilter === 'offline' && dev.status !== 'Offline') return false;
      if (statusFilter === 'alert' && dev.status !== 'Warning' && dev.status !== 'Critical') {
        return false;
      }

      if (!term) return true;
      const haystack = [
        dev.hostname,
        dev.displayName,
        dev.assetTag,
        dev.primaryIpAddress,
        dev.ipAddress,
        dev.manufacturer,
        dev.model,
        dev.operatingSystem,
        dev.assignedUser,
        dev.loggedInUser,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return haystack.includes(term);
    });
  }, [companyDevices, deviceSearch, statusFilter]);

  const activeDevice = useMemo(
    () => (selectedDeviceId ? devices.find((d) => d.id === selectedDeviceId) ?? null : null),
    [devices, selectedDeviceId]
  );

  // Queries do Nível 3
  const detectedQuery = useQuery({
    queryKey: ['inventory', 'detected', activeDevice?.id],
    queryFn: () => api.get<DetectedResponse>(`/api/v1/inventory/devices/${activeDevice!.id}/detected`),
    enabled: Boolean(activeDevice?.id),
  });

  const officialQuery = useQuery({
    queryKey: ['inventory', 'official', activeDevice?.id],
    queryFn: () => api.get<OfficialResponse>(`/api/v1/inventory/devices/${activeDevice!.id}/official`),
    enabled: Boolean(activeDevice?.id),
  });

  const manualQuery = useQuery({
    queryKey: ['inventory', 'manual', activeDevice?.id],
    queryFn: () =>
      api.get<HardwareComponentItem[]>(`/api/v1/inventory/devices/${activeDevice!.id}/manual-components`),
    enabled: Boolean(activeDevice?.id),
  });

  const approveMutation = useMutation({
    mutationFn: (deviceId: string) =>
      api.post(`/api/v1/inventory/devices/${deviceId}/approve-initial`, {
        notes: 'Aprovação inicial do inventário oficial via painel web.',
      }),
    onSuccess: () => {
      setFeedback('Inventário oficial aprovado com sucesso.');
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setFeedback(err instanceof ApiError ? err.message : 'Erro ao aprovar inventário.'),
  });

  const saveAssetMutation = useMutation({
    mutationFn: (deviceId: string) =>
      api.patch(`/api/v1/devices/${deviceId}`, {
        displayName: assetForm.displayName.trim(),
        assetTag: assetForm.assetTag.trim() || undefined,
        assignedUser: assetForm.assignedUser.trim() || undefined,
        notes: assetForm.notes.trim() || undefined,
      }),
    onSuccess: () => {
      setAssetModalOpen(false);
      setFeedback('Dados patrimoniais atualizados.');
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      void queryClient.invalidateQueries({ queryKey: ['devices'] });
      void queryClient.invalidateQueries({ queryKey: ['device-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setFeedback(err instanceof ApiError ? err.message : 'Erro ao salvar patrimônio.'),
  });

  const addManualMutation = useMutation({
    mutationFn: (deviceId: string) =>
      api.post(`/api/v1/inventory/devices/${deviceId}/manual-components`, {
        category: manualForm.category,
        name: manualForm.name.trim(),
        manufacturer: manualForm.manufacturer.trim() || undefined,
        model: manualForm.model.trim() || undefined,
        serialNumber: manualForm.serialNumber.trim() || undefined,
        assetTag: manualForm.assetTag.trim() || undefined,
        specifications: manualForm.specifications.trim() || undefined,
        notes: manualForm.notes.trim() || undefined,
      }),
    onSuccess: () => {
      setManualModalOpen(false);
      setManualForm({
        category: 'Psu',
        name: '',
        manufacturer: '',
        model: '',
        serialNumber: '',
        assetTag: '',
        specifications: '',
        notes: '',
      });
      setFeedback('Componente manual registrado no inventário.');
      void queryClient.invalidateQueries({ queryKey: ['inventory', 'manual', activeDevice?.id] });
    },
    onError: (err) => setFeedback(err instanceof ApiError ? err.message : 'Erro ao cadastrar componente manual.'),
  });

  const handleEnterCompany = (companyId: string) => {
    setActiveCompanyId(companyId);
    setSelectedDeviceId(null);
    setDeviceSearch('');
    setStatusFilter('all');
    setFeedback(null);
  };

  const handleBackToCompanies = () => {
    setActiveCompanyId(null);
    setSelectedDeviceId(null);
    setFeedback(null);
  };

  const handleEnterDevice = (deviceId: string) => {
    setSelectedDeviceId(deviceId);
    setViewTab('detected');
    setFeedback(null);
  };

  const handleBackToDevices = () => {
    setSelectedDeviceId(null);
    setFeedback(null);
  };

  const openAssetEditor = (dev: DeviceSummary) => {
    setAssetForm({
      displayName: dev.displayName ?? '',
      assetTag: dev.assetTag || '',
      assignedUser: dev.assignedUser || '',
      notes: '',
    });
    setAssetModalOpen(true);
  };

  if (companiesQuery.isLoading || devicesQuery.isLoading) {
    return <LoadingState message="Carregando empresas e inventário patrimonial..." />;
  }

  if (companiesQuery.isError && devicesQuery.isError) {
    return (
      <ErrorState
        error={devicesQuery.error || companiesQuery.error}
        onRetry={() => {
          void companiesQuery.refetch();
          void devicesQuery.refetch();
        }}
      />
    );
  }

  if (devicesQuery.isError) {
    return <ErrorState error={devicesQuery.error} onRetry={() => void devicesQuery.refetch()} />;
  }

  const detectedComponents = detectedQuery.data?.components ?? [];
  const officialApproved = Boolean(officialQuery.data?.approved);
  const officialMeta = officialQuery.data?.official;
  const officialComponents = officialQuery.data?.components ?? [];
  const manualComponents = manualQuery.data ?? [];

  const activeCompanyName =
    activeCompanyCard?.company.name || activeDevice?.companyName || 'Empresa';

  return (
    <div className="space-y-6">
      {/* Cabeçalho principal */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Inventário &amp; Patrimônio
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Navegação patrimonial por empresa e equipamento, com separação auditável entre Inventário Detectado, Oficial Aprovado e componentes manuais.
          </p>
        </div>
      </div>

      {/* Breadcrumb + Botão Voltar (Níveis 2 e 3) */}
      {activeCompanyId !== null && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
          <nav aria-label="Navegação do inventário" className="flex flex-wrap items-center gap-1.5 text-sm">
            <button
              type="button"
              onClick={handleBackToCompanies}
              className="font-medium text-brand-700 hover:underline dark:text-brand-400"
            >
              Inventário
            </button>
            <ChevronRight className="h-4 w-4 text-slate-400" />
            {selectedDeviceId && activeDevice ? (
              <>
                <button
                  type="button"
                  onClick={handleBackToDevices}
                  className="font-medium text-brand-700 hover:underline dark:text-brand-400"
                >
                  {activeCompanyName}
                </button>
                <ChevronRight className="h-4 w-4 text-slate-400" />
                <span
                  className={cn(
                    'font-semibold text-slate-900 dark:text-white',
                    !activeDevice.displayName?.trim() && 'font-mono'
                  )}
                >
                  {activeDevice.displayName?.trim() || activeDevice.hostname}
                </span>
              </>
            ) : (
              <span className="font-semibold text-slate-900 dark:text-white">{activeCompanyName}</span>
            )}
          </nav>

          {selectedDeviceId ? (
            <button
              type="button"
              onClick={handleBackToDevices}
              className="iw-btn-secondary text-xs"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Voltar aos Computadores
            </button>
          ) : (
            <button
              type="button"
              onClick={handleBackToCompanies}
              className="iw-btn-secondary text-xs"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Voltar às Empresas
            </button>
          )}
        </div>
      )}

      {/* Feedback de mutações */}
      {feedback && (
        <div className="flex items-center justify-between rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-xs font-medium text-brand-900 dark:border-brand-900 dark:bg-brand-950/50 dark:text-brand-200">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} className="underline">
            Fechar
          </button>
        </div>
      )}

      {/* ==================== NÍVEL 1: CARDS DAS EMPRESAS ==================== */}
      {activeCompanyId === null && (
        <div className="space-y-5">
          {/* Barra de busca por nome / CNPJ */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={companySearch}
                onChange={(e) => setCompanySearch(e.target.value)}
                placeholder="Buscar empresa por nome, razão social ou CNPJ..."
                className="iw-input pl-9"
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {filteredCompanyCards.length}{' '}
              {filteredCompanyCards.length === 1 ? 'empresa encontrada' : 'empresas encontradas'}
            </p>
          </div>

          {filteredCompanyCards.length === 0 ? (
            <EmptyState
              title="Nenhuma empresa encontrada"
              description={
                companySearch.trim()
                  ? 'Nenhuma empresa corresponde ao filtro informado. Tente outro nome ou CNPJ.'
                  : 'Nenhuma empresa cadastrada com equipamentos disponíveis para inventário.'
              }
              icon={<Building2 className="h-6 w-6" />}
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredCompanyCards.map(
                ({ company, totalDevices, onlineCount, offlineCount, pendingChangesCount }) => (
                  <div
                    key={company.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleEnterCompany(company.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleEnterCompany(company.id);
                      }
                    }}
                    className="iw-card group flex cursor-pointer flex-col justify-between p-5 text-left transition hover:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30 dark:hover:border-brand-600"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300">
                            <Building2 className="h-5 w-5" />
                          </div>
                          <div className="min-w-0">
                            <h2 className="truncate text-base font-bold text-slate-900 dark:text-white">
                              {company.name}
                            </h2>
                            {company.legalName && (
                              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                                {company.legalName}
                              </p>
                            )}
                            {company.taxId && (
                              <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                CNPJ: {company.taxId}
                              </p>
                            )}
                          </div>
                        </div>

                        {pendingChangesCount > 0 && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300">
                            <AlertTriangle className="h-3 w-3" />
                            {pendingChangesCount} pend.
                          </span>
                        )}
                      </div>

                      {/* Métricas reais da empresa */}
                      <div className="mt-5 grid grid-cols-2 gap-2.5 text-xs">
                        <div className="rounded-lg bg-slate-50 px-3 py-2.5 dark:bg-slate-800/60">
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">Computadores</p>
                          <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                            {totalDevices}
                          </p>
                        </div>
                        <div className="rounded-lg bg-emerald-50/70 px-3 py-2.5 dark:bg-emerald-950/30">
                          <p className="flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                            <Wifi className="h-3 w-3" />
                            Online
                          </p>
                          <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                            {onlineCount}
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 px-3 py-2.5 dark:bg-slate-800/60">
                          <p className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <WifiOff className="h-3 w-3" />
                            Offline
                          </p>
                          <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-700 dark:text-slate-300">
                            {offlineCount}
                          </p>
                        </div>
                        <div
                          className={cn(
                            'rounded-lg px-3 py-2.5',
                            pendingChangesCount > 0
                              ? 'bg-amber-50/80 dark:bg-amber-950/30'
                              : 'bg-slate-50 dark:bg-slate-800/60'
                          )}
                        >
                          <p
                            className={cn(
                              'text-[11px]',
                              pendingChangesCount > 0
                                ? 'text-amber-800 dark:text-amber-300'
                                : 'text-slate-500 dark:text-slate-400'
                            )}
                          >
                            Alterações Pend.
                          </p>
                          <p
                            className={cn(
                              'mt-0.5 font-mono text-base font-bold tabular-nums',
                              pendingChangesCount > 0
                                ? 'text-amber-800 dark:text-amber-300'
                                : 'text-slate-700 dark:text-slate-300'
                            )}
                          >
                            {pendingChangesCount}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Rodapé visual */}
                    <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3 text-xs font-semibold text-brand-700 dark:border-slate-800 dark:text-brand-400">
                      <span>Ver computadores</span>
                      <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== NÍVEL 2: COMPUTADORES DA EMPRESA ==================== */}
      {activeCompanyId !== null && selectedDeviceId === null && (
        <div className="space-y-5">
          {/* Barra de busca + filtro por status */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={deviceSearch}
                onChange={(e) => setDeviceSearch(e.target.value)}
                placeholder="Buscar por nome, hostname, patrimônio, IP ou modelo..."
                className="iw-input pl-9"
              />
            </div>

            <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
              {(
                [
                  { id: 'all', label: `Todos (${companyStatusCounts.all})` },
                  { id: 'online', label: `Online (${companyStatusCounts.online})` },
                  { id: 'offline', label: `Offline (${companyStatusCounts.offline})` },
                  { id: 'alert', label: `Alerta/Crítico (${companyStatusCounts.alert})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-xs font-medium transition',
                    statusFilter === tab.id
                      ? 'bg-brand-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredCompanyDevices.length === 0 ? (
            <EmptyState
              title="Nenhum computador encontrado"
              description={
                companyDevices.length === 0
                  ? 'Esta empresa ainda não possui computadores com inventário registrado.'
                  : 'Nenhum computador corresponde aos filtros de busca e status selecionados.'
              }
              icon={<Laptop className="h-6 w-6" />}
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredCompanyDevices.map((dev) => {
                const ip = dev.primaryIpAddress || dev.ipAddress;
                const health = dev.lastHealthScore ?? dev.healthScore;
                const cpu = dev.lastCpuUsagePercent ?? dev.cpuUsagePercent;
                const ram = dev.lastMemoryUsagePercent ?? dev.memoryUsagePercent;
                const disk = dev.lastHighestDiskUsagePercent ?? dev.diskUsagePercent;
                const hardwareModel =
                  [dev.manufacturer, dev.model].filter(Boolean).join(' ') || 'Modelo não informado';

                return (
                  <div
                    key={dev.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleEnterDevice(dev.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleEnterDevice(dev.id);
                      }
                    }}
                    className="iw-card flex cursor-pointer flex-col justify-between p-5 text-left transition hover:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30 dark:hover:border-brand-600"
                  >
                    <div>
                      {/* Topo do card */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3
                              className={cn(
                                'truncate text-sm font-bold text-slate-900 dark:text-white',
                                !dev.displayName?.trim() && 'font-mono'
                              )}
                            >
                              {dev.displayName?.trim() || dev.hostname}
                            </h3>
                            {(dev.pendingChangesCount ?? 0) > 0 && (
                              <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300">
                                {dev.pendingChangesCount} alt.
                              </span>
                            )}
                          </div>
                          {dev.displayName?.trim() && (
                            <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              Hostname: {dev.hostname}
                            </p>
                          )}
                          <p className="mt-0.5 truncate text-xs text-slate-600 dark:text-slate-300">
                            {hardwareModel}
                          </p>
                          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {dev.operatingSystem || 'Windows'}
                          </p>
                        </div>
                        <DeviceStatusBadge status={dev.status} />
                      </div>

                      {/* Metadados patrimoniais e rede */}
                      <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                        <div className="min-w-0">
                          <span className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <Tag className="h-3 w-3 shrink-0" />
                            Patrimônio
                          </span>
                          <p className="truncate font-mono font-semibold text-slate-800 dark:text-slate-200">
                            {dev.assetTag || 'Não atribuído'}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">IP Principal</span>
                          <p className="truncate font-mono text-slate-800 dark:text-slate-200">
                            {ip || '—'}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <span className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <User className="h-3 w-3 shrink-0" />
                            Responsável
                          </span>
                          <p className="truncate text-slate-800 dark:text-slate-200">
                            {dev.assignedUser || dev.loggedInUser || '—'}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">Saúde</span>
                          <p
                            className={cn(
                              'font-mono font-bold tabular-nums',
                              healthScoreColor(health ?? 100)
                            )}
                          >
                            {health != null ? `${health}/100` : '—'}
                          </p>
                        </div>
                      </div>

                      {/* Resumo CPU / RAM / Disco */}
                      <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
                        <div className="rounded-lg bg-slate-50 px-2.5 py-2 dark:bg-slate-800/60">
                          <div className="flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                            <Cpu className="h-3 w-3" />
                            CPU
                          </div>
                          <p className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                            {formatPercent(cpu)}
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 px-2.5 py-2 dark:bg-slate-800/60">
                          <div className="flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                            <MemoryStick className="h-3 w-3" />
                            RAM
                          </div>
                          <p className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                            {formatPercent(ram)}
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 px-2.5 py-2 dark:bg-slate-800/60">
                          <div className="flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                            <HardDrive className="h-3 w-3" />
                            Disco
                          </div>
                          <p className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                            {formatPercent(disk)}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Rodapé com todas as ações do computador */}
                    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleEnterDevice(dev.id);
                        }}
                        className="iw-btn-primary flex-1 justify-center px-3 py-1.5 text-xs"
                      >
                        <ClipboardCheck className="h-3.5 w-3.5" />
                        Ver Inventário
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate(`/devices/${dev.id}`);
                        }}
                        className="iw-btn-secondary px-2.5 py-1.5 text-xs"
                        title="Abrir detalhes e sensores do computador"
                      >
                        <Activity className="h-3.5 w-3.5" />
                        Detalhes &amp; Sensores
                      </button>
                      {canRemoteConnect && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            window.open(`/devices/${dev.id}/remote`, '_blank', 'noopener,noreferrer');
                          }}
                          title="Abrir console de acesso remoto"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                        >
                          <Monitor className="h-3.5 w-3.5" />
                          Conectar
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== NÍVEL 3: INVENTÁRIO COMPLETO DO COMPUTADOR ==================== */}
      {selectedDeviceId !== null && activeDevice && (
        <div className="w-full space-y-5">
          {(activeDevice.pendingChangesCount ?? 0) > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-5 py-3.5 text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/50 dark:text-amber-200">
              <div className="flex items-center gap-3">
                <ClipboardCheck className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
                <div>
                  <p className="text-sm font-semibold">
                    {activeDevice.pendingChangesCount === 1
                      ? 'Existe 1 alteração de hardware pendente de análise para este computador.'
                      : `Existem ${activeDevice.pendingChangesCount} alterações de hardware pendentes de análise para este computador.`}
                  </p>
                  <p className="text-xs text-amber-800/80 dark:text-amber-300/80">
                    Revise a diferença entre o hardware detectado e o inventário oficial para aprovar ou contestar.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate('/changes')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-amber-700"
              >
                Analisar / Aprovar Alterações
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Cabeçalho Patrimonial + Ações + QR Code */}
          <div className="iw-card p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    className={cn(
                      'text-lg font-bold text-slate-900 dark:text-white',
                      !activeDevice.displayName?.trim() && 'font-mono'
                    )}
                  >
                    {activeDevice.displayName?.trim() || activeDevice.hostname}
                  </h2>
                  <DeviceStatusBadge status={activeDevice.status} />
                  {officialApproved ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Inventário Oficial v{officialMeta?.currentVersion ?? 1}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      <ClipboardCheck className="h-3.5 w-3.5" />
                      Aguardando Aprovação Inicial
                    </span>
                  )}
                </div>
                {activeDevice.displayName?.trim() && (
                  <div className="mt-1">
                    <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300">
                      Hostname: {activeDevice.hostname}
                    </span>
                  </div>
                )}
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {activeDevice.operatingSystem || 'Windows'}
                  {officialMeta?.approvedAtUtc
                    ? ` · Aprovado em ${formatDateTime(officialMeta.approvedAtUtc)} por ${officialMeta.approvedByName || 'Administrador'}`
                    : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => navigate(`/devices/${activeDevice.id}`)}
                  className="iw-btn-secondary text-xs"
                >
                  <Activity className="h-4 w-4" />
                  Ver Sensores / Detalhes
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const compId = activeDevice.companyId || activeCompanyId || 'default';
                    try {
                      setCompanyLogoDataUrl(localStorage.getItem(`iw_company_logo_${compId}`) || '');
                    } catch {
                      setCompanyLogoDataUrl('');
                    }
                    setLabelAssetTag(
                      activeDevice.assetTag ||
                        `PAT-${activeDevice.id.slice(0, 6).toUpperCase()}`
                    );
                    setLabelModalOpen(true);
                  }}
                  className="iw-btn-secondary text-xs"
                >
                  <Printer className="h-4 w-4" />
                  Imprimir Etiqueta
                </button>
                {canRemoteConnect && (
                  <button
                    type="button"
                    onClick={() => window.open(`/devices/${activeDevice.id}/remote`, '_blank', 'noopener,noreferrer')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                  >
                    <Monitor className="h-4 w-4" />
                    Conectar Remoto
                  </button>
                )}
                {!officialApproved && canManageInventory && (
                  <button
                    type="button"
                    disabled={approveMutation.isPending}
                    onClick={() => approveMutation.mutate(activeDevice.id)}
                    className="iw-btn-primary text-xs"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Aprovar Inventário Inicial
                  </button>
                )}
                {canManageInventory && (
                  <button
                    type="button"
                    onClick={() => openAssetEditor(activeDevice)}
                    className="iw-btn-secondary text-xs"
                  >
                    <QrCode className="h-4 w-4" />
                    Dados Patrimoniais
                  </button>
                )}
                {canManageInventory && (
                  <button
                    type="button"
                    onClick={() => setManualModalOpen(true)}
                    className="iw-btn-secondary text-xs"
                  >
                    <Plus className="h-4 w-4" />
                    Componente Manual
                  </button>
                )}
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-6 border-t border-slate-100 pt-5 dark:border-slate-800">
              <dl className="grid flex-1 grid-cols-2 gap-5 text-xs sm:grid-cols-3 lg:grid-cols-6">
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Nº Patrimônio</dt>
                  <dd className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-white">
                    {activeDevice.assetTag || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Serial</dt>
                  <dd className="mt-0.5 font-mono text-sm text-slate-800 dark:text-slate-200">
                    {activeDevice.serialNumber || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Fabricante / Modelo</dt>
                  <dd className="mt-0.5 text-sm text-slate-800 dark:text-slate-200">
                    {[activeDevice.manufacturer, activeDevice.model].filter(Boolean).join(' ') || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Responsável</dt>
                  <dd className="mt-0.5 text-sm text-slate-800 dark:text-slate-200">
                    {activeDevice.assignedUser || activeDevice.loggedInUser || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">IP Principal</dt>
                  <dd className="mt-0.5 font-mono text-sm text-slate-800 dark:text-slate-200">
                    {activeDevice.primaryIpAddress || activeDevice.ipAddress || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Última Coleta</dt>
                  <dd className="mt-0.5 text-sm text-slate-800 dark:text-slate-200">
                    {formatDateTime(detectedQuery.data?.snapshot?.collectedAtUtc)}
                  </dd>
                </div>
              </dl>
              <div className="flex flex-col items-center gap-1">
                <QrCodeSvg
                  value={`INFRAWATCH:${activeDevice.id}:${activeDevice.assetTag || activeDevice.hostname}`}
                  size={96}
                />
                <span className="font-mono text-[10px] text-slate-500">
                  {activeDevice.assetTag || activeDevice.hostname}
                </span>
              </div>
            </div>
          </div>

          {/* Abas Detectado / Oficial Aprovado / Manuais */}
          <div className="iw-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3 dark:border-slate-800">
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setViewTab('detected')}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-xs font-medium transition',
                    viewTab === 'detected'
                      ? 'bg-brand-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  )}
                >
                  Detectado ({detectedComponents.length})
                </button>
                <button
                  type="button"
                  onClick={() => setViewTab('official')}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-xs font-medium transition',
                    viewTab === 'official'
                      ? 'bg-brand-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  )}
                >
                  Oficial Aprovado ({officialComponents.length})
                </button>
                <button
                  type="button"
                  onClick={() => setViewTab('manual')}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-xs font-medium transition',
                    viewTab === 'manual'
                      ? 'bg-brand-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  )}
                >
                  Manuais ({manualComponents.length})
                </button>
              </div>
            </div>

            {(() => {
              const isLoadingTab =
                (viewTab === 'detected' && detectedQuery.isLoading) ||
                (viewTab === 'official' && officialQuery.isLoading) ||
                (viewTab === 'manual' && manualQuery.isLoading);

              if (isLoadingTab) return <LoadingState message="Carregando componentes..." />;

              const list =
                viewTab === 'detected'
                  ? detectedComponents
                  : viewTab === 'official'
                    ? officialComponents
                    : manualComponents;

              if (list.length === 0) {
                return (
                  <div className="p-8 text-center text-xs text-slate-500">
                    {viewTab === 'official'
                      ? canManageInventory
                        ? 'Nenhum componente oficial aprovado ainda. Clique em "Aprovar Inventário Inicial" para consolidar a linha de base.'
                        : 'O inventário oficial deste equipamento ainda está aguardando aprovação pela equipe responsável.'
                      : viewTab === 'manual'
                        ? canManageInventory
                          ? 'Nenhum componente manual cadastrado. Utilize o botão "Componente Manual" para registrar fontes, gabinetes, nobreaks ou monitores.'
                          : 'Nenhum componente manual cadastrado para este equipamento.'
                        : 'Nenhum componente detectado retornado para este ativo.'}
                  </div>
                );
              }

              return (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
                      <tr>
                        <th className="px-4 py-3">Categoria</th>
                        <th className="px-4 py-3">Componente</th>
                        <th className="px-4 py-3">Fabricante / Modelo</th>
                        <th className="px-4 py-3">Serial</th>
                        <th className="px-4 py-3">Tipo</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {list.map((c, idx) => (
                        <tr key={c.id || `${c.category}-${c.name}-${idx}`}>
                          <td className="px-4 py-2.5 text-xs">
                            {COMPONENT_CATEGORY_LABEL[c.category] || c.category}
                          </td>
                          <td className="px-4 py-2.5 font-medium">{c.name}</td>
                          <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">
                            {[c.manufacturer, c.model].filter(Boolean).join(' ') || '—'}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs">{c.serialNumber || '—'}</td>
                          <td className="px-4 py-2.5 text-xs">
                            {viewTab === 'manual' || c.isManual
                              ? 'Manual'
                              : viewTab === 'official'
                                ? 'Oficial'
                                : 'Detectado'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Modal Dados Patrimoniais */}
      <Modal
        open={assetModalOpen}
        onClose={() => setAssetModalOpen(false)}
        title="Ficha Patrimonial do Equipamento"
        subtitle={activeDevice ? `Hostname técnico (Windows): ${activeDevice.hostname}` : undefined}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (activeDevice) saveAssetMutation.mutate(activeDevice.id);
          }}
          className="space-y-4"
        >
          <div>
            <label htmlFor="asset-display-name" className="iw-label">
              Nome de Identificação no Sistema
            </label>
            <input
              id="asset-display-name"
              type="text"
              maxLength={120}
              className="iw-input"
              placeholder="Ex.: Recepção - Caixa 01"
              value={assetForm.displayName}
              onChange={(e) => setAssetForm((f) => ({ ...f, displayName: e.target.value }))}
            />
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Deixe em branco para exibir o hostname padrão do Windows.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="iw-label">Nº Patrimônio</label>
              <input
                className="iw-input font-mono"
                placeholder="PAT-004821"
                value={assetForm.assetTag}
                onChange={(e) => setAssetForm((f) => ({ ...f, assetTag: e.target.value }))}
              />
            </div>
            <div>
              <label className="iw-label">Usuário Responsável</label>
              <input
                className="iw-input"
                placeholder="Nome do colaborador"
                value={assetForm.assignedUser}
                onChange={(e) => setAssetForm((f) => ({ ...f, assignedUser: e.target.value }))}
              />
            </div>
          </div>
          <div>
            <label className="iw-label">Observações Patrimoniais</label>
            <textarea
              rows={3}
              className="iw-input"
              value={assetForm.notes}
              onChange={(e) => setAssetForm((f) => ({ ...f, notes: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAssetModalOpen(false)} className="iw-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={saveAssetMutation.isPending} className="iw-btn-primary">
              {saveAssetMutation.isPending ? 'Salvando...' : 'Salvar Patrimônio'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Impressão de Etiqueta Patrimonial */}
      <Modal
        open={labelModalOpen && Boolean(activeDevice)}
        onClose={() => setLabelModalOpen(false)}
        title="Impressão de Etiqueta Patrimonial"
        subtitle={activeDevice ? `${activeDevice.displayName || activeDevice.hostname}` : undefined}
      >
        {activeDevice && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="iw-label">Número do Patrimônio</label>
                <input
                  type="text"
                  className="iw-input font-mono uppercase"
                  value={labelAssetTag}
                  onChange={(e) => setLabelAssetTag(e.target.value.toUpperCase())}
                  placeholder="EX: PAT-000123"
                />
              </div>
              <div>
                <label className="iw-label">Logo da Empresa (PNG/JPG/SVG)</label>
                <input
                  type="file"
                  accept="image/*"
                  className="iw-input py-1.5 text-xs"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      const result = typeof reader.result === 'string' ? reader.result : '';
                      setCompanyLogoDataUrl(result);
                      const compId = activeDevice.companyId || activeCompanyId || 'default';
                      try {
                        localStorage.setItem(`iw_company_logo_${compId}`, result);
                      } catch {
                        // ignora limite de storage
                      }
                    };
                    reader.readAsDataURL(file);
                  }}
                />
              </div>
            </div>

            {/* Pré-visualização da Etiqueta */}
            <div className="flex justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 dark:border-slate-700 dark:bg-slate-800/40">
              <div className="w-[320px] rounded-lg border-2 border-slate-900 bg-white p-4 text-slate-900 shadow-sm">
                <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-2.5">
                  {companyLogoDataUrl ? (
                    <img
                      src={companyLogoDataUrl}
                      alt="Logo da empresa"
                      className="max-h-10 max-w-[120px] object-contain"
                    />
                  ) : (
                    <span className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                      {activeDevice.companyName || 'InfraWatch'}
                    </span>
                  )}
                  <div className="text-right">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      Patrimônio
                    </p>
                    <p className="font-mono text-sm font-extrabold leading-tight">
                      {labelAssetTag || '—'}
                    </p>
                  </div>
                </div>
                <div className="pt-2.5 text-center">
                  <BarcodeSvg value={labelAssetTag || '000000'} height={48} />
                  <p className="mt-1 font-mono text-xs font-bold tracking-widest">
                    {labelAssetTag || '000000'}
                  </p>
                  <p className="mt-0.5 truncate text-[10px] text-slate-600">
                    {activeDevice.displayName || activeDevice.hostname}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLabelModalOpen(false)}
                className="iw-btn-secondary"
              >
                Fechar
              </button>
              <button
                type="button"
                onClick={() => {
                  const tag = (labelAssetTag || '000000').trim();
                  const { bars, width } = buildCode39Bars(tag);
                  const rects = bars
                    .map((b) => `<rect x="${b.x}" y="0" width="${b.w}" height="48" fill="#000" />`)
                    .join('');
                  const logoHtml = companyLogoDataUrl
                    ? `<img src="${companyLogoDataUrl}" style="max-height:36px;max-width:120px;object-fit:contain;" />`
                    : `<span style="font-size:11px;font-weight:800;text-transform:uppercase;">${(activeDevice.companyName || 'InfraWatch').replace(/</g, '&lt;')}</span>`;
                  const host = (activeDevice.displayName || activeDevice.hostname || '').replace(/</g, '&lt;');
                  const win = window.open('', '_blank', 'width=460,height=320');
                  if (!win) return;
                  win.document.write(`<!doctype html><html><head><meta charset="utf-8"/><title>Etiqueta ${tag}</title>
<style>
  @page { size: 70mm 40mm; margin: 2mm; }
  body { margin: 0; font-family: Arial, sans-serif; display: flex; align-items: center; justify-content: center; background: #fff; color: #000; }
  .label { width: 66mm; border: 1.5px solid #000; border-radius: 4px; padding: 3mm; box-sizing: border-box; }
  .top { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #cbd5e1; padding-bottom: 2mm; margin-bottom: 2mm; }
  .tag-lbl { font-size: 7px; text-transform: uppercase; color: #475569; margin: 0; text-align: right; }
  .tag-val { font-family: monospace; font-size: 12px; font-weight: 800; margin: 0; text-align: right; }
  .bc-text { font-family: monospace; font-size: 10px; font-weight: 700; letter-spacing: 1.5px; text-align: center; margin: 1mm 0 0; }
  .host { font-size: 8px; color: #334155; text-align: center; margin: 0.5mm 0 0; }
</style></head><body>
  <div class="label">
    <div class="top">${logoHtml}<div><p class="tag-lbl">Patrimônio</p><p class="tag-val">${tag.replace(/</g, '&lt;')}</p></div></div>
    <svg viewBox="0 0 ${width} 48" width="100%" height="38" preserveAspectRatio="xMidYMid meet"><rect x="0" y="0" width="${width}" height="48" fill="#fff"/>${rects}</svg>
    <p class="bc-text">${tag.replace(/</g, '&lt;')}</p>
    <p class="host">${host}</p>
  </div>
  <script>window.onload=function(){window.print();setTimeout(function(){window.close();},300);};</script>
</body></html>`);
                  win.document.close();
                }}
                className="iw-btn-primary"
              >
                <Printer className="h-4 w-4" />
                Imprimir Etiqueta
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Componente Manual */}
      <Modal
        open={manualModalOpen}
        onClose={() => setManualModalOpen(false)}
        title="Cadastrar Componente Manual"
        subtitle="Registre itens não detectáveis por software (fonte, gabinete, cooler, nobreak, etc.)."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (activeDevice) addManualMutation.mutate(activeDevice.id);
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="iw-label">Categoria</label>
              <select
                value={manualForm.category}
                onChange={(e) =>
                  setManualForm((f) => ({ ...f, category: e.target.value as HardwareComponentCategory }))
                }
                className="iw-input"
              >
                {MANUAL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {COMPONENT_CATEGORY_LABEL[cat]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="iw-label">Nome / Descrição Curta</label>
              <input
                required
                className="iw-input"
                placeholder="Ex.: Fonte 650W 80 Plus Gold"
                value={manualForm.name}
                onChange={(e) => setManualForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>
            <div>
              <label className="iw-label">Fabricante</label>
              <input
                className="iw-input"
                placeholder="Ex.: Corsair / APC / Noctua"
                value={manualForm.manufacturer}
                onChange={(e) => setManualForm((f) => ({ ...f, manufacturer: e.target.value }))}
              />
            </div>
            <div>
              <label className="iw-label">Modelo</label>
              <input
                className="iw-input"
                placeholder="RM650x"
                value={manualForm.model}
                onChange={(e) => setManualForm((f) => ({ ...f, model: e.target.value }))}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="iw-label">Número de Série</label>
              <input
                className="iw-input font-mono"
                placeholder="SN-..."
                value={manualForm.serialNumber}
                onChange={(e) => setManualForm((f) => ({ ...f, serialNumber: e.target.value }))}
              />
            </div>
            <div>
              <label className="iw-label">Nº Patrimônio</label>
              <input
                className="iw-input font-mono"
                placeholder="PAT-..."
                value={manualForm.assetTag}
                onChange={(e) => setManualForm((f) => ({ ...f, assetTag: e.target.value }))}
              />
            </div>
          </div>
          <div>
            <label className="iw-label">Observações</label>
            <textarea
              rows={2}
              className="iw-input"
              value={manualForm.notes}
              onChange={(e) => setManualForm((f) => ({ ...f, notes: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setManualModalOpen(false)} className="iw-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={addManualMutation.isPending} className="iw-btn-primary">
              {addManualMutation.isPending ? 'Registrando...' : 'Adicionar Componente'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
