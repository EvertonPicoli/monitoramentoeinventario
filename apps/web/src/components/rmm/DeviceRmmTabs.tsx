import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  FileCode2,
  Loader2,
  LogOut,
  Package,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  Terminal,
  Trash2,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '@/lib/api';
import { cn, formatDateTime } from '@/lib/format';
import { EmptyState } from '@/components/ui/EmptyState';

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
  | 'WindowsUpdateInstall';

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

interface FeedbackBanner {
  type: 'success' | 'error' | 'info';
  message: string;
}

type WindowsUpdateHealthStatus = 'Ok' | 'Problematic' | 'Fixed';

interface WindowsUpdateHealthItem {
  title: string;
  status: WindowsUpdateHealthStatus;
  summary: string;
}

interface WindowsUpdateHealthResponse {
  provider: string;
  items: WindowsUpdateHealthItem[];
}

interface PowerConfirmState {
  type: 'PowerRestart' | 'PowerShutdown' | 'PowerLogoff';
  label: string;
  description: string;
}

export interface DeviceRmmTabProps {
  deviceId: string;
  companyId?: string | null;
}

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

function StatusPill({ status }: { status: RemoteCommandStatus }) {
  const meta = STATUS_BADGE[status] ?? STATUS_BADGE.Pending;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium',
        meta.className
      )}
    >
      {status === 'Running' && <Loader2 className="h-3 w-3 animate-spin" />}
      {status === 'Pending' && <Clock className="h-3 w-3" />}
      {status === 'Succeeded' && <CheckCircle2 className="h-3 w-3" />}
      {(status === 'Failed' || status === 'TimedOut') && <XCircle className="h-3 w-3" />}
      {meta.label}
    </span>
  );
}

function FeedbackAlert({
  feedback,
  onClose,
}: {
  feedback: FeedbackBanner | null;
  onClose: () => void;
}) {
  if (!feedback) return null;
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm',
        feedback.type === 'success' &&
          'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300',
        feedback.type === 'error' &&
          'border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300',
        feedback.type === 'info' &&
          'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300'
      )}
    >
      <span>{feedback.message}</span>
      <button
        type="button"
        onClick={onClose}
        className="rounded p-0.5 opacity-70 hover:opacity-100"
        aria-label="Fechar aviso"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

function useDeviceCommands(deviceId: string) {
  return useQuery({
    queryKey: ['rmm', 'commands', deviceId],
    queryFn: async () =>
      toArray<RemoteCommandItem>(await api.get('/api/v1/rmm/commands', { deviceId })),
    enabled: Boolean(deviceId),
    refetchInterval: (query) => {
      const list = query.state.data ?? [];
      const hasActive = list.some((c) => c.status === 'Pending' || c.status === 'Running');
      return hasActive ? 3_000 : false;
    },
  });
}

