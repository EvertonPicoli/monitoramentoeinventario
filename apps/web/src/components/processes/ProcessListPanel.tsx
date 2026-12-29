import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  ExternalLink,
  FileCheck2,
  FileWarning,
  Globe,
  HardDrive,
  Hash,
  Layers,
  Loader2,
  MemoryStick,
  Network,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { cn, formatBytes, formatDateTime, formatPercent, formatRelativeTime } from '@/lib/format';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type {
  DeviceProcessSnapshot,
  DeviceVirusScanResult,
  NetworkConnectionItem,
  ProcessVirusScanItem,
  RunningProcessItem,
} from '@/types/api';

type ProcessSortKey = 'memory' | 'cpu' | 'name' | 'pid' | 'threads';
type PanelSubTab = 'processes' | 'connections';
type ConnectionQuickFilter = 'ALL' | 'LISTENING' | 'ESTABLISHED' | 'TCP' | 'UDP';

const CONNECTION_FILTERS: Array<{ value: ConnectionQuickFilter; label: string }> = [
  { value: 'ALL', label: 'Todas' },
  { value: 'LISTENING', label: 'LISTENING' },
  { value: 'ESTABLISHED', label: 'ESTABLISHED' },
  { value: 'TCP', label: 'TCP' },
  { value: 'UDP', label: 'UDP' },
];

const SORT_OPTIONS: Array<{ value: ProcessSortKey; label: string }> = [
  { value: 'memory', label: 'Memória RAM' },
  { value: 'cpu', label: 'CPU %' },
  { value: 'name', label: 'Nome A–Z' },
  { value: 'pid', label: 'PID' },
  { value: 'threads', label: 'Threads' },
];

const PRIORITY_LABEL: Record<string, string> = {
  Idle: 'Ociosa',
  BelowNormal: 'Abaixo do normal',
  Normal: 'Normal',
  AboveNormal: 'Acima do normal',
  High: 'Alta',
  RealTime: 'Tempo real',
};

function getCpuBarColor(cpu: number): string {
  if (cpu >= 70) return 'bg-red-500 dark:bg-red-400';
  if (cpu >= 35) return 'bg-amber-500 dark:bg-amber-400';
  return 'bg-sky-500 dark:bg-sky-400';
}

function getCpuTextColor(cpu: number): string {
  if (cpu >= 70) return 'text-red-600 dark:text-red-400';
  if (cpu >= 35) return 'text-amber-600 dark:text-amber-400';
  return 'text-slate-900 dark:text-slate-100';
}

function getMemoryBarColor(ratio: number): string {
  if (ratio >= 0.7) return 'bg-red-500 dark:bg-red-400';
  if (ratio >= 0.35) return 'bg-amber-500 dark:bg-amber-400';
  return 'bg-brand-500 dark:bg-brand-400';
}

function renderVirusTotalBadge(item?: ProcessVirusScanItem) {
  if (!item) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400">
        —
      </span>
    );
  }

  const totalEngines = item.totalEngines > 0 ? item.totalEngines : item.maliciousCount + item.suspiciousCount + item.harmlessCount + item.undetectedCount;
  const score = totalEngines > 0 ? `${item.maliciousCount}/${totalEngines}` : `${item.maliciousCount}`;

  let badgeClass =
    'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300';
  let label = 'Desconhecido';
  let icon = <ShieldQuestion className="h-3 w-3 shrink-0" />;

  switch (item.verdict) {
    case 'Malicious':
      badgeClass =
        'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/70 dark:text-red-300';
      label = `Infectado ${score}`;
      icon = <ShieldAlert className="h-3 w-3 shrink-0" />;
      break;
    case 'Suspicious':
      badgeClass =
        'border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950/70 dark:text-orange-300';
      label = totalEngines > 0 ? `Suspeito ${item.suspiciousCount}/${totalEngines}` : 'Suspeito';
      icon = <AlertTriangle className="h-3 w-3 shrink-0" />;
      break;
    case 'Clean':
      badgeClass =
        'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
      label = totalEngines > 0 ? `Limpo ${score}` : item.threatLabel || 'Limpo';
      icon = <ShieldCheck className="h-3 w-3 shrink-0" />;
      break;
    case 'NoHash':
      badgeClass =
        'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300';
      label = item.threatLabel || 'Acesso Restrito';
      break;
    case 'Error':
      badgeClass =
        'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300';
      label = 'Erro';
      break;
    case 'NotFound':
    default:
      if (item.message?.startsWith('Na fila') || item.message?.startsWith('Aguardando')) {
        badgeClass =
          'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/80 dark:bg-sky-950/50 dark:text-sky-300';
        label = 'Na fila';
        icon = <Clock className="h-3 w-3 shrink-0" />;
      } else {
        label = 'Não catalogado';
      }
      break;
  }

  const content = (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap',
        badgeClass
      )}
      title={item.threatLabel || item.message || label}
    >
      {icon}
      <span>{label}</span>
      {item.virusTotalUrl && <ExternalLink className="h-2.5 w-2.5 opacity-75" />}
    </span>
  );

  const showInlineDiag = !item.virusTotalUrl && Boolean(item.message) && !item.message?.startsWith('Na fila');

  const badgeNode = item.virusTotalUrl ? (
    <a
      href={item.virusTotalUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex transition hover:opacity-85"
    >
      {content}
    </a>
  ) : (
    content
  );

  if (showInlineDiag) {
    return (
      <div className="flex flex-col items-start gap-0.5">
        {badgeNode}
        <span
          className="max-w-[230px] truncate text-[10px] text-slate-500 dark:text-slate-400"
          title={item.message ?? undefined}
        >
          {item.message}
        </span>
      </div>
    );
  }

  return badgeNode;
}

