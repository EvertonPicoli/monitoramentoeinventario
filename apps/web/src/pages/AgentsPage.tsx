import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { KeyRound, Radio } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { formatRelativeTime } from '@/lib/format';
import { DeviceStatusBadge } from '@/components/ui/StatusBadge';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { AgentItem } from '@/types/api';

export function AgentsPage() {
  const { selectedCompanyId } = useAuth();
  const navigate = useNavigate();

  const agentsQuery = useQuery({
    queryKey: ['agents', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<AgentItem[] | { items: AgentItem[] }>('/api/v1/agents', {
        companyId: selectedCompanyId || undefined,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    refetchInterval: 20_000,
  });

  if (agentsQuery.isLoading) return <LoadingState message="Carregando agentes Windows..." />;
  if (agentsQuery.isError) return <ErrorState error={agentsQuery.error} onRetry={() => void agentsQuery.refetch()} />;

  const items = agentsQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Agentes Windows
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Controle de versões instaladas, perfis de monitoramento, status de heartbeat e ciclo de auto-atualização.
          </p>
        </div>
        <button type="button" onClick={() => navigate('/companies')} className="iw-btn-primary text-xs">
          <KeyRound className="h-4 w-4" />
          Emitir Token de Instalação
        </button>
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="Nenhum agente pareado"
          description="Gere um token temporário em Empresas e execute o instalador MSI corporativo nos endpoints Windows."
          icon={<Radio className="h-6 w-6" />}
          action={
            <button type="button" onClick={() => navigate('/companies')} className="iw-btn-primary">
              Ir para Empresas
            </button>
          }
        />
      ) : (
        <div className="iw-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Hostname</th>
                <th className="px-4 py-3">Empresa</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Versão</th>
                <th className="px-4 py-3">Perfil</th>
                <th className="px-4 py-3">Atualização</th>
                <th className="px-4 py-3">Último Heartbeat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {items.map((a) => (
                <tr
                  key={a.deviceId}
                  onClick={() => navigate(`/devices/${a.deviceId}`)}
                  className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <td className="px-4 py-2.5 font-mono text-xs font-semibold text-brand-700 dark:text-brand-400">
                    {a.hostname}
                  </td>
                  <td className="px-4 py-2.5 text-xs">{a.companyName || '—'}</td>
                  <td className="px-4 py-2.5"><DeviceStatusBadge status={a.status} /></td>
                  <td className="px-4 py-2.5 font-mono text-xs">{a.agentVersion}</td>
                  <td className="px-4 py-2.5 text-xs">{a.monitoringProfile}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">{a.updateStatus || 'Atualizado'}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">{formatRelativeTime(a.lastHeartbeatUtc)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