function CommandHistoryList({
  commands,
  isLoading,
  onRefresh,
  isFetching,
}: {
  commands: RemoteCommandItem[];
  isLoading: boolean;
  onRefresh: () => void;
  isFetching: boolean;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <div>
          <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
            Histórico de Comandos
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Atualização automática a cada 3s enquanto houver comando pendente ou em execução.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={isFetching}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')} />
          Atualizar
        </button>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando histórico...
        </div>
      ) : commands.length === 0 ? (
        <div className="p-6">
          <EmptyState
            icon={<Terminal className="h-6 w-6" />}
            title="Nenhum comando enviado"
            description="Envie um comando acima para acompanhar a execução neste equipamento."
          />
        </div>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {commands.map((cmd) => (
            <div key={cmd.id || cmd.commandId} className="space-y-2 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    {cmd.commandType}
                  </span>
                  <StatusPill status={cmd.status} />
                  {typeof cmd.exitCode === 'number' && (
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      Exit: {cmd.exitCode}
                    </span>
                  )}
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {formatDateTime(cmd.createdAtUtc)}
                </span>
              </div>

              {cmd.payload && (
                <pre className="overflow-x-auto rounded-lg bg-slate-100 px-3 py-2 font-mono text-xs text-slate-800 dark:bg-slate-950 dark:text-slate-200">
                  {cmd.payload}
                </pre>
              )}

              {cmd.stdOut && (
                <pre className="max-h-56 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-xs text-emerald-400">
                  {cmd.stdOut}
                </pre>
              )}

              {cmd.stdErr && (
                <pre className="max-h-40 overflow-auto rounded-lg bg-red-950/90 p-3 font-mono text-xs text-red-200">
                  {cmd.stdErr}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 1. Terminal & Energia
 * ============================================================================ */
export function DeviceTerminalPowerTab({ deviceId }: DeviceRmmTabProps) {
  const queryClient = useQueryClient();
  const [shellType, setShellType] = useState<'PowerShell' | 'Cmd'>('PowerShell');
  const [commandInput, setCommandInput] = useState('');
  const [wolMac, setWolMac] = useState('');
  const [powerConfirm, setPowerConfirm] = useState<PowerConfirmState | null>(null);
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  const notify = (type: FeedbackBanner['type'], message: string) => {
    setFeedback({ type, message });
    setTimeout(() => setFeedback((curr) => (curr?.message === message ? null : curr)), 6000);
  };

  const commandsQuery = useDeviceCommands(deviceId);

  const dispatchMutation = useMutation({
    mutationFn: async (input: {
      commandType: RemoteCommandType;
      payload: string;
      timeoutSeconds?: number;
      successMessage?: string;
    }) =>
      api.post<RemoteCommandItem>('/api/v1/rmm/commands', {
        deviceId,
        commandType: input.commandType,
        payload: input.payload,
        timeoutSeconds: input.timeoutSeconds ?? 120,
      }),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['rmm', 'commands', deviceId] });
      notify('success', variables.successMessage || 'Comando enviado para a fila do agente.');
    },
    onError: (err: Error) => {
      notify('error', err.message || 'Falha ao enviar comando.');
    },
  });

  const handleRunCommand = (e: React.FormEvent) => {
    e.preventDefault();
    const payload = commandInput.trim();
    if (!payload) return;
    dispatchMutation.mutate({
      commandType: shellType,
      payload,
      successMessage: `Comando ${shellType} enviado para execução.`,
    });
    setCommandInput('');
  };

  const handleSendWol = (e: React.FormEvent) => {
    e.preventDefault();
    const mac = wolMac.trim();
    if (!mac) return;
    dispatchMutation.mutate({
      commandType: 'WakeOnLan',
      payload: mac,
      successMessage: `Pacote Wake-on-LAN enviado para ${mac}.`,
    });
  };

  const powerActions: PowerConfirmState[] = [
    {
      type: 'PowerRestart',
      label: 'Reiniciar',
      description: 'O equipamento será reiniciado imediatamente pelo agente remoto.',
    },
    {
      type: 'PowerShutdown',
      label: 'Desligar',
      description: 'O equipamento será desligado. Ele precisará de Wake-on-LAN ou ação física para religar.',
    },
    {
      type: 'PowerLogoff',
      label: 'Logoff',
      description: 'A sessão do usuário atual será encerrada imediatamente.',
    },
  ];

  return (
    <div className="space-y-4">
      <FeedbackAlert feedback={feedback} onClose={() => setFeedback(null)} />

      {/* Console PowerShell / CMD */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-brand-600 dark:text-brand-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Console Remoto
            </h3>
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            {(['PowerShell', 'Cmd'] as const).map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setShellType(type)}
                className={cn(
                  'rounded-md px-3 py-1 text-xs font-medium transition',
                  shellType === type
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                )}
              >
                {type}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleRunCommand} className="space-y-2">
          <textarea
            value={commandInput}
            onChange={(e) => setCommandInput(e.target.value)}
            rows={3}
            placeholder={
              shellType === 'PowerShell'
                ? 'Ex.: Get-Process | Sort-Object CPU -Descending | Select-Object -First 10'
                : 'Ex.: ipconfig /all'
            }
            className="w-full rounded-lg border border-slate-200 bg-slate-950 p-3 font-mono text-xs text-emerald-400 placeholder:text-slate-500 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={dispatchMutation.isPending || !commandInput.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50"
            >
              {dispatchMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              Executar Comando
            </button>
          </div>
        </form>
      </div>

      {/* Energia & Wake-on-LAN */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex items-center gap-2">
            <Power className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Ações de Energia
            </h3>
          </div>
          <div className="flex flex-wrap gap-2">
            {powerActions.map((action) => (
              <button
                key={action.type}
                type="button"
                onClick={() => setPowerConfirm(action)}
                disabled={dispatchMutation.isPending}
                className={cn(
                  'inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition disabled:opacity-50',
                  action.type === 'PowerShutdown'
                    ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-950/70'
                    : action.type === 'PowerRestart'
                      ? 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-950/70'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                )}
              >
                {action.type === 'PowerRestart' && <RotateCw className="h-3.5 w-3.5" />}
                {action.type === 'PowerShutdown' && <Power className="h-3.5 w-3.5" />}
                {action.type === 'PowerLogoff' && <LogOut className="h-3.5 w-3.5" />}
                {action.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex items-center gap-2">
            <Wifi className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Wake-on-LAN (MAC)
            </h3>
          </div>
          <form onSubmit={handleSendWol} className="flex flex-wrap gap-2">
            <input
              type="text"
              value={wolMac}
              onChange={(e) => setWolMac(e.target.value)}
              placeholder="Ex.: AA:BB:CC:DD:EE:FF"
              className="min-w-[180px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={dispatchMutation.isPending || !wolMac.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-sky-700 disabled:opacity-50"
            >
              <Wifi className="h-3.5 w-3.5" />
              Enviar Magic Packet
            </button>
          </form>
        </div>
      </div>

      {/* Histórico */}
      <CommandHistoryList
        commands={commandsQuery.data ?? []}
        isLoading={commandsQuery.isLoading}
        isFetching={commandsQuery.isFetching}
        onRefresh={() => commandsQuery.refetch()}
      />

      {/* Confirmação de energia */}
      {powerConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-start gap-3">
              <div className="rounded-lg bg-amber-100 p-2 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Confirmar: {powerConfirm.label}
                </h4>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  {powerConfirm.description}
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPowerConfirm(null)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = powerConfirm;
                  setPowerConfirm(null);
                  dispatchMutation.mutate({
                    commandType: action.type,
                    payload: '',
                    successMessage: `Comando "${action.label}" enviado para o equipamento.`,
                  });
                }}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
              >
                Confirmar {powerConfirm.label}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 2. Patches & Softwares
 * ============================================================================ */
export function DevicePatchesSoftwareTab({ deviceId }: DeviceRmmTabProps) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  const notify = (type: FeedbackBanner['type'], message: string) => {
    setFeedback({ type, message });
    setTimeout(() => setFeedback((curr) => (curr?.message === message ? null : curr)), 6000);
  };

  const catalogQuery = useQuery({
    queryKey: ['rmm', 'software-catalog'],
    queryFn: async () => toArray<SoftwareCatalogItem>(await api.get('/api/v1/rmm/software-catalog')),
    staleTime: 60_000,
  });

  const dispatchMutation = useMutation({
    mutationFn: async (input: {
      commandType: RemoteCommandType;
      payload: string;
      successMessage: string;
    }) =>
      api.post<RemoteCommandItem>('/api/v1/rmm/commands', {
        deviceId,
        commandType: input.commandType,
        payload: input.payload,
        timeoutSeconds: 300,
      }),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['rmm', 'commands', deviceId] });
      notify('success', variables.successMessage);
    },
    onError: (err: Error) => {
      notify('error', err.message || 'Falha ao enviar comando.');
    },
  });

  const commandsQuery = useDeviceCommands(deviceId);

  const latestWuScan = useMemo(() => {
    const list = commandsQuery.data ?? [];
    return list.find((c) => c.commandType === 'WindowsUpdateScan') ?? null;
  }, [commandsQuery.data]);

  const isScanningWu =
    latestWuScan?.status === 'Pending' || latestWuScan?.status === 'Running';

  const parsedWindowsUpdates = useMemo(() => {
    if (!latestWuScan || latestWuScan.status !== 'Succeeded' || !latestWuScan.stdOut) {
      return [];
    }
    const raw = latestWuScan.stdOut.trim();
    if (!raw) return [];
    // Tenta parse JSON primeiro (se o agente retornar array de objetos)
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed
          .map((item, idx) => {
            if (typeof item === 'string') return { id: String(idx), title: item };
            if (item && typeof item === 'object') {
              const obj = item as Record<string, unknown>;
              const title = String(obj.title ?? obj.Title ?? obj.name ?? obj.Name ?? `Update ${idx + 1}`);
              const id = String(obj.id ?? obj.Id ?? obj.kb ?? title);
              return { id, title };
            }
            return null;
          })
          .filter((x): x is { id: string; title: string } => Boolean(x));
      }
    } catch {
      // Fallback: uma linha por atualização
    }
    return raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !/^(nenhuma|no updates|0 updates|count\s*:\s*0)/i.test(line))
      .map((line, idx) => ({ id: `${idx}-${line.slice(0, 24)}`, title: line }));
  }, [latestWuScan]);

  const wuHealthQuery = useQuery({
    queryKey: ['rmm', 'wu-health', deviceId, parsedWindowsUpdates.map((u) => u.title).join('|')],
    queryFn: async () =>
      api.post<WindowsUpdateHealthResponse>('/api/v1/rmm/windows-update/health-check', {
        updates: parsedWindowsUpdates.map((u) => u.title),
      }),
    enabled: parsedWindowsUpdates.length > 0,
    staleTime: 10 * 60_000,
    retry: 1,
  });

  const wuHealthByTitle = useMemo(() => {
    const map = new Map<string, WindowsUpdateHealthItem>();
    const items = wuHealthQuery.data?.items ?? [];
    for (const item of items) {
      map.set(item.title, item);
    }
    return map;
  }, [wuHealthQuery.data]);

  const wuHealthProviderLabel = useMemo(() => {
    const p = wuHealthQuery.data?.provider;
    if (!p) return null;
    if (/gemini/i.test(p)) return 'Gemini';
    if (/local/i.test(p)) return 'Motor Local';
    return p;
  }, [wuHealthQuery.data?.provider]);

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = catalogQuery.data ?? [];
    if (!q) return list;
    return list.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.packageId.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
    );
  }, [catalogQuery.data, search]);

  return (
    <div className="space-y-4">
      <FeedbackAlert feedback={feedback} onClose={() => setFeedback(null)} />

      {/* Ações rápidas de Windows Update / Winget */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center gap-2">
          <Package className="h-4 w-4 text-brand-600 dark:text-brand-400" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Atualizações do Sistema &amp; Winget
          </h3>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={dispatchMutation.isPending || isScanningWu}
            onClick={() =>
              dispatchMutation.mutate({
                commandType: 'WindowsUpdateScan',
                payload: '',
                successMessage: 'Buscando atualizações do Windows Update nesta máquina...',
              })
            }
            className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {isScanningWu ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            {isScanningWu ? 'Verificando Windows Update...' : 'Windows Update'}
          </button>
          <button
            type="button"
            disabled={dispatchMutation.isPending}
            onClick={() =>
              dispatchMutation.mutate({
                commandType: 'WingetListUpgrades',
                payload: '',
                successMessage: 'Listagem de winget upgrade enviada.',
              })
            }
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <Terminal className="h-3.5 w-3.5" />
            Listar winget upgrade
          </button>
        </div>

        {/* Lista de atualizações do Windows disponíveis */}
        {latestWuScan && (
          <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Atualizações do Windows disponíveis ({parsedWindowsUpdates.length})
                </p>
                {wuHealthProviderLabel && (
                  <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    Verificação: {wuHealthProviderLabel}
                  </span>
                )}
              </div>
              <StatusPill status={latestWuScan.status} />
            </div>

            {isScanningWu ? (
              <div className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-3 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                <Loader2 className="h-4 w-4 animate-spin text-brand-500" />
                Consultando Windows Update nesta máquina... aguarde alguns segundos.
              </div>
            ) : latestWuScan.status === 'Failed' || latestWuScan.status === 'TimedOut' ? (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
                {latestWuScan.stdErr || 'Não foi possível verificar atualizações do Windows neste equipamento.'}
              </p>
            ) : parsedWindowsUpdates.length === 0 ? (
              <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                Nenhuma atualização pendente — este computador está em dia!
              </p>
            ) : (
              <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {parsedWindowsUpdates.map((upd) => {
                  const health = wuHealthByTitle.get(upd.title);
                  const isAnalyzing = wuHealthQuery.isLoading || wuHealthQuery.isFetching;
                  return (
                    <div
                      key={upd.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {upd.title}
                          </span>
                          {isAnalyzing && !health ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                              Analisando...
                            </span>
                          ) : health?.status === 'Ok' ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                              OK
                            </span>
                          ) : health?.status === 'Problematic' ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-red-500/30 bg-red-500/15 px-2 py-0.5 text-[10px] font-semibold text-red-700 dark:text-red-300">
                              Com Problemas
                            </span>
                          ) : health?.status === 'Fixed' ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-blue-500/30 bg-blue-500/15 px-2 py-0.5 text-[10px] font-semibold text-blue-700 dark:text-blue-300">
                              Corrigida
                            </span>
                          ) : null}
                        </div>
                        {health?.summary && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {health.summary}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={dispatchMutation.isPending}
                        onClick={() =>
                          dispatchMutation.mutate({
                            commandType: 'WindowsUpdateInstall',
                            payload: upd.title,
                            successMessage: `Instalação enviada: ${upd.title}`,
                          })
                        }
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-brand-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                      >
                        <Download className="h-3 w-3" />
                        Instalar
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Catálogo de Softwares */}
      <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
            Catálogo de Softwares
          </h4>
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar software ou pacote..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-brand-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>
        </div>

        {catalogQuery.isLoading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Carregando catálogo...
          </div>
        ) : filteredCatalog.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Package className="h-6 w-6" />}
              title="Nenhum software encontrado"
              description="Não há itens no catálogo correspondentes ao filtro atual."
            />
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredCatalog.map((pkg) => (
              <div
                key={pkg.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {pkg.name}
                    </p>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                      {pkg.category}
                    </span>
                  </div>
                  <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {pkg.packageId} · {pkg.source}
                  </p>
                  {pkg.description && (
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {pkg.description}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={dispatchMutation.isPending}
                    onClick={() =>
                      dispatchMutation.mutate({
                        commandType: 'WingetInstall',
                        payload: pkg.packageId,
                        successMessage: `Instalação de "${pkg.name}" enviada para a fila.`,
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Instalar
                  </button>
                  <button
                    type="button"
                    disabled={dispatchMutation.isPending}
                    onClick={() =>
                      dispatchMutation.mutate({
                        commandType: 'WingetUninstall',
                        payload: pkg.packageId,
                        successMessage: `Desinstalação de "${pkg.name}" enviada para a fila.`,
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/40"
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
  );
}

/* ============================================================================
 * 3. Scripts & Automações
 * ============================================================================ */
export function DeviceScriptsTab({ deviceId, companyId }: DeviceRmmTabProps) {
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Manutenção');
  const [scriptType, setScriptType] = useState<'PowerShell' | 'Cmd'>('PowerShell');
  const [content, setContent] = useState('');
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  const notify = (type: FeedbackBanner['type'], message: string) => {
    setFeedback({ type, message });
    setTimeout(() => setFeedback((curr) => (curr?.message === message ? null : curr)), 6000);
  };

  const scriptsQuery = useQuery({
    queryKey: ['rmm', 'scripts'],
    queryFn: async () => toArray<ScriptTemplateItem>(await api.get('/api/v1/rmm/scripts')),
    staleTime: 30_000,
  });

  const createScriptMutation = useMutation({
    mutationFn: async () =>
      api.post<ScriptTemplateItem>('/api/v1/rmm/scripts', {
        name: name.trim(),
        description: description.trim(),
        category: category.trim() || 'Geral',
        scriptType,
        content,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rmm', 'scripts'] });
      setModalOpen(false);
      setName('');
      setDescription('');
      setContent('');
      notify('success', 'Script salvo na biblioteca com sucesso.');
    },
    onError: (err: Error) => {
      notify('error', err.message || 'Falha ao salvar script.');
    },
  });

  const runOnDeviceMutation = useMutation({
    mutationFn: async (script: ScriptTemplateItem) =>
      api.post('/api/v1/rmm/commands', {
        deviceId,
        commandType: script.scriptType === 'Cmd' ? 'Cmd' : 'PowerShell',
        payload: script.content,
        timeoutSeconds: 180,
      }),
    onSuccess: (_data, script) => {
      queryClient.invalidateQueries({ queryKey: ['rmm', 'commands', deviceId] });
      notify('success', `Script "${script.name}" enviado para este equipamento.`);
    },
    onError: (err: Error) => {
      notify('error', err.message || 'Falha ao executar script neste equipamento.');
    },
  });

  const runOnCompanyMutation = useMutation({
    mutationFn: async (script: ScriptTemplateItem) => {
      if (!companyId) throw new Error('Este equipamento não possui empresa vinculada.');
      return api.post('/api/v1/rmm/commands', {
        companyId,
        commandType: script.scriptType === 'Cmd' ? 'Cmd' : 'PowerShell',
        payload: script.content,
        timeoutSeconds: 180,
      });
    },
    onSuccess: (_data, script) => {
      queryClient.invalidateQueries({ queryKey: ['rmm', 'commands', deviceId] });
      notify('success', `Script "${script.name}" enviado para toda a empresa.`);
    },
    onError: (err: Error) => {
      notify('error', err.message || 'Falha ao executar script na empresa.');
    },
  });

  return (
    <div className="space-y-4">
      <FeedbackAlert feedback={feedback} onClose={() => setFeedback(null)} />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <FileCode2 className="h-4 w-4 text-brand-600 dark:text-brand-400" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Biblioteca de Scripts &amp; Automações
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Execute scripts diretamente neste equipamento ou em lote para toda a empresa.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-xs font-semibold text-white hover:bg-brand-700"
        >
          <Plus className="h-3.5 w-3.5" />
          Novo Script
        </button>
      </div>

      {scriptsQuery.isLoading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando scripts...
        </div>
      ) : (scriptsQuery.data ?? []).length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <EmptyState
            icon={<FileCode2 className="h-6 w-6" />}
            title="Nenhum script cadastrado"
            description="Clique em Novo Script para adicionar uma automação à biblioteca."
          />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {(scriptsQuery.data ?? []).map((script) => (
            <div
              key={script.id}
              className="flex flex-col rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {script.name}
                  </h4>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {script.description || 'Sem descrição'}
                  </p>
                </div>
                <span className="shrink-0 rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {script.scriptType}
                </span>
              </div>

              <pre className="mt-3 max-h-28 flex-1 overflow-auto rounded-lg bg-slate-950 p-2.5 font-mono text-[11px] text-emerald-400">
                {script.content}
              </pre>

              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={runOnDeviceMutation.isPending}
                  onClick={() => runOnDeviceMutation.mutate(script)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  Executar neste PC
                </button>
                {companyId && (
                  <button
                    type="button"
                    disabled={runOnCompanyMutation.isPending}
                    onClick={() => runOnCompanyMutation.mutate(script)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    Executar em toda a Empresa
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal Novo Script */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                Novo Script
              </h4>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!name.trim() || !content.trim()) return;
                createScriptMutation.mutate();
              }}
              className="space-y-3"
            >
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Nome
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Categoria
                  </label>
                  <input
                    type="text"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Tipo
                  </label>
                  <select
                    value={scriptType}
                    onChange={(e) => setScriptType(e.target.value as 'PowerShell' | 'Cmd')}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value="PowerShell">PowerShell</option>
                    <option value="Cmd">CMD</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Descrição
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Conteúdo do Script
                </label>
                <textarea
                  required
                  rows={6}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-950 p-3 font-mono text-xs text-emerald-400 focus:border-brand-500 focus:outline-none dark:border-slate-700"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={createScriptMutation.isPending}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  {createScriptMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Salvar Script
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
