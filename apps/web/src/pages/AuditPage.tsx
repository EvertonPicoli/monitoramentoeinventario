import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ClipboardList, Search } from 'lucide-react';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { AuditLogItem } from '@/types/api';

export function AuditPage() {
  const [search, setSearch] = useState('');

  const auditQuery = useQuery({
    queryKey: ['audit-logs'],
    queryFn: async () => {
      const res = await api.get<AuditLogItem[] | { items: AuditLogItem[] }>('/api/v1/audit-logs', {
        take: 200,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  const logs = useMemo(() => {
    const all = auditQuery.data ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return all;
    return all.filter((log) => {
      const hay = `${log.actorName || log.userName || ''} ${log.actorEmail || log.userEmail || ''} ${log.action} ${log.entityType} ${log.details || log.metadataJson || ''}`.toLowerCase();
      return hay.includes(term);
    });
  }, [auditQuery.data, search]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Trilha de Auditoria
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Registro imutável de acessos, alterações de configuração, aprovações de inventário e decisões de hardware.
        </p>
      </div>

      <div className="iw-card p-4">
        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar por usuário, ação ou entidade..."
            className="iw-input pl-9"
          />
        </div>
      </div>

      {auditQuery.isLoading ? (
        <LoadingState message="Carregando registros de auditoria..." />
      ) : auditQuery.isError ? (
        <ErrorState error={auditQuery.error} onRetry={() => void auditQuery.refetch()} />
      ) : logs.length === 0 ? (
        <EmptyState
          title="Nenhum registro de auditoria encontrado"
          description="As operações administrativas serão registradas automaticamente aqui."
          icon={<ClipboardList className="h-6 w-6" />}
        />
      ) : (
        <div className="iw-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Data / Hora</th>
                <th className="px-4 py-3">Responsável</th>
                <th className="px-4 py-3">Ação</th>
                <th className="px-4 py-3">Entidade</th>
                <th className="px-4 py-3">IP</th>
                <th className="px-4 py-3">Detalhes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {logs.map((log) => (
                <tr key={log.id}>
                  <td className="px-4 py-2.5 text-xs whitespace-nowrap">
                    {formatDateTime(log.occurredAtUtc || log.timestampUtc)}
                  </td>
                  <td className="px-4 py-2.5 text-xs font-medium">
                    {log.actorName || log.userName || log.actorEmail || log.userEmail || 'Sistema'}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs">{log.action}</td>
                  <td className="px-4 py-2.5 text-xs">{log.entityType}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{log.ipAddress || '—'}</td>
                  <td className="max-w-md truncate px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">
                    {log.details || log.metadataJson || '—'}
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
