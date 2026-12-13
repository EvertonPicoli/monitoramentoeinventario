import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ScrollText, Search } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { formatDateTime } from '@/lib/format';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { DeviceEventItem } from '@/types/api';

export function EventsPage() {
  const { selectedCompanyId } = useAuth();
  const [level, setLevel] = useState('');
  const [search, setSearch] = useState('');

  const eventsQuery = useQuery({
    queryKey: ['events', selectedCompanyId, level, search],
    queryFn: async () => {
      const res = await api.get<DeviceEventItem[] | { items: DeviceEventItem[] }>('/api/v1/events', {
        companyId: selectedCompanyId || undefined,
        level: level || undefined,
        search: search.trim() || undefined,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    refetchInterval: 30_000,
  });

  const events = eventsQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Eventos do Sistema
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Eventos relevantes do Windows Event Log (System, Application, Security) e eventos internos dos agentes.
        </p>
      </div>

      <div className="iw-card flex flex-wrap items-center gap-3 p-4">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por origem, equipamento ou mensagem..."
            className="iw-input pl-9"
          />
        </div>
        <select
          aria-label="Nível do evento"
          value={level}
          onChange={(e) => setLevel(e.target.value)}
          className="iw-input w-auto min-w-[160px]"
        >
          <option value="">Todos os níveis</option>
          <option value="Critical">Crítico</option>
          <option value="Error">Erro</option>
          <option value="Warning">Alerta</option>
          <option value="Information">Informação</option>
        </select>
      </div>

      {eventsQuery.isLoading ? (
        <LoadingState message="Carregando eventos..." />
      ) : eventsQuery.isError ? (
        <ErrorState error={eventsQuery.error} onRetry={() => void eventsQuery.refetch()} />
      ) : events.length === 0 ? (
        <EmptyState
          title="Nenhum evento registrado"
          description="Nenhum evento corresponde aos filtros ou os agentes ainda não reportaram logs."
          icon={<ScrollText className="h-6 w-6" />}
        />
      ) : (
        <div className="iw-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Data / Hora</th>
                <th className="px-4 py-3">Equipamento</th>
                <th className="px-4 py-3">Nível</th>
                <th className="px-4 py-3">Origem / ID</th>
                <th className="px-4 py-3">Mensagem</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {events.map((ev) => (
                <tr key={ev.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-2.5 text-xs whitespace-nowrap">{formatDateTime(ev.occurredAtUtc)}</td>
                  <td className="px-4 py-2.5 font-mono text-xs">{ev.deviceName || ev.deviceId}</td>
                  <td className="px-4 py-2.5 text-xs font-semibold">{ev.level}</td>
                  <td className="px-4 py-2.5 font-mono text-xs">
                    {ev.source} {ev.eventCode ? `#${ev.eventCode}` : ''}
                  </td>
                  <td className="max-w-xl px-4 py-2.5 text-xs text-slate-700 dark:text-slate-300">
                    {ev.message}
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