function getConnectionStateBadgeClass(state: string, protocol: string): string {
  const normState = (state || '').toUpperCase();
  const normProto = (protocol || '').toUpperCase();

  if (normProto === 'UDP' || normState === 'UDP' || normState === 'NONE' || normState === '') {
    return 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300';
  }
  if (normState === 'ESTABLISHED') {
    return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
  }
  if (normState === 'LISTENING' || normState === 'LISTEN') {
    return 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300';
  }
  if (normState === 'TIME_WAIT' || normState === 'CLOSE_WAIT' || normState === 'FIN_WAIT_1' || normState === 'FIN_WAIT_2' || normState === 'SYN_SENT' || normState === 'SYN_RCVD') {
    return 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300';
  }
  return 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300';
}

function formatEndpoint(address?: string | null, port?: number | null): string {
  if (!address && (port == null || port === 0)) return '—';
  const addr = address || '*';
  if (port == null) return addr;
  return addr.includes(':') ? `[${addr}]:${port}` : `${addr}:${port}`;
}

export interface ProcessListPanelProps {
  deviceId: string;
}

export function ProcessListPanel({ deviceId }: ProcessListPanelProps) {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<PanelSubTab>('processes');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<ProcessSortKey>('memory');
  const [expandedPids, setExpandedPids] = useState<Record<number, boolean>>({});
  const [connSearch, setConnSearch] = useState('');
  const [connFilter, setConnFilter] = useState<ConnectionQuickFilter>('ALL');
  const [scanResult, setScanResult] = useState<DeviceVirusScanResult | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanStatusText, setScanStatusText] = useState<string>('');
  const [isAnalyzingAi, setIsAnalyzingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiAnalysis, setAiAnalysis] = useState<{ provider: string; analysis: string; analyzedAtUtc: string } | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState<number>(0);
  const cancelScanRef = useRef(false);

  useEffect(() => {
    cancelScanRef.current = true;
    setIsScanning(false);
    setCooldownSeconds(0);
    setScanStatusText('');
    setScanResult(null);
    setScanError(null);
    setExpandedPids({});
    setConnSearch('');
    setConnFilter('ALL');
  }, [deviceId]);

  const toggleExpandPid = (pid: number) => {
    setExpandedPids((prev) => ({ ...prev, [pid]: !prev[pid] }));
  };

  useEffect(() => {
    return () => {
      cancelScanRef.current = true;
    };
  }, []);

  const processesQuery = useQuery({
    queryKey: ['device-processes', deviceId],
    queryFn: async () => {
      return api.get<DeviceProcessSnapshot>(`/api/v1/devices/${deviceId}/processes`);
    },
    enabled: Boolean(deviceId),
    refetchInterval: 15_000,
  });

  const stopVirusScan = () => {
    cancelScanRef.current = true;
    setIsScanning(false);
    setCooldownSeconds(0);
    setScanStatusText('');
  };

  const runFullVirusScan = async () => {
    if (isScanning) return;
    cancelScanRef.current = false;
    setIsScanning(true);
    setScanError(null);
    setCooldownSeconds(0);
    setScanStatusText('Iniciando varredura completa de todos os processos...');

    try {
      const scanStartedAt = Date.now();
      let round = 0;
      const maxRounds = 120; // segurança contra loop infinito

      while (!cancelScanRef.current && round < maxRounds) {
        round++;
        setScanStatusText(
          round === 1
            ? 'Consultando hashes SHA-256 na base do VirusTotal...'
            : `Consultando lote ${round} no VirusTotal...`
        );

        const data = await api.post<DeviceVirusScanResult>(
          `/api/v1/devices/${deviceId}/processes/scan-virustotal?maxLiveLookups=10`
        );

        if (cancelScanRef.current) break;

        // Garante feedback visual mínimo de 650ms quando 100% dos processos já estão em cache
        const elapsed = Date.now() - scanStartedAt;
        if (round === 1 && elapsed < 650) {
          await new Promise((resolve) => setTimeout(resolve, 650 - elapsed));
          if (cancelScanRef.current) break;
        }

        setScanResult(data);

        if (!data.apiConfigured) {
          break;
        }

        const items = data.items ?? [];

        const hasAuthError = items.some(
          (r) => r.verdict === 'Error' && (r.message?.includes('401') || r.message?.includes('403') || r.message?.includes('inválida'))
        );
        if (hasAuthError) {
          break;
        }

        const remainingQueued = items.filter(
          (r) =>
            r.verdict === 'NotFound' &&
            (r.message?.startsWith('Na fila') || r.message?.startsWith('Aguardando'))
        ).length;

        if (remainingQueued === 0) {
          break;
        }

        const hitRateLimit =
          Boolean(data.rateLimited) ||
          Boolean(data.notice?.includes('429')) ||
          Boolean(data.notice?.toLowerCase().includes('cota')) ||
          items.some((r) => r.message?.includes('limite de requisições'));

        if (hitRateLimit) {
          for (let sec = 16; sec > 0; sec--) {
            if (cancelScanRef.current) break;
            setCooldownSeconds(sec);
            setScanStatusText(
              `Limite gratuito do VirusTotal (4/min) atingido. Restam ${remainingQueued} processo(s) — retomando automaticamente em ${sec}s...`
            );
            await new Promise((resolve) => setTimeout(resolve, 1000));
          }
          setCooldownSeconds(0);
        } else {
          setScanStatusText(`Restam ${remainingQueued} processo(s) — avançando para o próximo lote...`);
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
      }
    } catch (err) {
      if (!cancelScanRef.current) {
        setScanError(
          err instanceof ApiError
            ? err.message
            : 'Não foi possível concluir a análise no VirusTotal.'
        );
      }
    } finally {
      setIsScanning(false);
      setCooldownSeconds(0);
      setScanStatusText('');
    }
  };

  const scanByPid = useMemo(() => {
    const map = new Map<number, ProcessVirusScanItem>();
    if (!scanResult?.items) return map;
    for (const item of scanResult.items) {
      map.set(item.pid, item);
    }
    return map;
  }, [scanResult]);

  const flaggedProcesses = useMemo(() => {
    if (!scanResult?.items) return [];
    return scanResult.items.filter(
      (item) => item.verdict === 'Malicious' || item.verdict === 'Suspicious'
    );
  }, [scanResult]);

  const queuedProcessesCount = useMemo(() => {
    if (!scanResult?.items) return 0;
    return scanResult.items.filter(
      (item) =>
        item.verdict === 'NotFound' &&
        (item.message?.startsWith('Na fila') || item.message?.startsWith('Aguardando'))
    ).length;
  }, [scanResult]);

  const showVirusTotalColumn = Boolean(scanResult?.apiConfigured);

  const snapshot = processesQuery.data;
  const processes = snapshot?.processes ?? [];
  const connections = snapshot?.connections ?? [];

  const connectionsByPid = useMemo(() => {
    const map = new Map<number, NetworkConnectionItem[]>();
    for (const conn of connections) {
      const list = map.get(conn.pid);
      if (list) {
        list.push(conn);
      } else {
        map.set(conn.pid, [conn]);
      }
    }
    return map;
  }, [connections]);

  const connectionStats = useMemo(() => {
    let listening = 0;
    let established = 0;
    let udp = 0;
    for (const c of connections) {
      const proto = (c.protocol || '').toUpperCase();
      const state = (c.state || '').toUpperCase();
      if (proto === 'UDP') udp++;
      if (state === 'LISTENING' || state === 'LISTEN') listening++;
      if (state === 'ESTABLISHED') established++;
    }
    return {
      total: connections.length,
      listening,
      established,
      udp,
    };
  }, [connections]);

  const filteredConnections = useMemo(() => {
    const q = connSearch.trim().toLowerCase();
    return connections.filter((c) => {
      const proto = (c.protocol || '').toUpperCase();
      const state = (c.state || '').toUpperCase();

      if (connFilter === 'LISTENING' && state !== 'LISTENING' && state !== 'LISTEN') return false;
      if (connFilter === 'ESTABLISHED' && state !== 'ESTABLISHED') return false;
      if (connFilter === 'TCP' && proto !== 'TCP') return false;
      if (connFilter === 'UDP' && proto !== 'UDP') return false;

      if (!q) return true;
      return (
        c.localAddress.toLowerCase().includes(q) ||
        String(c.localPort).includes(q) ||
        (c.remoteAddress ?? '').toLowerCase().includes(q) ||
        (c.remotePort != null && String(c.remotePort).includes(q)) ||
        c.processName.toLowerCase().includes(q) ||
        String(c.pid).includes(q) ||
        (c.executablePath ?? '').toLowerCase().includes(q) ||
        state.toLowerCase().includes(q) ||
        proto.toLowerCase().includes(q)
      );
    });
  }, [connections, connSearch, connFilter]);

  const maxMemoryBytes = useMemo(() => {
    if (processes.length === 0) return 1;
    let max = 0;
    for (const p of processes) {
      if (p.workingSetBytes > max) max = p.workingSetBytes;
    }
    return max > 0 ? max : 1;
  }, [processes]);

  const filteredProcesses = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? processes.filter((p) => {
          return (
            p.name.toLowerCase().includes(q) ||
            String(p.pid).includes(q) ||
            (p.windowTitle ?? '').toLowerCase().includes(q) ||
            (p.executablePath ?? '').toLowerCase().includes(q) ||
            (p.companyName ?? '').toLowerCase().includes(q) ||
            (p.fileDescription ?? '').toLowerCase().includes(q) ||
            (p.signerName ?? '').toLowerCase().includes(q) ||
            (p.commandLine ?? '').toLowerCase().includes(q)
          );
        })
      : [...processes];

    list.sort((a: RunningProcessItem, b: RunningProcessItem) => {
      switch (sortBy) {
        case 'memory':
          return b.workingSetBytes - a.workingSetBytes || b.cpuPercent - a.cpuPercent;
        case 'cpu':
          return b.cpuPercent - a.cpuPercent || b.workingSetBytes - a.workingSetBytes;
        case 'name':
          return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
        case 'pid':
          return a.pid - b.pid;
        case 'threads':
          return b.threadCount - a.threadCount || b.handleCount - a.handleCount;
      }
    });

    return list;
  }, [processes, search, sortBy]);

  if (processesQuery.isLoading) {
    return <LoadingState message="Carregando processos em execução..." />;
  }

  if (processesQuery.isError) {
    return <ErrorState error={processesQuery.error} onRetry={() => void processesQuery.refetch()} />;
  }

  if (!snapshot || processes.length === 0) {
    return (
      <EmptyState
        title="Nenhum processo coletado ainda"
        description="Aguardando o próximo envio de snapshot de processos pelo agente Windows deste computador."
        icon={<Layers className="h-6 w-6" />}
        action={
          <button
            type="button"
            onClick={() => void processesQuery.refetch()}
            className="iw-btn-secondary inline-flex items-center gap-1.5 text-xs"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', processesQuery.isFetching && 'animate-spin')} />
            Atualizar agora
          </button>
        }
      />
    );
  }

  const nonRespondingCount = processes.filter((p) => !p.responding).length;
  const processTableColSpan = showVirusTotalColumn ? 9 : 8;

  return (
    <div className="space-y-4">
      {/* Seletor de Sub-aba: Processos (Process Explorer) vs Conexões e Portas (CurrPorts) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Visualização de processos e conexões de rede"
          className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-900/70"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'processes'}
            onClick={() => setActiveTab('processes')}
            className={cn(
              'inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition',
              activeTab === 'processes'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            )}
          >
            <Layers className="h-3.5 w-3.5 text-brand-500" />
            <span>Processos</span>
            <span
              className={cn(
                'rounded-full px-2 py-0.5 font-mono text-[11px] tabular-nums',
                activeTab === 'processes'
                  ? 'bg-brand-50 text-brand-700 dark:bg-brand-950/70 dark:text-brand-300'
                  : 'bg-slate-200/80 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
              )}
            >
              {processes.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'connections'}
            onClick={() => setActiveTab('connections')}
            className={cn(
              'inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition',
              activeTab === 'connections'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            )}
          >
            <Network className="h-3.5 w-3.5 text-sky-500" />
            <span>Conexões e Portas</span>
            <span
              className={cn(
                'rounded-full px-2 py-0.5 font-mono text-[11px] tabular-nums',
                activeTab === 'connections'
                  ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300'
                  : 'bg-slate-200/80 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
              )}
            >
              {connections.length}
            </span>
          </button>
        </div>

        <span className="text-[11px] text-slate-500 dark:text-slate-400" title={formatDateTime(snapshot.collectedAtUtc)}>
          Última coleta: <strong className="font-medium text-slate-700 dark:text-slate-300">{formatRelativeTime(snapshot.collectedAtUtc)}</strong> · Auto 15s
        </span>
      </div>

      {activeTab === 'connections' ? (
        connections.length === 0 ? (
          <EmptyState
            title="Nenhuma conexão TCP/UDP coletada ainda"
            description="O agente Windows v1.0.13.0 enviará as conexões TCP/UDP e portas abertas (CurrPorts) no próximo ciclo de coleta."
            icon={<Network className="h-6 w-6" />}
            action={
              <button
                type="button"
                onClick={() => void processesQuery.refetch()}
                className="iw-btn-secondary inline-flex items-center gap-1.5 text-xs"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', processesQuery.isFetching && 'animate-spin')} />
                Atualizar agora
              </button>
            }
          />
        ) : (
          <div className="space-y-4">
            {/* 4 KPIs compactos de Conexões e Portas */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="iw-card p-3.5">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Total de Conexões</span>
                  <Network className="h-4 w-4 text-brand-500" />
                </div>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {connectionStats.total}
                </p>
              </div>

              <div className="iw-card p-3.5">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Portas Abertas (LISTENING)</span>
                  <Radio className="h-4 w-4 text-sky-500" />
                </div>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-sky-700 dark:text-sky-400">
                  {connectionStats.listening}
                </p>
              </div>

              <div className="iw-card p-3.5">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Estabelecidas (ESTABLISHED)</span>
                  <Globe className="h-4 w-4 text-emerald-500" />
                </div>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {connectionStats.established}
                </p>
              </div>

              <div className="iw-card p-3.5">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>UDP</span>
                  <Activity className="h-4 w-4 text-slate-500" />
                </div>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {connectionStats.udp}
                </p>
              </div>
            </div>

            {/* Busca e Filtros rápidos */}
            <div className="iw-card flex flex-wrap items-center justify-between gap-3 p-3.5">
              <div className="relative min-w-[240px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={connSearch}
                  onChange={(e) => setConnSearch(e.target.value)}
                  placeholder="Buscar por IP local/remoto, porta, processo ou PID..."
                  className="iw-input pl-9"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {CONNECTION_FILTERS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    onClick={() => setConnFilter(f.value)}
                    className={cn(
                      'rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition',
                      connFilter === f.value
                        ? 'border-brand-500 bg-brand-50 text-brand-700 dark:border-brand-500 dark:bg-brand-950/60 dark:text-brand-300'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                    )}
                  >
                    {f.label}
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() => void processesQuery.refetch()}
                  disabled={processesQuery.isFetching}
                  className="iw-btn-secondary ml-1 inline-flex h-8 items-center gap-1.5 px-3 text-xs"
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', processesQuery.isFetching && 'animate-spin')} />
                  Atualizar
                </button>
              </div>
            </div>

            {/* Tabela CurrPorts */}
            {filteredConnections.length === 0 ? (
              <EmptyState
                title="Nenhuma conexão encontrada para o filtro"
                description="Ajuste o termo de busca ou o filtro de estado/protocolo para visualizar outras conexões."
                icon={<Network className="h-6 w-6" />}
              />
            ) : (
              <div className="iw-card overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <span>
                    Exibindo <strong className="font-mono text-slate-700 dark:text-slate-200">{filteredConnections.length}</strong> de{' '}
                    <strong className="font-mono text-slate-700 dark:text-slate-200">{connections.length}</strong> conexões
                  </span>
                  <span className="hidden sm:inline">Visão estilo CurrPorts (TCP/UDP)</span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5">Protocolo</th>
                        <th className="px-3 py-2.5">IP Local : Porta</th>
                        <th className="px-3 py-2.5">IP Remoto : Porta</th>
                        <th className="px-3 py-2.5">Estado</th>
                        <th className="px-3 py-2.5 text-right">PID</th>
                        <th className="px-4 py-2.5">Processo</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {filteredConnections.map((conn, idx) => {
                        const protoUpper = (conn.protocol || 'TCP').toUpperCase();
                        const stateLabel =
                          protoUpper === 'UDP' && (!conn.state || conn.state.toUpperCase() === 'NONE')
                            ? 'UDP'
                            : conn.state || '—';

                        return (
                          <tr
                            key={`${protoUpper}-${conn.localAddress}-${conn.localPort}-${conn.remoteAddress ?? ''}-${conn.remotePort ?? ''}-${conn.pid}-${idx}`}
                            className="transition hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                          >
                            <td className="whitespace-nowrap px-4 py-2.5">
                              <span
                                className={cn(
                                  'inline-flex rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold',
                                  protoUpper === 'UDP'
                                    ? 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                    : 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                                )}
                              >
                                {protoUpper}
                              </span>
                            </td>

                            <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-slate-900 dark:text-slate-100">
                              {formatEndpoint(conn.localAddress, conn.localPort)}
                            </td>

                            <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-slate-600 dark:text-slate-300">
                              {formatEndpoint(conn.remoteAddress, conn.remotePort)}
                            </td>

                            <td className="whitespace-nowrap px-3 py-2.5">
                              <span
                                className={cn(
                                  'inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold',
                                  getConnectionStateBadgeClass(conn.state, conn.protocol)
                                )}
                              >
                                {stateLabel}
                              </span>
                            </td>

                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                              {conn.pid}
                            </td>

                            <td className="max-w-[300px] px-4 py-2.5">
                              <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                                {conn.processName || 'Desconhecido'}
                              </div>
                              {conn.executablePath && (
                                <div
                                  className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400"
                                  title={conn.executablePath}
                                >
                                  {conn.executablePath}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )
      ) : (
        <>
      {/* 4 KPIs compactos */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="iw-card p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Total de Processos</span>
            <Layers className="h-4 w-4 text-brand-500" />
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
              {snapshot.totalProcessCount}
            </span>
            {nonRespondingCount > 0 && (
              <span className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-950/60 dark:text-red-300">
                {nonRespondingCount} não respondendo
              </span>
            )}
          </div>
        </div>

        <div className="iw-card p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>CPU dos Processos</span>
            <Cpu className="h-4 w-4 text-sky-500" />
          </div>
          <p
            className={cn(
              'mt-1 font-mono text-xl font-bold tabular-nums',
              getCpuTextColor(snapshot.totalCpuPercent)
            )}
          >
            {formatPercent(snapshot.totalCpuPercent)}
          </p>
        </div>

        <div className="iw-card p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Memória Alocada</span>
            <MemoryStick className="h-4 w-4 text-brand-500" />
          </div>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
            {formatBytes(snapshot.totalMemoryBytes)}
          </p>
        </div>

        <div className="iw-card p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Última Coleta</span>
            <Clock className="h-4 w-4 text-emerald-500" />
          </div>
          <p
            className="mt-1 truncate text-sm font-semibold text-slate-900 dark:text-white"
            title={formatDateTime(snapshot.collectedAtUtc)}
          >
            {formatRelativeTime(snapshot.collectedAtUtc)}
          </p>
          <p className="text-[11px] text-slate-400 dark:text-slate-500">Atualização automática a cada 15s</p>
        </div>
      </div>

      {/* Barra de busca, ordenação e botão Atualizar */}
      <div className="iw-card flex flex-wrap items-center justify-between gap-3 p-3.5">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nome, PID, título da janela ou caminho do executável..."
            className="iw-input pl-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" />
            <label htmlFor="process-sort" className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Ordenar:
            </label>
            <select
              id="process-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as ProcessSortKey)}
              className="iw-input h-9 w-auto py-1 pr-8 text-xs"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {isScanning ? (
            <button
              type="button"
              onClick={stopVirusScan}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3.5 text-xs font-semibold text-red-700 transition hover:bg-red-100 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300 dark:hover:bg-red-900/60"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Parar Análise
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void runFullVirusScan()}
              className="iw-btn-primary inline-flex h-9 items-center gap-1.5 px-3.5 text-xs font-semibold"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Analisar Vírus (VirusTotal)
            </button>
          )}

          <button
            type="button"
            disabled={isAnalyzingAi || processes.length === 0}
            onClick={() => {
              void (async () => {
                setIsAnalyzingAi(true);
                setAiError(null);
                try {
                  const procLines = processes
                    .slice(0, 80)
                    .map((p) => `[PROC] PID=${p.pid} Name=${p.name} CPU=${p.cpuPercent ?? 0}% RAM=${Math.round((p.workingSetBytes ?? 0) / 1048576)}MB Path=${p.executablePath || 'N/A'}`);
                  const connLines = connections
                    .filter((c) => c.remoteAddress && c.remoteAddress !== '127.0.0.1' && c.remoteAddress !== '::1' && c.remoteAddress !== '0.0.0.0')
                    .slice(0, 100)
                    .map((c) => `[NET] ${c.protocol} ${c.localAddress}:${c.localPort} -> ${c.remoteAddress}:${c.remotePort} State=${c.state} PID=${c.pid} Proc=${c.processName || 'N/A'}`);
                  const snapshotText = [...procLines, ...connLines].join('\n');
                  const res = await api.post<{ provider: string; analysis: string; analyzedAtUtc: string }>(
                    '/api/v1/ai-knowledge/analyze-processes',
                    { deviceId, snapshotText }
                  );
                  setAiAnalysis(res);
                } catch (err) {
                  setAiError(err instanceof Error ? err.message : 'Não foi possível analisar processos e conexões com IA.');
                } finally {
                  setIsAnalyzingAi(false);
                }
              })();
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 dark:hover:bg-indigo-900/60"
          >
            {isAnalyzingAi ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            {isAnalyzingAi ? 'Analisando com IA...' : 'Analisar com IA'}
          </button>

          <button
            type="button"
            onClick={() => void processesQuery.refetch()}
            disabled={processesQuery.isFetching}
            className="iw-btn-secondary inline-flex h-9 items-center gap-1.5 px-3 text-xs"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', processesQuery.isFetching && 'animate-spin')} />
            Atualizar
          </button>
        </div>
      </div>

      {aiError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {aiError}
        </div>
      )}

      {aiAnalysis && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 dark:border-indigo-800/70 dark:bg-indigo-950/30">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-indigo-900 dark:text-indigo-200">
              <Sparkles className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              Análise de Segurança (Processos &amp; Conexões) — {aiAnalysis.provider}
            </div>
            <button
              type="button"
              onClick={() => setAiAnalysis(null)}
              className="rounded p-1 text-indigo-500 hover:bg-indigo-100 dark:hover:bg-indigo-900/50"
              title="Fechar relatório"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <pre className="max-h-[380px] overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-white/80 p-3 font-sans text-xs leading-relaxed text-slate-800 dark:bg-slate-900/80 dark:text-slate-200">
            {aiAnalysis.analysis}
          </pre>
          <p className="mt-2 text-[11px] text-indigo-700/80 dark:text-indigo-300/80">
            Este relatório foi salvo automaticamente na base de conhecimento (RAG) para aprendizado contínuo.
          </p>
        </div>
      )}

      {/* Loading em andamento durante a análise completa no VirusTotal */}
      {isScanning && (() => {
        const totalWithHash = scanResult
          ? Math.max(0, scanResult.totalProcessesAnalyzed - scanResult.skippedNoHashCount)
          : processes.length;
        const analyzedSoFar = scanResult
          ? Math.max(0, totalWithHash - queuedProcessesCount)
          : 0;
        const progressPct =
          totalWithHash > 0 ? Math.min(100, Math.round((analyzedSoFar / totalWithHash) * 100)) : 0;

        return (
          <div className="iw-card border-brand-200 bg-brand-50/70 p-4 dark:border-brand-800/70 dark:bg-brand-950/30">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-100 text-brand-600 dark:bg-brand-900/60 dark:text-brand-400">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Varredura completa em andamento ({analyzedSoFar}/{totalWithHash} processos · {progressPct}%)
                  </h3>
                  <span className="text-[11px] font-semibold text-brand-700 dark:text-brand-300">
                    {cooldownSeconds > 0 ? `Aguardando cota: ${cooldownSeconds}s` : 'Verificando hashes SHA-256'}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                  {scanStatusText ||
                    'Consultando todos os processos em execução na base do VirusTotal. Os resultados aparecem abaixo em tempo real.'}
                </p>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-brand-200/70 dark:bg-brand-900/60">
                  <div
                    className="h-full rounded-full bg-brand-600 transition-all duration-500 dark:bg-brand-400"
                    style={{ width: `${Math.max(progressPct, 6)}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Erro na chamada de análise VirusTotal */}
      {scanError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-200">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>Erro ao consultar VirusTotal</span>
          </div>
          <p className="mt-1">{scanError}</p>
        </div>
      )}

      {/* Alerta quando API Key do VirusTotal ainda não está configurada */}
      {scanResult && !scanResult.apiConfigured && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800/80 dark:bg-amber-950/40">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <h3 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                  API Key do VirusTotal não configurada
                </h3>
                <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-300/90">
                  {scanResult.notice ||
                    'Configure uma API Key gratuita do VirusTotal nas configurações da plataforma para analisar os hashes SHA-256 dos processos em execução.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate('/settings')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400 bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-amber-700 dark:border-amber-700 dark:bg-amber-600 dark:hover:bg-amber-500"
            >
              Configurar API Key do VirusTotal →
            </button>
          </div>
        </div>
      )}

      {/* Painel de Resumo da Análise Antivírus (VirusTotal) */}
      {scanResult && scanResult.apiConfigured && (
        <div className="iw-card space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-brand-600 dark:text-brand-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Resumo da Análise Antivírus (VirusTotal)
              </h3>
              {!isScanning && queuedProcessesCount === 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                  <ShieldCheck className="h-3 w-3" />
                  100% Verificado
                </span>
              )}
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                · {formatDateTime(scanResult.scannedAtUtc)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-2.5 py-1 font-semibold text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300">
                Infectados: <span className="font-mono tabular-nums">{scanResult.maliciousCount}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-2.5 py-1 font-semibold text-orange-700 dark:border-orange-800 dark:bg-orange-950/60 dark:text-orange-300">
                Suspeitos: <span className="font-mono tabular-nums">{scanResult.suspiciousCount}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                Limpos: <span className="font-mono tabular-nums">{scanResult.cleanCount}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-1 font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                Desconhecidos: <span className="font-mono tabular-nums">{scanResult.unknownCount}</span>
              </span>
            </div>
          </div>

          {scanResult.notice && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-500 dark:text-slate-400">{scanResult.notice}</p>
              {queuedProcessesCount > 0 && !isScanning && (
                <button
                  type="button"
                  onClick={() => void runFullVirusScan()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-800 transition hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-200 dark:hover:bg-sky-900/60"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Continuar Análise ({queuedProcessesCount} na fila)
                </button>
              )}
            </div>
          )}

          {flaggedProcesses.length > 0 && (
            <div className="rounded-lg border border-red-300 bg-red-50/90 p-3.5 dark:border-red-800/80 dark:bg-red-950/40">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-red-800 dark:text-red-300">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>
                  Atenção: {flaggedProcesses.length} processo(s) sinalizado(s) como infectado ou suspeito
                </span>
              </div>

              <div className="mt-2.5 divide-y divide-red-200/80 dark:divide-red-900/60">
                {flaggedProcesses.map((item) => {
                  const totalEngines =
                    item.totalEngines > 0
                      ? item.totalEngines
                      : item.maliciousCount + item.suspiciousCount + item.harmlessCount + item.undetectedCount;
                  const detectedCount =
                    item.verdict === 'Malicious' ? item.maliciousCount : item.suspiciousCount;

                  return (
                    <div
                      key={`${item.pid}-${item.name ?? item.processName ?? 'proc'}`}
                      className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-red-950 dark:text-red-100">
                            {item.name ?? item.processName}
                          </span>
                          <span className="rounded bg-red-100 px-1.5 py-0.5 font-mono text-[11px] text-red-800 dark:bg-red-900/60 dark:text-red-200">
                            PID {item.pid}
                          </span>
                          {item.threatLabel && (
                            <span className="rounded bg-red-200/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-red-900 dark:bg-red-900 dark:text-red-100">
                              {item.threatLabel}
                            </span>
                          )}
                        </div>
                        {item.executablePath && (
                          <p className="mt-0.5 truncate text-[11px] text-red-800/80 dark:text-red-300/80">
                            {item.executablePath}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-3">
                        <span className="font-mono font-bold text-red-700 dark:text-red-300">
                          {detectedCount}/{totalEngines} motores
                        </span>
                        {(item as typeof item & { reportUrl?: string | null }).reportUrl && (
                          <a
                            href={(item as typeof item & { reportUrl?: string | null }).reportUrl!}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-2.5 py-1 font-semibold text-red-700 transition hover:bg-red-100 dark:border-red-800 dark:bg-red-950 dark:text-red-200 dark:hover:bg-red-900"
                          >
                            Ver no VirusTotal
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tabela estilo Gerenciador de Tarefas Corporativo */}
      {filteredProcesses.length === 0 ? (
        <EmptyState
          title="Nenhum processo encontrado para o filtro"
          description="Ajuste o termo de busca para visualizar outros processos em execução."
          icon={<Activity className="h-6 w-6" />}
        />
      ) : (
        <div className="iw-card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <span>
              Exibindo <strong className="font-mono text-slate-700 dark:text-slate-200">{filteredProcesses.length}</strong> de{' '}
              <strong className="font-mono text-slate-700 dark:text-slate-200">{processes.length}</strong> processos
            </span>
            <span className="hidden sm:inline">Clique em qualquer processo para expandir detalhes (Process Explorer)</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">Processo</th>
                  <th className="px-3 py-2.5 text-right">PID</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 w-36">CPU (%)</th>
                  <th className="px-3 py-2.5 w-44">Memória RAM</th>
                  <th className="px-3 py-2.5 text-right">Threads</th>
                  <th className="px-3 py-2.5 text-right">Handles</th>
                  <th className="px-4 py-2.5">Prioridade</th>
                  {showVirusTotalColumn && <th className="px-4 py-2.5">VirusTotal</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredProcesses.map((proc) => {
                  const cpuClamped = Math.min(100, Math.max(0, proc.cpuPercent));
                  const memRatio = Math.min(1, Math.max(0, proc.workingSetBytes / maxMemoryBytes));
                  const priorityLabel = proc.priorityClass
                    ? PRIORITY_LABEL[proc.priorityClass] ?? proc.priorityClass
                    : '—';
                  const isExpanded = Boolean(expandedPids[proc.pid]);
                  const procConnections = connectionsByPid.get(proc.pid) ?? [];
                  const subtitle = [proc.companyName, proc.fileDescription].filter(Boolean).join(' · ');

                  return (
                    <Fragment key={`${proc.pid}-${proc.name}`}>
                      <tr
                        onClick={() => toggleExpandPid(proc.pid)}
                        className={cn(
                          'cursor-pointer transition hover:bg-slate-50/80 dark:hover:bg-slate-800/40',
                          isExpanded && 'bg-slate-50/90 dark:bg-slate-800/50'
                        )}
                      >
                        <td className="max-w-[320px] px-4 py-2.5">
                          <div className="flex items-start gap-2">
                            <button
                              type="button"
                              aria-label={isExpanded ? 'Recolher detalhes do processo' : 'Expandir detalhes do processo'}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleExpandPid(proc.pid);
                              }}
                              className="mt-0.5 rounded p-0.5 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                            >
                              {isExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" />
                              )}
                            </button>

                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className="truncate font-medium text-slate-900 dark:text-slate-100"
                                  title={proc.executablePath || proc.name}
                                >
                                  {proc.name}
                                </span>

                                {proc.isSigned === true && (
                                  <span
                                    className="inline-flex max-w-[180px] items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:border-emerald-800/80 dark:bg-emerald-950/50 dark:text-emerald-300"
                                    title={proc.signerName ? `Assinado digitalmente por ${proc.signerName}` : 'Assinado digitalmente'}
                                  >
                                    <FileCheck2 className="h-2.5 w-2.5 shrink-0" />
                                    <span className="truncate">
                                      {proc.signerName ? `Assinado: ${proc.signerName}` : 'Assinado'}
                                    </span>
                                  </span>
                                )}

                                {proc.isSigned === false && (
                                  <span
                                    className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:border-amber-800/80 dark:bg-amber-950/50 dark:text-amber-300"
                                    title="Executável sem assinatura digital verificada"
                                  >
                                    <FileWarning className="h-2.5 w-2.5 shrink-0" />
                                    <span>Não assinado</span>
                                  </span>
                                )}

                                {procConnections.length > 0 && (
                                  <span
                                    className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-700 dark:border-sky-800/80 dark:bg-sky-950/50 dark:text-sky-300"
                                    title={`${procConnections.length} conexão(ões) de rede ativa(s)`}
                                  >
                                    <Network className="h-2.5 w-2.5 shrink-0" />
                                    {procConnections.length}
                                  </span>
                                )}
                              </div>

                              {subtitle && (
                                <div
                                  className="truncate text-[11px] text-slate-500 dark:text-slate-400"
                                  title={subtitle}
                                >
                                  {subtitle}
                                </div>
                              )}

                              {proc.windowTitle && (
                                <div
                                  className="truncate text-[11px] text-slate-400 dark:text-slate-500"
                                  title={proc.windowTitle}
                                >
                                  {proc.windowTitle}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>

                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                        {proc.pid}
                      </td>

                      <td className="whitespace-nowrap px-3 py-2.5">
                        {proc.responding ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            Em execução
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300">
                            <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                            Não respondendo
                          </span>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-3 py-2.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className={cn('font-mono font-semibold tabular-nums', getCpuTextColor(proc.cpuPercent))}>
                            {formatPercent(proc.cpuPercent)}
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                          <div
                            className={cn('h-full rounded-full transition-all', getCpuBarColor(proc.cpuPercent))}
                            style={{ width: `${Math.max(cpuClamped > 0 ? 3 : 0, cpuClamped)}%` }}
                          />
                        </div>
                      </td>

                      <td className="whitespace-nowrap px-3 py-2.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {formatBytes(proc.workingSetBytes)}
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                          <div
                            className={cn('h-full rounded-full transition-all', getMemoryBarColor(memRatio))}
                            style={{ width: `${Math.max(memRatio > 0 ? 3 : 0, Math.round(memRatio * 100))}%` }}
                          />
                        </div>
                      </td>

                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                        {proc.threadCount}
                      </td>

                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                        {proc.handleCount}
                      </td>

                      <td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">
                        {priorityLabel}
                      </td>

                      {showVirusTotalColumn && (
                        <td
                          className="whitespace-nowrap px-4 py-2.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {renderVirusTotalBadge(scanByPid.get(proc.pid))}
                        </td>
                      )}
                    </tr>

                    {isExpanded && (
                      <tr className="bg-slate-50/70 dark:bg-slate-900/60">
                        <td colSpan={processTableColSpan} className="px-6 py-4">
                          <div className="space-y-3 text-xs">
                            {/* Metadados Process Explorer + I/O Disco */}
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                              <div>
                                <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                                  PID Pai
                                </span>
                                <span className="mt-0.5 block font-mono font-medium text-slate-800 dark:text-slate-200">
                                  {proc.parentPid != null ? proc.parentPid : '—'}
                                </span>
                              </div>

                              <div>
                                <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                                  Versão
                                </span>
                                <span className="mt-0.5 block font-mono font-medium text-slate-800 dark:text-slate-200">
                                  {proc.fileVersion || '—'}
                                </span>
                              </div>

                              <div>
                                <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                                  Fabricante
                                </span>
                                <span className="mt-0.5 block truncate font-medium text-slate-800 dark:text-slate-200" title={proc.companyName ?? undefined}>
                                  {proc.companyName || '—'}
                                </span>
                              </div>

                              <div>
                                <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                                  Descrição
                                </span>
                                <span className="mt-0.5 block truncate font-medium text-slate-800 dark:text-slate-200" title={proc.fileDescription ?? undefined}>
                                  {proc.fileDescription || '—'}
                                </span>
                              </div>

                              <div>
                                <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                                  Usuário
                                </span>
                                <span className="mt-0.5 block truncate font-mono font-medium text-slate-800 dark:text-slate-200" title={proc.userName ?? undefined}>
                                  {proc.userName || '—'}
                                </span>
                              </div>

                              <div>
                                <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                                  <HardDrive className="h-3 w-3" />
                                  I/O Disco (Lido / Gravado)
                                </span>
                                <span className="mt-0.5 block font-mono font-medium text-slate-800 dark:text-slate-200">
                                  {proc.ioReadBytes != null ? formatBytes(proc.ioReadBytes) : '—'} /{' '}
                                  {proc.ioWriteBytes != null ? formatBytes(proc.ioWriteBytes) : '—'}
                                </span>
                              </div>
                            </div>

                            {/* Linha de Comando */}
                            <div>
                              <span className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                                <Terminal className="h-3 w-3" />
                                Linha de Comando
                              </span>
                              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-950/80 dark:text-slate-300">
                                {proc.commandLine || proc.executablePath || '—'}
                              </div>
                            </div>

                            {/* Hash SHA-256 */}
                            <div>
                              <span className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                                <Hash className="h-3 w-3" />
                                Hash SHA-256
                              </span>
                              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950/80 dark:text-slate-400">
                                {proc.executableSha256 || '—'}
                              </div>
                            </div>

                            {/* Conexões de Rede deste PID */}
                            <div>
                              <span className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                                <Network className="h-3 w-3" />
                                Conexões de Rede deste PID ({procConnections.length})
                              </span>
                              {procConnections.length === 0 ? (
                                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                  Nenhuma conexão TCP/UDP ativa registrada para este PID neste ciclo.
                                </p>
                              ) : (
                                <div className="flex flex-wrap gap-2">
                                  {procConnections.map((conn, idx) => {
                                    const protoUpper = (conn.protocol || 'TCP').toUpperCase();
                                    const stateLabel =
                                      protoUpper === 'UDP' && (!conn.state || conn.state.toUpperCase() === 'NONE')
                                        ? 'UDP'
                                        : conn.state || '—';

                                    return (
                                      <div
                                        key={`${protoUpper}-${conn.localAddress}-${conn.localPort}-${conn.remoteAddress ?? ''}-${conn.remotePort ?? ''}-${idx}`}
                                        className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-800 dark:bg-slate-950/80"
                                      >
                                        <span className="font-bold text-indigo-600 dark:text-indigo-400">
                                          {protoUpper}
                                        </span>
                                        <span className="text-slate-800 dark:text-slate-200">
                                          {formatEndpoint(conn.localAddress, conn.localPort)}
                                        </span>
                                        <span className="text-slate-400">→</span>
                                        <span className="text-slate-600 dark:text-slate-300">
                                          {formatEndpoint(conn.remoteAddress, conn.remotePort)}
                                        </span>
                                        <span
                                          className={cn(
                                            'rounded-full border px-1.5 py-0.2 text-[10px] font-semibold',
                                            getConnectionStateBadgeClass(conn.state, conn.protocol)
                                          )}
                                        >
                                          {stateLabel}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}
