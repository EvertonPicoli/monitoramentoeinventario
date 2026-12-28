import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Loader2, Play, Terminal as TerminalIcon, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { cn, formatRelativeTime } from '@/lib/format';

export interface RemoteCommandItem {
  id: string;
  deviceId: string;
  deviceHostname?: string | null;
  commandType: string;
  payload: string;
  timeoutSeconds: number;
  status: string;
  exitCode?: number | null;
  stdOut?: string | null;
  stdErr?: string | null;
  requestedByName?: string | null;
  createdAtUtc: string;
  completedAtUtc?: string | null;
}

interface DeviceTerminalPanelProps {
  deviceId: string;
  deviceName?: string;
}

const QUICK_COMMANDS = [
  { label: 'whoami', cmd: 'whoami' },
  { label: 'hostname', cmd: 'hostname' },
  { label: 'ipconfig', cmd: 'ipconfig /all' },
  { label: 'Processos', cmd: 'Get-Process | Sort-Object CPU -Descending | Select-Object -First 15 Name, Id, CPU, WS | Format-Table -AutoSize' },
  { label: 'Serviços', cmd: 'Get-Service | Where-Object {$_.Status -eq "Running"} | Select-Object -First 20 Name, DisplayName, Status | Format-Table -AutoSize' },
  { label: 'Discos', cmd: 'Get-PSDrive -PSProvider FileSystem | Select-Object Name, @{N="Usado(GB)";E={[math]::Round($_.Used/1GB,2)}}, @{N="Livre(GB)";E={[math]::Round($_.Free/1GB,2)}} | Format-Table -AutoSize' },
];

