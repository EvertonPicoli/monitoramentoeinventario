import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, ServerCog } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { WindowsServiceItem } from '@/types/api';

export function ServicesPage() {
  const { selectedCompanyId } = useAuth();
  const [search, setSearch] = useState('');

  const servicesQuery = useQuery({
    queryKey: ['services', selectedCompanyId, search],
    queryFn: async () => {
      const res = await api.get<WindowsServiceItem[] | { items: WindowsServiceItem[] }>('/api/v1/services', {
        companyId: selectedCompanyId || undefined,
        search: search.trim() || undefined,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  const items = servicesQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Serviços &amp; Papéis de Servidor
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Monitoramento de serviços críticos do Windows (AD, DNS, DHCP, SQL Server, IIS, Hyper-V e agentes).
        </p>
      </div>

      <div className="iw-card p-4">
        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar serviço ou equipamento..."
            className="iw-input pl-9"
          />
        </div>
      </div>

      {servicesQuery.isLoading ? (
        <LoadingState message="Carregando serviços monitorados..." />
      ) : servicesQuery.isError ? (
        <ErrorState error={servicesQuery.error} onRetry={() => void servicesQuery.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          title="Nenhum serviço coletado"
          description="Os serviços Windows críticos aparecerão aqui assim que forem reportados pelos agentes."
          icon={<ServerCog className="h-6 w-6" />}
        />
      ) : (
        <div className="iw-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Equipamento</th>
                <th className="px-4 py-3">Serviço</th>
                <th className="px-4 py-3">Descrição</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-4 py-3">Inicialização</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {items.map((svc) => (
                <tr key={svc.id}>
                  <td className="px-4 py-2.5 font-mono text-xs font-semibold">{svc.deviceName}</td>
                  <td className="px-4 py-2.5 font-mono text-xs">{svc.serviceName}</td>
                  <td className="px-4 py-2.5 text-xs">{svc.displayName}</td>
                  <td className="px-4 py-2.5 text-xs font-semibold">{svc.status}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">{svc.startType}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
