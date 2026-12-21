import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  FileBarChart2,
  FileCode2,
  GlobeLock,
  HardDrive,
  Laptop,
  Loader2,
  LogOut,
  MemoryStick,
  Monitor,
  Package,
  Play,
  Plus,
  Power,
  Printer,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  ShieldCheck,
  Terminal,
  Trash2,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { cn, formatDateTime } from '@/lib/format';
import {
  CompanySelectorGrid,
  HierarchyBreadcrumb,
  type CompanyCardItem,
} from '@/components/hierarchy/CompanySelectorGrid';
import { EmptyState } from '@/components/ui/EmptyState';
import type { Company, DeviceSummary } from '@/types/api';

type RmmTab = 'terminal' | 'patches' | 'scripts' | 'discovery' | 'site-block' | 'report';

type RemoteCommandType =
  | 'PowerShell'
  | 'Cmd'
  | 'PowerRestart'
  | 'PowerShutdown'
  | 'PowerLogoff'
  | 'WingetListUpgrades'
  | 'WingetUpgrade'
  | 'WingetInstall'
  | 'WingetUninstall'
  | 'NetworkDiscovery'
  | 'WakeOnLan'
  | 'WindowsUpdateScan'
  | 'WindowsUpdateInstall'
  | 'ApplySiteBlockPolicy';

type RemoteCommandStatus = 'Pending' | 'Running' | 'Succeeded' | 'Failed' | 'TimedOut';

interface RemoteCommandItem {
  id: string;
  commandId?: string;
  deviceId: string;
  deviceHostname?: string;
  commandType: RemoteCommandType;
  payload: string;
  status: RemoteCommandStatus;
  exitCode?: number | null;
  stdOut?: string | null;
  stdErr?: string | null;
  createdAtUtc: string;
  completedAtUtc?: string | null;
}

interface SoftwareCatalogItem {
  id: string;
  name: string;
  packageId: string;
  source: string;
  category: string;
  description?: string | null;
  isBuiltIn: boolean;
}

interface ScriptTemplateItem {
  id: string;
  name: string;
  description: string;
  category: string;
  scriptType: 'PowerShell' | 'Cmd' | string;
  content: string;
  isBuiltIn: boolean;
}

interface DiscoveredNetworkAsset {
  id?: string;
  ipAddress: string;
  hostname?: string | null;
  macAddress?: string | null;
  assetType: string;
  openPorts: string;
  isOnline: boolean;
  latencyMs?: number | null;
  lastSeenAtUtc?: string | null;
}

interface SiteBlockPolicy {
  companyId: string;
  enabled: boolean;
  blockedDomains: string[];
  updatedAtUtc?: string | null;
}

interface ExecutiveReportDevice {
  id?: string;
  hostname: string;
  displayName?: string | null;
  status: string;
  primaryIpAddress?: string | null;
  lastHealthScore?: number | null;
  lastComplianceScore?: number | null;
  lastSeenAtUtc?: string | null;
}

interface ExecutiveReportSummary {
  totalDevices?: number;
  onlineDevices?: number;
  offlineDevices?: number;
  averageHealthScore?: number;
  averageComplianceScore?: number;
  alertsOpenLast30Days?: number;
  alertsResolvedLast30Days?: number;
  ticketsOpenLast30Days?: number;
  ticketsResolvedLast30Days?: number;
  disksAtRiskCount?: number;
}

interface ExecutiveReportResponse {
  generatedAtUtc?: string;
  company?: {
    id?: string;
    name?: string;
    legalName?: string | null;
    taxId?: string | null;
  };
  summary?: ExecutiveReportSummary;
  disksAtRisk?: unknown[];
  devices?: ExecutiveReportDevice[];
}

interface FeedbackBanner {
  type: 'success' | 'error' | 'info';
  message: string;
}

interface PowerConfirmState {
  type: 'PowerRestart' | 'PowerShutdown' | 'PowerLogoff';
  label: string;
  description: string;
}

const TABS: { id: RmmTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'terminal', label: 'Terminal & Energia', icon: Terminal },
  { id: 'patches', label: 'Patches & Softwares', icon: Package },
  { id: 'scripts', label: 'Scripts & Automações', icon: FileCode2 },
  { id: 'discovery', label: 'Descoberta de Rede', icon: Wifi },
  { id: 'site-block', label: 'Bloqueio de Sites', icon: GlobeLock },
  { id: 'report', label: 'Relatório Executivo', icon: FileBarChart2 },
];

const STATUS_BADGE: Record<RemoteCommandStatus, { label: string; className: string }> = {
  Pending: {
    label: 'Pendente',
    className: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
  },
  Running: {
    label: 'Executando',
    className: 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30',
  },
  Succeeded: {
    label: 'Concluído',
    className: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
  },
  Failed: {
    label: 'Falhou',
    className: 'bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30',
  },
  TimedOut: {
    label: 'Tempo Esgotado',
    className: 'bg-orange-500/15 text-orange-600 dark:text-orange-400 border-orange-500/30',
  },
};

function toArray<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  if (res && typeof res === 'object' && 'items' in res) {
    const items = (res as { items?: unknown }).items;
    return Array.isArray(items) ? (items as T[]) : [];
  }
  return [];
}

