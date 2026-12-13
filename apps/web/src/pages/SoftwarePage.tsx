import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AppWindow, Search } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { SoftwareInventoryItem } from '@/types/api';

export function SoftwarePage() {
  const { selectedCompanyId } = useAuth();
  const [search, setSearch] = useState('');

  const softwareQuery = useQuery({
    queryKey: ['software', selectedCompanyId, search],
    queryFn: async () => {
      const res = await api.get<SoftwareInventoryItem[] | { items: SoftwareInventoryItem[] }>(
        '/api/v1/software',
        {
          companyId: selectedCompanyId || undefined,
          search: search.trim() || undefined,
        }
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  const items = softwareQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Inventário de Software
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Catálogo consolidado de aplicativos instalados, versões e fornecedores no parque corporativo.
        </p>
      </div>

      <div className="iw-card p-4">
        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar software, fornecedor ou versão..."
            className="iw-input pl-9"
          />
        </div>
      </div>

      {softwareQuery.isLoading ? (
        <LoadingState message="Carregando inventário de software..." />
      ) : softwareQuery.isError ? (
        <ErrorState error={softwareQuery.error} onRetry={() => void softwareQuery.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          title="Nenhum software catalogado"
          description="Os aplicativos instalados serão listados automaticamente após a coleta de inventário dos agentes."
          icon={<AppWindow className="h-6 w-6" />}
        />
      ) : (
        <div className="iw-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Aplicativo</th>
                <th className="px-4 py-3">Fornecedor</th>
                <th className="px-4 py-3">Versão</th>
                <th className="px-4 py-3">Equipamento / Instalações</th>
                <th className="px-4 py-3">Data de Instalação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {items.map((sw) => (
                <tr key={sw.id}>
                  <td className="px-4 py-2.5 font-medium">{sw.name}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">{sw.publisher || '—'}</td>
                  <td className="px-4 py-2.5 font-mono text-xs">{sw.version || '—'}</td>
                  <td className="px-4 py-2.5 font-mono text-xs">
                    {sw.deviceName || (sw.installedCount !== undefined ? `${sw.installedCount} equip.` : '—')}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">{sw.installDate || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