export function DeviceTerminalPanel({ deviceId, deviceName }: DeviceTerminalPanelProps) {
  const queryClient = useQueryClient();
  const [command, setCommand] = useState('');
  const [shellType, setShellType] = useState<'PowerShell' | 'Cmd'>('PowerShell');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sessionCommandIds, setSessionCommandIds] = useState<string[]>([]);
  const endRef = useRef<HTMLDivElement | null>(null);

  const commandsQuery = useQuery({
    queryKey: ['device-terminal-commands', deviceId],
    queryFn: () =>
      api.get<RemoteCommandItem[]>('/api/v1/rmm/commands', {
        deviceId,
        take: 40,
      }),
    enabled: Boolean(deviceId),
    refetchInterval: (query) => {
      if (sessionCommandIds.length === 0) return false;
      const data = query.state.data ?? [];
      const hasPending = data.some(
        (c) =>
          sessionCommandIds.includes(c.id) &&
          (c.status === 'Pending' || c.status === 'Running' || c.status === 'Dispatched')
      );
      return hasPending ? 2000 : false;
    },
  });

  const runMutation = useMutation({
    mutationFn: async (payload: string) => {
      const created = await api.post<{ id?: string; commands?: Array<{ id: string }> } | RemoteCommandItem[]>(
        '/api/v1/rmm/commands',
        {
          deviceId,
          commandType: shellType,
          payload,
          timeoutSeconds: 120,
        }
      );
      if (Array.isArray(created)) return created[0]?.id;
      return created?.id ?? created?.commands?.[0]?.id;
    },
    onSuccess: (createdId) => {
      setCommand('');
      if (createdId) {
        setSessionCommandIds((prev) => (prev.includes(createdId) ? prev : [...prev, createdId]));
      }
      void queryClient.invalidateQueries({ queryKey: ['device-terminal-commands', deviceId] });
    },
  });

  const items = (commandsQuery.data ?? [])
    .filter((c) => sessionCommandIds.includes(c.id))
    .slice()
    .reverse();

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [items.length]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = command.trim();
    if (!trimmed || runMutation.isPending) return;
    runMutation.mutate(trimmed);
  };

  const copyText = (id: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  };

  const clearView = () => {
    setSessionCommandIds([]);
  };

  return (
    <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#0d1117] text-slate-100 shadow-xl">
      {/* Header do Terminal */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#161b22] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <TerminalIcon className="h-4 w-4 text-emerald-400" />
          <span className="font-mono text-xs font-bold text-white">
            Terminal Remoto — {deviceName || deviceId.slice(0, 8)}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-slate-700 bg-[#0d1117] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setShellType('PowerShell')}
              className={cn(
                'rounded px-2 py-0.5 font-mono font-semibold transition',
                shellType === 'PowerShell'
                  ? 'bg-brand-600 text-white'
                  : 'text-slate-400 hover:text-white'
              )}
            >
              PowerShell
            </button>
            <button
              type="button"
              onClick={() => setShellType('Cmd')}
              className={cn(
                'rounded px-2 py-0.5 font-mono font-semibold transition',
                shellType === 'Cmd'
                  ? 'bg-brand-600 text-white'
                  : 'text-slate-400 hover:text-white'
              )}
            >
              CMD
            </button>
          </div>
          <button
            type="button"
            onClick={clearView}
            className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
            title="Limpar visualização"
          >
            <Trash2 className="h-3 w-3" />
            Limpar
          </button>
        </div>
      </div>

      {/* Comandos rápidos */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800/80 bg-[#0d1117] px-4 py-2">
        <span className="mr-1 font-mono text-[10px] text-slate-500">Atalhos:</span>
        {QUICK_COMMANDS.map((q) => (
          <button
            key={q.label}
            type="button"
            onClick={() => setCommand(q.cmd)}
            className="rounded border border-slate-700/80 bg-slate-800/50 px-2 py-0.5 font-mono text-[10px] text-slate-300 hover:border-brand-500 hover:text-white"
          >
            {q.label}
          </button>
        ))}
      </div>

      {/* Área de saída */}
      <div className="max-h-[460px] min-h-[300px] space-y-3 overflow-y-auto p-4 font-mono text-xs">
        {commandsQuery.isLoading ? (
          <div className="flex items-center gap-2 text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            Carregando histórico de comandos...
          </div>
        ) : items.length === 0 ? (
          <div className="text-slate-500">
            Nenhum comando exibido. Digite um comando {shellType === 'PowerShell' ? 'PowerShell' : 'CMD'} abaixo e pressione Enter.
          </div>
        ) : (
          items.map((item) => {
            const isRunning =
              item.status === 'Pending' || item.status === 'Running' || item.status === 'Dispatched';
            const isSuccess = item.status === 'Succeeded' || (item.status === 'Completed' && (item.exitCode ?? 0) === 0);
            const outputText = [item.stdOut, item.stdErr].filter(Boolean).join('\n');

            return (
              <div key={item.id} className="rounded-lg border border-slate-800/90 bg-[#161b22]/70 p-3">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-emerald-400">
                    <span className="select-none font-bold">
                      {item.commandType === 'Cmd' ? 'C:\\>' : 'PS C:\\>'}
                    </span>
                    <span className="break-all text-white">{item.payload}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[10px]">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold',
                        isRunning
                          ? 'bg-amber-500/20 text-amber-300'
                          : isSuccess
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-red-500/20 text-red-300'
                      )}
                    >
                      {isRunning && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
                      {isRunning ? 'Executando...' : item.status}
                    </span>
                    {item.exitCode != null && (
                      <span className="text-slate-400">exit: {item.exitCode}</span>
                    )}
                    <span className="text-slate-500">{formatRelativeTime(item.createdAtUtc)}</span>
                    {outputText && (
                      <button
                        type="button"
                        onClick={() => copyText(item.id, outputText)}
                        className="text-slate-400 hover:text-white"
                        title="Copiar saída"
                      >
                        {copiedId === item.id ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {item.stdOut && (
                  <pre className="mt-1 whitespace-pre-wrap break-words rounded bg-[#0d1117] p-2.5 text-[11px] leading-relaxed text-slate-200">
                    {item.stdOut}
                  </pre>
                )}
                {item.stdErr && (
                  <pre className="mt-1 whitespace-pre-wrap break-words rounded bg-red-950/30 p-2.5 text-[11px] leading-relaxed text-red-300">
                    {item.stdErr}
                  </pre>
                )}
                {!item.stdOut && !item.stdErr && !isRunning && (
                  <div className="mt-1 text-[11px] italic text-slate-500">(Sem saída)</div>
                )}
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Prompt de entrada */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 border-t border-slate-800 bg-[#161b22] px-4 py-2.5"
      >
        <span className="shrink-0 font-mono text-xs font-bold text-emerald-400">
          {shellType === 'Cmd' ? 'C:\\>' : 'PS>'}
        </span>
        <input
          type="text"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder={`Digite um comando ${shellType === 'PowerShell' ? 'PowerShell' : 'CMD'} e pressione Enter...`}
          className="flex-1 bg-transparent font-mono text-xs text-white placeholder:text-slate-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={!command.trim() || runMutation.isPending}
          className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {runMutation.isPending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Play className="h-3.5 w-3.5" />
          )}
          Executar
        </button>
      </form>
    </div>
  );
}
