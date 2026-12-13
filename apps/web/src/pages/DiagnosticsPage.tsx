import { useQuery } from '@tanstack/react-query';
import { Stethoscope } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { formatPercent, formatRelativeTime } from '@/lib/format';
import { DeviceStatusBadge } from '@/components/ui/StatusBadge';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { AgentDiagnosticItem } from '@/types/api';

export function DiagnosticsPage() {
  const { selectedCompanyId } = useAuth();

  const diagQuery = useQuery({
    queryKey: ['diagnostics', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<AgentDiagnosticItem[] | { items: AgentDiagnosticItem[] }>(
        '/api/v1/diagnostics',
        { companyId: selectedCompanyId || undefined }
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    refetchInterval: 30_000,
  });

  if (diagQuery.isLoading) return <LoadingState message="Carregando diagnósticos dos agentes..." />;
  if (diagQuery.isError) return <ErrorState error={diagQuery.error} onRetry={() => void diagQuery.refetch()} />;

  const items = diagQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Diagnósticos dos Agentes
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Telemetria interna do serviço Windows: fila offline SQLite, sensores com falha, consumo de recursos e erros de sincronização.
        </p>
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="Nenhum diagnóstico disponível"
          description="Os agentes enviam pacotes de autodiagnóstico periodicamente após o pareamento."
          icon={<Stethoscope className="h-6 w-6" />}
        />
      ) : (
        <div className="iw-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Equipamento</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Versão</th>
                <th className="px-4 py-3">Fila Offline</th>
                <th className="px-4 py-3">Sensores c/ Falha</th>
                <th className="px-4 py-3">CPU / RAM Agente</th>
                <th className="px-4 py-3">Último Heartbeat</th>
                <th className="px-4 py-3">Último Erro</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="px-4 py-3 font-mono text-xs font-semibold">{item.deviceName}</td>
                  <td className="px-4 py-3"><DeviceStatusBadge status={item.status} /></td>
                  <td className="px-4 py-3 font-mono text-xs">{item.agentVersion}</td>
                  <td className="px-4 py-3 font-mono text-xs">{item.offlineQueueDepth}</td>
                  <td className="px-4 py-3 font-mono text-xs">{item.failedSensorsCount}</td>
                  <td className="px-4 py-3 font-mono text-xs">
                    {formatPercent(item.agentCpuPercent)} / {item.agentMemoryMb ? `${item.agentMemoryMb.toFixed(0)} MB` : '—'}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">{formatRelativeTime(item.lastHeartbeatUtc)}</td>
                  <td className="max-w-xs truncate px-4 py-3 text-xs text-red-600 dark:text-red-400">
                    {item.lastSyncError || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