export function RmmPage() {
  useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlDeviceId = searchParams.get('deviceId') || '';
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<RmmTab>('terminal');
  const [companyId, setCompanyId] = useState<string>('');
  const [deviceId, setDeviceId] = useState<string>(urlDeviceId);
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  // Terminal & Energia state
  const [shellType, setShellType] = useState<'PowerShell' | 'Cmd'>('PowerShell');
  const [commandInput, setCommandInput] = useState('');
  const [wolMac, setWolMac] = useState('');
  const [powerConfirm, setPowerConfirm] = useState<PowerConfirmState | null>(null);

  // Patches & Softwares state
  const [softwareSearch, setSoftwareSearch] = useState('');

  // Scripts modal state
  const [scriptModalOpen, setScriptModalOpen] = useState(false);
  const [newScriptName, setNewScriptName] = useState('');
  const [newScriptDesc, setNewScriptDesc] = useState('');
  const [newScriptCategory, setNewScriptCategory] = useState('Manutenção');
  const [newScriptType, setNewScriptType] = useState<'PowerShell' | 'Cmd'>('PowerShell');
  const [newScriptContent, setNewScriptContent] = useState('');

  // Site block state
  const [siteBlockEnabled, setSiteBlockEnabled] = useState(false);
  const [blockedDomainsText, setBlockedDomainsText] = useState('');

  const notify = (type: FeedbackBanner['type'], message: string) => {
    setFeedback({ type, message });
    setTimeout(() => {
      setFeedback((curr) => (curr?.message === message ? null : curr));
    }, 6000);
  };

  // Companies query
  const companiesQuery = useQuery({
    queryKey: ['rmm', 'companies'],
    queryFn: async () => toArray<Company>(await api.get('/api/v1/companies')),
    staleTime: 60_000,
  });

  // All devices query (for level 1 company card metrics & direct ?deviceId= lookup)
  const allDevicesQuery = useQuery({
    queryKey: ['rmm', 'devices', 'all'],
    queryFn: async () =>
      toArray<DeviceSummary>(await api.get('/api/v1/devices', { pageSize: 1000 })),
    staleTime: 30_000,
  });

  // Preserve direct selection when URL contains ?deviceId=...
  useEffect(() => {
    if (!urlDeviceId) return;
    const found = (allDevicesQuery.data ?? []).find((d) => d.id === urlDeviceId);
    if (found) {
      if (companyId !== found.companyId) setCompanyId(found.companyId);
      if (deviceId !== found.id) setDeviceId(found.id);
    }
  }, [urlDeviceId, allDevicesQuery.data, companyId, deviceId]);

  const companyCards = useMemo<CompanyCardItem[]>(() => {
    const companies = companiesQuery.data ?? [];
    const allDevices = allDevicesQuery.data ?? [];
    return companies.map((company) => {
      const devices = allDevices.filter((d) => d.companyId === company.id);
      const online = devices.filter((d) => d.status === 'Online').length;
      const offline = Math.max(0, devices.length - online);
      return {
        id: company.id,
        name: company.name,
        legalName: company.legalName,
        taxId: company.taxId,
        metrics: [
          { label: 'Equipamentos', value: devices.length, tone: 'default' },
          { label: 'Online', value: online, tone: online > 0 ? 'success' : 'muted' },
          { label: 'Offline', value: offline, tone: offline > 0 ? 'danger' : 'muted' },
        ],
        footerHint: devices.length === 1 ? '1 equipamento' : `${devices.length} equipamentos`,
      };
    });
  }, [companiesQuery.data, allDevicesQuery.data]);

  // Devices query filtered by company
  const devicesQuery = useQuery({
    queryKey: ['rmm', 'devices', companyId],
    queryFn: async () =>
      toArray<DeviceSummary>(
        await api.get('/api/v1/devices', { companyId: companyId || undefined, pageSize: 200 })
      ),
    enabled: Boolean(companyId),
    staleTime: 30_000,
  });

  const handleSelectCompany = (nextCompanyId: string) => {
    setCompanyId(nextCompanyId);
    setDeviceId('');
    if (urlDeviceId) {
      const next = new URLSearchParams(searchParams);
      next.delete('deviceId');
      setSearchParams(next, { replace: true });
    }
  };

  const handleSelectDevice = (nextDeviceId: string) => {
    setDeviceId(nextDeviceId);
    const next = new URLSearchParams(searchParams);
    next.set('deviceId', nextDeviceId);
    setSearchParams(next, { replace: true });
  };

  const handleBackToCompanies = () => {
    setCompanyId('');
    setDeviceId('');
    if (urlDeviceId) {
      const next = new URLSearchParams(searchParams);
      next.delete('deviceId');
      setSearchParams(next, { replace: true });
    }
  };

  const handleBackToDevices = () => {
    setDeviceId('');
    if (urlDeviceId) {
      const next = new URLSearchParams(searchParams);
      next.delete('deviceId');
      setSearchParams(next, { replace: true });
    }
  };

  const selectedDevice = useMemo(
    () => (devicesQuery.data ?? []).find((d) => d.id === deviceId) ?? null,
    [devicesQuery.data, deviceId]
  );

  const selectedCompany = useMemo(
    () => (companiesQuery.data ?? []).find((c) => c.id === companyId) ?? null,
    [companiesQuery.data, companyId]
  );

  // Remote commands history for selected device (polls every 3s while Pending/Running)
  const commandsQuery = useQuery({
    queryKey: ['rmm', 'commands', deviceId],
    queryFn: async () =>
      toArray<RemoteCommandItem>(
        await api.get('/api/v1/rmm/commands', { deviceId: deviceId || undefined })
      ),
    enabled: Boolean(deviceId),
    refetchInterval: (query) => {
      const list = query.state.data ?? [];
      const hasActive = list.some((c) => c.status === 'Pending' || c.status === 'Running');
      return hasActive ? 3_000 : false;
    },
  });

  // Software catalog
  const softwareCatalogQuery = useQuery({
    queryKey: ['rmm', 'software-catalog'],
    queryFn: async () => toArray<SoftwareCatalogItem>(await api.get('/api/v1/rmm/software-catalog')),
    enabled: activeTab === 'patches',
    staleTime: 60_000,
  });

  // Scripts library
  const scriptsQuery = useQuery({
    queryKey: ['rmm', 'scripts'],
    queryFn: async () => toArray<ScriptTemplateItem>(await api.get('/api/v1/rmm/scripts')),
    enabled: activeTab === 'scripts',
    staleTime: 30_000,
  });

  // Network discovery
  const discoveryQuery = useQuery({
    queryKey: ['rmm', 'network-discovery', companyId],
    queryFn: async () =>
      toArray<DiscoveredNetworkAsset>(
        await api.get('/api/v1/rmm/network-discovery', { companyId: companyId || undefined })
      ),
    enabled: activeTab === 'discovery' && Boolean(companyId),
  });

  // Site block policy
  const siteBlockQuery = useQuery({
    queryKey: ['rmm', 'site-block', companyId],
    queryFn: async () => api.get<SiteBlockPolicy>(`/api/v1/rmm/site-block/${companyId}`),
    enabled: activeTab === 'site-block' && Boolean(companyId),
  });

  useEffect(() => {
    if (siteBlockQuery.data) {
      setSiteBlockEnabled(Boolean(siteBlockQuery.data.enabled));
      setBlockedDomainsText((siteBlockQuery.data.blockedDomains ?? []).join('\n'));
    }
  }, [siteBlockQuery.data]);

  // Executive report
  const reportQuery = useQuery({
    queryKey: ['rmm', 'executive-report', companyId],
    queryFn: async () => api.get<ExecutiveReportResponse>(`/api/v1/rmm/executive-report/${companyId}`),
    enabled: activeTab === 'report' && Boolean(companyId),
  });

  // Mutations
  const dispatchCommandMutation = useMutation({
    mutationFn: async (input: {
      targetDeviceId?: string;
      commandType: RemoteCommandType;
      payload: string;
      timeoutSeconds?: number;
      successMessage?: string;
    }) => {
      const targetId = input.targetDeviceId ?? deviceId;
      if (!targetId) throw new Error('Selecione um equipamento antes de enviar o comando.');
      return api.post<RemoteCommandItem>('/api/v1/rmm/commands', {
        deviceId: targetId,
        commandType: input.commandType,
        payload: input.payload,
        timeoutSeconds: input.timeoutSeconds ?? 120,
      });
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['rmm', 'commands', deviceId] });
      notify('success', variables.successMessage || 'Comando enviado para a fila do agente.');
    },
    onError: (err: Error) => {
      notify('error', err.message || 'Falha ao enviar comando.');
    },
  });

  const batchCommandMutation = useMutation({
    mutationFn: async (input: {
      commandType: RemoteCommandType;
      payload: string;
      label: string;
    }) => {
      if (!companyId) throw new Error('Selecione uma empresa.');
      return api.post('/api/v1/rmm/commands', {
        companyId,
        commandType: input.commandType,
        payload: input.payload,
      });
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['rmm', 'commands'] });
      notify('success', `Script "${variables.label}" enviado para todos os computadores da empresa.`);
    },
    onError: (err: Error) => {
      notify('error', err.message || 'Falha ao executar comando em lote.');
    },
  });

  const createScriptMutation = useMutation({
    mutationFn: async () => {
      return api.post<ScriptTemplateItem>('/api/v1/rmm/scripts', {
        name: newScriptName.trim(),
        description: newScriptDesc.trim(),
        category: newScriptCategory.trim() || 'Geral',
        scriptType: newScriptType,
        content: newScriptContent,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rmm', 'scripts'] });
      setScriptModalOpen(false);
      setNewScriptName('');
      setNewScriptDesc('');
      setNewScriptCategory('Manutenção');
      setNewScriptType('PowerShell');
      setNewScriptContent('');
      notify('success', 'Script salvo na biblioteca com sucesso.');
    },
    onError: (err: Error) => {
      notify('error', err.message || 'Não foi possível criar o script.');
    },
  });

  const saveSiteBlockMutation = useMutation({
    mutationFn: async () => {
      if (!companyId) throw new Error('Selecione uma empresa.');
      const domains = blockedDomainsText
        .split(/\r?\n/)
        .map((line) => line.trim().toLowerCase())
        .filter(Boolean);
      return api.put<SiteBlockPolicy>(`/api/v1/rmm/site-block/${companyId}`, {
        enabled: siteBlockEnabled,
        blockedDomains: Array.from(new Set(domains)),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rmm', 'site-block', companyId] });
      notify('success', 'Política de bloqueio salva e aplicada em todos os PCs da empresa.');
    },
    onError: (err: Error) => {
      notify('error', err.message || 'Falha ao salvar política de bloqueio de sites.');
    },
  });

  const handleSendShellCommand = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = commandInput.trim();
    if (!trimmed) return;
    dispatchCommandMutation.mutate(
      {
        commandType: shellType,
        payload: trimmed,
        successMessage: `Comando ${shellType} enviado.`,
      },
      {
        onSuccess: () => setCommandInput(''),
      }
    );
  };

  const handleWakeOnLan = () => {
    const mac = wolMac.trim();
    if (!mac) {
      notify('error', 'Informe o endereço MAC para enviar o Wake-on-LAN.');
      return;
    }
    dispatchCommandMutation.mutate({
      commandType: 'WakeOnLan',
      payload: mac,
      successMessage: `Pacote Wake-on-LAN enviado para ${mac}.`,
    });
  };

  const filteredCatalog = useMemo(() => {
    const list = softwareCatalogQuery.data ?? [];
    const term = softwareSearch.trim().toLowerCase();
    if (!term) return list;
    return list.filter(
      (item) =>
        item.name.toLowerCase().includes(term) ||
        item.packageId.toLowerCase().includes(term) ||
        item.category.toLowerCase().includes(term)
    );
  }, [softwareCatalogQuery.data, softwareSearch]);

  const hasActiveCommands = (commandsQuery.data ?? []).some(
    (c) => c.status === 'Pending' || c.status === 'Running'
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between print:hidden">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600/10 text-blue-600 dark:bg-blue-500/20 dark:text-blue-400">
              <Terminal className="h-5 w-5" />
            </span>
            Automação RMM
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Terminal remoto, controle de energia, patches, catálogo de softwares, scripts, rede, bloqueio de sites e relatórios executivos.
          </p>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={cn(
            'flex items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm print:hidden',
            feedback.type === 'success' &&
              'border-emerald-500/30 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300',
            feedback.type === 'error' &&
              'border-red-500/30 bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-300',
            feedback.type === 'info' &&
              'border-blue-500/30 bg-blue-50 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300'
          )}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' && <CheckCircle2 className="h-4 w-4 shrink-0" />}
            {feedback.type === 'error' && <XCircle className="h-4 w-4 shrink-0" />}
            {feedback.type === 'info' && <Clock className="h-4 w-4 shrink-0" />}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="rounded p-1 hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="Fechar aviso"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Nível 1 — Cards de Empresas */}
      {!companyId && (
        <CompanySelectorGrid
          companies={companyCards}
          onSelectCompany={handleSelectCompany}
          actionLabel="Ver computadores"
          emptyTitle="Nenhuma empresa encontrada"
          emptyDescription="Cadastre uma empresa ou ajuste o filtro de busca."
        />
      )}

      {/* Nível 2 — Computadores da Empresa */}
      {companyId && !deviceId && (
        <div className="space-y-4">
          <HierarchyBreadcrumb
            backLabel="Voltar para Empresas"
            onBack={handleBackToCompanies}
            crumbs={[
              { label: 'Empresas', onClick: handleBackToCompanies },
              { label: selectedCompany?.name || 'Empresa' },
            ]}
          />

          {devicesQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              Carregando computadores...
            </div>
          ) : (devicesQuery.data ?? []).length === 0 ? (
            <EmptyState
              title="Nenhum computador encontrado"
              description="Esta empresa ainda não possui equipamentos cadastrados."
              icon={<Laptop className="h-6 w-6" />}
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {(devicesQuery.data ?? []).map((device) => {
                const isOnline = device.status === 'Online';
                return (
                  <div
                    key={device.id}
                    className="iw-card flex flex-col justify-between p-5 transition hover:border-brand-400 hover:shadow-md dark:hover:border-brand-600"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
                            <Laptop className="h-5 w-5" />
                          </div>
                          <div className="min-w-0">
                            <h3 className="truncate text-base font-bold text-slate-900 dark:text-white">
                              {device.displayName || device.hostname}
                            </h3>
                            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                              {device.primaryIpAddress || 'IP não informado'}
                            </p>
                          </div>
                        </div>
                        <span
                          className={cn(
                            'shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
                            isOnline
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300'
                          )}
                        >
                          {isOnline ? 'Online' : 'Offline'}
                        </span>
                      </div>

                      <p className="mt-3 truncate text-xs text-slate-600 dark:text-slate-400">
                        {device.operatingSystem || 'Sistema operacional não informado'}
                      </p>

                      <div className="mt-4 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                        <div className="flex items-center gap-2">
                          <Cpu className="h-4 w-4 text-slate-400" />
                          <div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">CPU</p>
                            <p className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                              {device.cpuUsagePercent != null ? `${Math.round(device.cpuUsagePercent)}%` : '—'}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <MemoryStick className="h-4 w-4 text-slate-400" />
                          <div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">Memória</p>
                            <p className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                              {device.memoryUsagePercent != null ? `${Math.round(device.memoryUsagePercent)}%` : '—'}
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSelectDevice(device.id)}
                      className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700"
                    >
                      Abrir Automação RMM
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Nível 3 — Área de Automação RMM */}
      {companyId && deviceId && (
        <div className="space-y-6">
          <div className="print:hidden">
            <HierarchyBreadcrumb
              backLabel="Voltar para Computadores"
              onBack={handleBackToDevices}
              crumbs={[
                { label: 'Empresas', onClick: handleBackToCompanies },
                { label: selectedCompany?.name || 'Empresa', onClick: handleBackToDevices },
                { label: selectedDevice?.displayName || selectedDevice?.hostname || 'Computador' },
              ]}
            />
          </div>

          {/* Tabs */}
          <div className="flex overflow-x-auto border-b border-slate-200 dark:border-slate-800 print:hidden">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'flex shrink-0 items-center gap-2 border-b-2 px-4 py-3 text-sm font-medium transition-colors',
                isActive
                  ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                  : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:text-slate-400 dark:hover:border-slate-700 dark:hover:text-slate-200'
              )}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Terminal & Energia */}
      {activeTab === 'terminal' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          {/* Console */}
          <div className="xl:col-span-2 flex flex-col rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-950">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-red-500/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-amber-500/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/80" />
                <span className="ml-2 text-xs font-mono text-slate-600 dark:text-slate-300">
                  {selectedDevice ? `${selectedDevice.hostname} (${shellType})` : 'Selecione um equipamento'}
                </span>
                {hasActiveCommands && (
                  <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-2 py-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Atualizando (3s)
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
                  <button
                    type="button"
                    onClick={() => setShellType('PowerShell')}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                      shellType === 'PowerShell'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    )}
                  >
                    PowerShell
                  </button>
                  <button
                    type="button"
                    onClick={() => setShellType('Cmd')}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                      shellType === 'Cmd'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    )}
                  >
                    CMD
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => commandsQuery.refetch()}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                  title="Atualizar saída"
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', commandsQuery.isFetching && 'animate-spin')} />
                </button>
              </div>
            </div>

            {/* Dark terminal output */}
            <div className="min-h-[380px] max-h-[520px] flex-1 overflow-y-auto bg-slate-950 p-4 font-mono text-xs text-slate-200 space-y-4">
              {!deviceId && (
                <p className="text-slate-500">
                  Selecione uma empresa e um equipamento no topo para iniciar a sessão remota.
                </p>
              )}

              {deviceId && commandsQuery.isLoading && (
                <div className="flex items-center gap-2 text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Carregando histórico de comandos...
                </div>
              )}

              {deviceId && !commandsQuery.isLoading && (commandsQuery.data ?? []).length === 0 && (
                <p className="text-slate-500">
                  Nenhum comando executado neste equipamento ainda. Digite um comando abaixo para começar.
                </p>
              )}

              {(commandsQuery.data ?? []).map((cmd) => {
                const badge = STATUS_BADGE[cmd.status] ?? STATUS_BADGE.Pending;
                return (
                  <div
                    key={cmd.id || cmd.commandId}
                    className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-emerald-400 font-semibold">
                          {cmd.commandType === 'Cmd' ? 'C:\\>' : 'PS>'}
                        </span>
                        <span className="text-slate-100 break-all">{cmd.payload || cmd.commandType}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={cn('rounded border px-2 py-0.5 text-[10px] font-medium', badge.className)}>
                          {badge.label}
                        </span>
                        <span className="text-[10px] text-slate-500">{formatDateTime(cmd.createdAtUtc)}</span>
                      </div>
                    </div>

                    {cmd.stdOut && (
                      <pre className="whitespace-pre-wrap break-words rounded bg-black/50 p-2.5 text-emerald-300/95">
                        {cmd.stdOut}
                      </pre>
                    )}

                    {cmd.stdErr && (
                      <pre className="whitespace-pre-wrap break-words rounded bg-red-950/40 p-2.5 text-red-300">
                        {cmd.stdErr}
                      </pre>
                    )}

                    {(cmd.status === 'Pending' || cmd.status === 'Running') && !cmd.stdOut && !cmd.stdErr && (
                      <p className="flex items-center gap-1.5 text-slate-400 italic">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Aguardando resposta do agente...
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Command Input */}
            <form
              onSubmit={handleSendShellCommand}
              className="flex items-center gap-2 border-t border-slate-800 bg-slate-900 p-3"
            >
              <span className="font-mono text-xs font-semibold text-emerald-400 pl-1">
                {shellType === 'Cmd' ? 'CMD>' : 'PS>'}
              </span>
              <input
                type="text"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                disabled={!deviceId || dispatchCommandMutation.isPending}
                placeholder={
                  shellType === 'PowerShell'
                    ? 'Ex.: Get-Service | Where-Object {$_.Status -eq "Running"}'
                    : 'Ex.: ipconfig /all'
                }
                className="flex-1 bg-transparent font-mono text-sm text-white placeholder-slate-500 focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!deviceId || !commandInput.trim() || dispatchCommandMutation.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {dispatchCommandMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                Executar
              </button>
            </form>
          </div>

          {/* Power actions & Wake-on-LAN */}
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Power className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  Controle de Energia
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Ações imediatas com confirmação de segurança no computador selecionado.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-2.5">
                <button
                  type="button"
                  disabled={!deviceId}
                  onClick={() =>
                    setPowerConfirm({
                      type: 'PowerRestart',
                      label: 'Reiniciar Computador',
                      description: `Deseja realmente reiniciar "${selectedDevice?.hostname ?? ''}" agora?`,
                    })
                  }
                  className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm font-medium text-amber-700 hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-300"
                >
                  <span className="flex items-center gap-2">
                    <RotateCw className="h-4 w-4" />
                    Reiniciar
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!deviceId}
                  onClick={() =>
                    setPowerConfirm({
                      type: 'PowerShutdown',
                      label: 'Desligar Computador',
                      description: `Deseja realmente desligar "${selectedDevice?.hostname ?? ''}" agora?`,
                    })
                  }
                  className="flex items-center justify-between rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm font-medium text-red-700 hover:bg-red-500/20 disabled:opacity-50 dark:text-red-300"
                >
                  <span className="flex items-center gap-2">
                    <Power className="h-4 w-4" />
                    Desligar
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!deviceId}
                  onClick={() =>
                    setPowerConfirm({
                      type: 'PowerLogoff',
                      label: 'Fazer Logoff',
                      description: `Deseja encerrar a sessão ativa do usuário em "${selectedDevice?.hostname ?? ''}"?`,
                    })
                  }
                  className="flex items-center justify-between rounded-lg border border-slate-300 bg-slate-100 px-4 py-3 text-sm font-medium text-slate-800 hover:bg-slate-200 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                >
                  <span className="flex items-center gap-2">
                    <LogOut className="h-4 w-4" />
                    Fazer Logoff
                  </span>
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Wake-on-LAN (MAC)</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Envie um Magic Packet pela rede local usando o agente selecionado como relay.
              </p>
              <input
                type="text"
                value={wolMac}
                onChange={(e) => setWolMac(e.target.value)}
                placeholder="AA:BB:CC:DD:EE:FF"
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
              <button
                type="button"
                disabled={!deviceId || dispatchCommandMutation.isPending}
                onClick={handleWakeOnLan}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-700"
              >
                <Wifi className="h-4 w-4" />
                Acordar Equipamento (WoL)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Patches & Softwares */}
      {activeTab === 'patches' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Gerenciamento de Atualizações (Windows Update &amp; winget)
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Dispare verificações e instalações remotas em{' '}
              <span className="font-medium text-slate-800 dark:text-slate-200">
                {selectedDevice?.hostname ?? 'um equipamento selecionado'}
              </span>
              .
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                disabled={!deviceId || dispatchCommandMutation.isPending}
                onClick={() =>
                  dispatchCommandMutation.mutate({
                    commandType: 'WindowsUpdateScan',
                    payload: '',
                    successMessage: 'Verificação do Windows Update iniciada.',
                  })
                }
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                <Search className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                Verificar Atualizações Windows
              </button>

              <button
                type="button"
                disabled={!deviceId || dispatchCommandMutation.isPending}
                onClick={() =>
                  dispatchCommandMutation.mutate({
                    commandType: 'WingetListUpgrades',
                    payload: '',
                    successMessage: 'Listagem de atualizações winget solicitada.',
                  })
                }
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                <RefreshCw className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                Listar Atualizações winget
              </button>

              <button
                type="button"
                disabled={!deviceId || dispatchCommandMutation.isPending}
                onClick={() =>
                  dispatchCommandMutation.mutate({
                    commandType: 'WindowsUpdateInstall',
                    payload: '',
                    timeoutSeconds: 600,
                    successMessage: 'Instalação de Windows Updates iniciada.',
                  })
                }
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                Instalar Windows Updates
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Catálogo de Softwares (winget)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Instale ou desinstale aplicativos padronizados com 1 clique no PC selecionado.
                </p>
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={softwareSearch}
                  onChange={(e) => setSoftwareSearch(e.target.value)}
                  placeholder="Buscar software..."
                  className="h-9 w-full sm:w-64 rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>
            </div>

            {softwareCatalogQuery.isLoading ? (
              <div className="flex items-center justify-center py-12 text-sm text-slate-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Carregando catálogo de softwares...
              </div>
            ) : softwareCatalogQuery.isError ? (
              <div className="rounded-lg border border-red-500/30 bg-red-50 p-4 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">
                Não foi possível carregar o catálogo de softwares.
              </div>
            ) : filteredCatalog.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700">
                Nenhum software encontrado no catálogo.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {filteredCatalog.map((pkg) => (
                  <div
                    key={pkg.id}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-950/50"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-semibold text-slate-900 dark:text-white">{pkg.name}</h3>
                        <span className="shrink-0 rounded-full bg-blue-500/10 px-2 py-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                          {pkg.category}
                        </span>
                      </div>
                      <p className="font-mono text-xs text-slate-500 dark:text-slate-400">{pkg.packageId}</p>
                      {pkg.description && (
                        <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">{pkg.description}</p>
                      )}
                    </div>

                    <div className="mt-4 flex items-center gap-2">
                      <button
                        type="button"
                        disabled={!deviceId || dispatchCommandMutation.isPending}
                        onClick={() =>
                          dispatchCommandMutation.mutate({
                            commandType: 'WingetInstall',
                            payload: pkg.packageId,
                            timeoutSeconds: 300,
                            successMessage: `Instalação de "${pkg.name}" enviada para ${selectedDevice?.hostname}.`,
                          })
                        }
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Instalar
                      </button>
                      <button
                        type="button"
                        disabled={!deviceId || dispatchCommandMutation.isPending}
                        onClick={() =>
                          dispatchCommandMutation.mutate({
                            commandType: 'WingetUninstall',
                            payload: pkg.packageId,
                            timeoutSeconds: 300,
                            successMessage: `Desinstalação de "${pkg.name}" enviada para ${selectedDevice?.hostname}.`,
                          })
                        }
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-500/20 disabled:opacity-50 dark:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Desinstalar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Scripts & Automações */}
      {activeTab === 'scripts' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Biblioteca de Scripts &amp; Automações
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Execute scripts padronizados em um equipamento ou em toda a empresa em lote.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setScriptModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
            >
              <Plus className="h-4 w-4" />
              Novo Script
            </button>
          </div>

          {scriptsQuery.isLoading ? (
            <div className="flex items-center justify-center py-12 text-sm text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Carregando scripts...
            </div>
          ) : scriptsQuery.isError ? (
            <div className="rounded-lg border border-red-500/30 bg-red-50 p-4 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">
              Erro ao carregar a biblioteca de scripts.
            </div>
          ) : (scriptsQuery.data ?? []).length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900">
              Nenhum script cadastrado. Clique em &ldquo;Novo Script&rdquo; para criar o primeiro.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {(scriptsQuery.data ?? []).map((script) => {
                const cmdType: RemoteCommandType =
                  script.scriptType.toLowerCase() === 'cmd' ? 'Cmd' : 'PowerShell';
                return (
                  <div
                    key={script.id}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-semibold text-slate-900 dark:text-white">{script.name}</h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400">{script.description}</p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {script.category}
                          </span>
                          <span className="rounded-full bg-blue-500/10 px-2 py-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                            {script.scriptType}
                          </span>
                        </div>
                      </div>
                      <pre className="max-h-28 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-xs text-slate-300">
                        {script.content}
                      </pre>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!deviceId || dispatchCommandMutation.isPending}
                        onClick={() =>
                          dispatchCommandMutation.mutate({
                            commandType: cmdType,
                            payload: script.content,
                            successMessage: `Script "${script.name}" enviado para ${selectedDevice?.hostname}.`,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Executar no PC
                      </button>

                      <button
                        type="button"
                        disabled={!companyId || batchCommandMutation.isPending}
                        onClick={() =>
                          batchCommandMutation.mutate({
                            commandType: cmdType,
                            payload: script.content,
                            label: script.name,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                      >
                        <Building2 className="h-3.5 w-3.5" />
                        Executar em toda a Empresa (Lote)
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Descoberta de Rede */}
      {activeTab === 'discovery' && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-slate-200 p-5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Descoberta de Ativos na Rede Local
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Identifica impressoras, roteadores, switches, servidores e estações na sub-rede da empresa.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => discoveryQuery.refetch()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', discoveryQuery.isFetching && 'animate-spin')} />
                Atualizar
              </button>
              <button
                type="button"
                disabled={!deviceId || dispatchCommandMutation.isPending}
                onClick={() =>
                  dispatchCommandMutation.mutate({
                    commandType: 'NetworkDiscovery',
                    payload: '',
                    timeoutSeconds: 180,
                    successMessage: 'Varredura de rede local iniciada pelo agente.',
                  })
                }
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Wifi className="h-3.5 w-3.5" />
                Escanear Rede Local
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">IP</th>
                  <th className="px-4 py-3 font-medium">Hostname</th>
                  <th className="px-4 py-3 font-medium">Tipo</th>
                  <th className="px-4 py-3 font-medium">Portas Abertas</th>
                  <th className="px-4 py-3 font-medium">MAC</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {discoveryQuery.isLoading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      <Loader2 className="mr-2 inline h-4 w-4 animate-spin" />
                      Carregando ativos descobertos...
                    </td>
                  </tr>
                ) : (discoveryQuery.data ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      Nenhum ativo descoberto ainda. Clique em &ldquo;Escanear Rede Local&rdquo;.
                    </td>
                  </tr>
                ) : (
                  (discoveryQuery.data ?? []).map((asset, idx) => (
                    <tr key={`${asset.ipAddress}-${idx}`} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3 font-mono text-xs text-slate-900 dark:text-white">
                        {asset.ipAddress}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                        {asset.hostname || '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {asset.assetType || 'Desconhecido'}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                        {asset.openPorts || '—'}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                        {asset.macAddress || '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium',
                            asset.isOnline
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                              : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                          )}
                        >
                          <span
                            className={cn(
                              'h-1.5 w-1.5 rounded-full',
                              asset.isOnline ? 'bg-emerald-500' : 'bg-slate-400'
                            )}
                          />
                          {asset.isOnline ? 'Online' : 'Offline'}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: Bloqueio de Sites */}
      {activeTab === 'site-block' && (
        <div className="max-w-3xl rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-6">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <GlobeLock className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              Bloqueio de Sites — {selectedCompany?.name ?? 'Empresa'}
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Os domínios configurados abaixo são aplicados via arquivo hosts e política local em todos os computadores da empresa.
            </p>
          </div>

          {siteBlockQuery.isLoading ? (
            <div className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Carregando política atual...
            </div>
          ) : (
            <>
              <label className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 cursor-pointer dark:border-slate-800 dark:bg-slate-950">
                <div>
                  <span className="text-sm font-medium text-slate-900 dark:text-white">
                    Ativar Bloqueio de Sites nesta Empresa
                  </span>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Quando desativado, os domínios bloqueados serão liberados na próxima sincronização.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={siteBlockEnabled}
                  onChange={(e) => setSiteBlockEnabled(e.target.checked)}
                  className="h-5 w-5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
              </label>

              <div className="space-y-2">
                <label className="block text-sm font-medium text-slate-800 dark:text-slate-200">
                  Domínios bloqueados (um por linha)
                </label>
                <textarea
                  rows={8}
                  value={blockedDomainsText}
                  onChange={(e) => setBlockedDomainsText(e.target.value)}
                  placeholder={'facebook.com\ninstagram.com\ntiktok.com\nyoutube.com'}
                  className="w-full rounded-lg border border-slate-200 bg-white p-3 font-mono text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {siteBlockQuery.data?.updatedAtUtc
                    ? `Última atualização: ${formatDateTime(siteBlockQuery.data.updatedAtUtc)}`
                    : 'Política ainda não atualizada.'}
                </span>
                <button
                  type="button"
                  disabled={!companyId || saveSiteBlockMutation.isPending}
                  onClick={() => saveSiteBlockMutation.mutate()}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {saveSiteBlockMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-4 w-4" />
                  )}
                  Salvar e Aplicar em Todos os PCs
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 6: Relatório Executivo */}
      {activeTab === 'report' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Relatório Executivo — {selectedCompany?.name ?? 'Empresa'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Resumo consolidado pronto para apresentação ao cliente e exportação em PDF.
              </p>
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
            >
              <Printer className="h-4 w-4" />
              Imprimir / Salvar PDF
            </button>
          </div>

          {reportQuery.isLoading ? (
            <div className="flex items-center justify-center py-12 text-sm text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Gerando relatório executivo...
            </div>
          ) : reportQuery.isError ? (
            <div className="rounded-lg border border-red-500/30 bg-red-50 p-4 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">
              Não foi possível carregar o relatório executivo desta empresa.
            </div>
          ) : (
            <div className="space-y-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 print:border-0 print:shadow-none">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-4 dark:border-slate-800">
                <div>
                  <h3 className="text-xl font-bold text-slate-900 dark:text-white">
                    {reportQuery.data?.company?.name || selectedCompany?.name || 'Relatório Executivo'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    InfraWatch Enterprise — Relatório Gerencial de TI
                  </p>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Gerado em:{' '}
                  {formatDateTime(reportQuery.data?.generatedAtUtc || new Date().toISOString())}
                </span>
              </div>

              {/* KPIs */}
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <KpiCard
                  label="Total de Equipamentos"
                  value={String(reportQuery.data?.summary?.totalDevices ?? 0)}
                  icon={Monitor}
                />
                <KpiCard
                  label="Online / Offline"
                  value={`${reportQuery.data?.summary?.onlineDevices ?? 0} / ${reportQuery.data?.summary?.offlineDevices ?? 0}`}
                  icon={CheckCircle2}
                />
                <KpiCard
                  label="Saúde Média"
                  value={`${Math.round(reportQuery.data?.summary?.averageHealthScore ?? 0)}%`}
                  icon={ShieldCheck}
                />
                <KpiCard
                  label="Conformidade Patrimonial"
                  value={`${Math.round(reportQuery.data?.summary?.averageComplianceScore ?? 0)}%`}
                  icon={FileBarChart2}
                />
                <KpiCard
                  label="Alertas (30d)"
                  value={String(
                    (reportQuery.data?.summary?.alertsOpenLast30Days ?? 0) +
                      (reportQuery.data?.summary?.alertsResolvedLast30Days ?? 0)
                  )}
                  icon={AlertTriangle}
                />
                <KpiCard
                  label="Chamados (30d)"
                  value={String(
                    (reportQuery.data?.summary?.ticketsOpenLast30Days ?? 0) +
                      (reportQuery.data?.summary?.ticketsResolvedLast30Days ?? 0)
                  )}
                  icon={Clock}
                />
                <KpiCard
                  label="Discos em Risco"
                  value={String(
                    reportQuery.data?.summary?.disksAtRiskCount ??
                      reportQuery.data?.disksAtRisk?.length ??
                      0
                  )}
                  icon={HardDrive}
                />
              </div>

              {/* Machines Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3 font-medium">Equipamento</th>
                      <th className="px-4 py-3 font-medium">IP</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium">Saúde</th>
                      <th className="px-4 py-3 font-medium">Conformidade</th>
                      <th className="px-4 py-3 font-medium">Último Contato</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {(reportQuery.data?.devices ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                          Nenhum equipamento listado no relatório.
                        </td>
                      </tr>
                    ) : (
                      (reportQuery.data?.devices ?? []).map((dev, idx) => (
                        <tr key={dev.id || `${dev.hostname}-${idx}`}>
                          <td className="px-4 py-3 font-medium text-slate-900 dark:text-white">
                            {dev.displayName || dev.hostname}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                            {dev.primaryIpAddress || '—'}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={cn(
                                'rounded-full px-2 py-0.5 text-xs font-medium',
                                dev.status === 'Online'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                                  : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                              )}
                            >
                              {dev.status}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                            {dev.lastHealthScore != null ? `${Math.round(dev.lastHealthScore)}%` : '—'}
                          </td>
                          <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                            {dev.lastComplianceScore != null ? `${Math.round(dev.lastComplianceScore)}%` : '—'}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
                            {dev.lastSeenAtUtc ? formatDateTime(dev.lastSeenAtUtc) : '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Power Confirmation Modal */}
      {powerConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-start gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <AlertTriangle className="h-5 w-5" />
              </span>
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">{powerConfirm.label}</h3>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{powerConfirm.description}</p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPowerConfirm(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = powerConfirm;
                  setPowerConfirm(null);
                  dispatchCommandMutation.mutate({
                    commandType: action.type,
                    payload: '',
                    successMessage: `Comando "${action.label}" enviado para ${selectedDevice?.hostname}.`,
                  });
                }}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Script Modal */}
      {scriptModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Novo Script</h3>
              <button
                type="button"
                onClick={() => setScriptModalOpen(false)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                createScriptMutation.mutate();
              }}
              className="space-y-4"
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Nome</label>
                  <input
                    required
                    value={newScriptName}
                    onChange={(e) => setNewScriptName(e.target.value)}
                    placeholder="Ex.: Limpar cache DNS"
                    className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Tipo</label>
                  <select
                    value={newScriptType}
                    onChange={(e) => setNewScriptType(e.target.value as 'PowerShell' | 'Cmd')}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    <option value="PowerShell">PowerShell</option>
                    <option value="Cmd">CMD</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Categoria</label>
                  <input
                    value={newScriptCategory}
                    onChange={(e) => setNewScriptCategory(e.target.value)}
                    placeholder="Manutenção, Rede, Segurança..."
                    className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Descrição</label>
                  <input
                    value={newScriptDesc}
                    onChange={(e) => setNewScriptDesc(e.target.value)}
                    placeholder="Resumo do que o script faz"
                    className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Conteúdo do Script</label>
                <textarea
                  required
                  rows={6}
                  value={newScriptContent}
                  onChange={(e) => setNewScriptContent(e.target.value)}
                  placeholder={newScriptType === 'PowerShell' ? 'Clear-DnsClientCache' : 'ipconfig /flushdns'}
                  className="w-full rounded-lg border border-slate-200 bg-slate-950 p-3 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-blue-500 focus:outline-none dark:border-slate-700"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setScriptModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={createScriptMutation.isPending}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {createScriptMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                  Salvar Script
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
        </div>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
      <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
        <span className="text-xs font-medium">{label}</span>
        <Icon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
      </div>
      <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{value}</div>
    </div>
  );
}
