import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AppWindow, Search } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import {
  CompanySelectorGrid,
  HierarchyBreadcrumb,
  type CompanyCardItem,
} from '@/components/hierarchy/CompanySelectorGrid';
import type {
  Company,
  DeviceSummary,
  PagedResult,
  SoftwareInventoryItem,
} from '@/types/api';

export function SoftwarePage() {
  const { user, selectedCompanyId } = useAuth();

  // Navegação hierárquica: Nível 1 (Empresas) → Nível 2 (Softwares da Empresa)
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    setActiveCompanyId(user?.scopedCompanyId || selectedCompanyId || null);
    setSearch('');
  }, [selectedCompanyId, user?.scopedCompanyId]);

  const companiesQuery = useQuery({
    queryKey: ['companies', 'software-hierarchy'],
    queryFn: async () => {
      const res = await api.get<PagedResult<Company> | Company[]>('/api/v1/companies');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    staleTime: 60_000,
  });

  const devicesQuery = useQuery({
    queryKey: ['devices', 'software-lookup', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<PagedResult<DeviceSummary> | DeviceSummary[]>('/api/v1/devices', {
        companyId: selectedCompanyId || undefined,
        pageSize: 500,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    staleTime: 30_000,
  });

  // Consulta geral (sem search) para contagem nos cards do Nível 1
  const allSoftwareQuery = useQuery({
    queryKey: ['software', 'hierarchy-summary', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<SoftwareInventoryItem[] | { items: SoftwareInventoryItem[] }>(
        '/api/v1/software',
        {
          companyId: selectedCompanyId || undefined,
        }
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    staleTime: 30_000,
  });

  // Consulta filtrada por empresa e busca para o Nível 2
  const softwareQuery = useQuery({
    queryKey: ['software', activeCompanyId, search],
    enabled: Boolean(activeCompanyId),
    queryFn: async () => {
      const res = await api.get<SoftwareInventoryItem[] | { items: SoftwareInventoryItem[] }>(
        '/api/v1/software',
        {
          companyId: activeCompanyId || undefined,
          search: search.trim() || undefined,
        }
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  const companies = useMemo(() => {
    const all = companiesQuery.data ?? [];
    const scopeId = user?.scopedCompanyId || selectedCompanyId;
    return scopeId ? all.filter((c) => c.id === scopeId) : all;
  }, [companiesQuery.data, selectedCompanyId, user?.scopedCompanyId]);

  const allDevices = devicesQuery.data ?? [];
  const allSoftware = allSoftwareQuery.data ?? [];

  const companyCards = useMemo<CompanyCardItem[]>(() => {
    const deviceCompanyMap = new Map<string, string>();
    const devicesByCompany = new Map<string, DeviceSummary[]>();
    for (const d of allDevices) {
      deviceCompanyMap.set(d.id, d.companyId);
      const list = devicesByCompany.get(d.companyId) ?? [];
      list.push(d);
      devicesByCompany.set(d.companyId, list);
    }

    const softwareByCompany = new Map<string, number>();
    for (const sw of allSoftware) {
      const cid = sw.deviceId ? deviceCompanyMap.get(sw.deviceId) : undefined;
      if (!cid) continue;
      softwareByCompany.set(cid, (softwareByCompany.get(cid) ?? 0) + 1);
    }

    return companies.map((company) => {
      const compDevices = devicesByCompany.get(company.id) ?? [];
      const onlineCount = compDevices.filter((d) => d.status === 'Online').length;
      const softwareCount = softwareByCompany.get(company.id) ?? 0;

      return {
        id: company.id,
        name: company.name,
        legalName: company.legalName,
        taxId: company.taxId,
        metrics: [
          { label: 'Equipamentos', value: compDevices.length, tone: 'default' },
          { label: 'Online', value: onlineCount, tone: onlineCount > 0 ? 'success' : 'muted' },
          { label: 'Softwares', value: softwareCount, tone: softwareCount > 0 ? 'default' : 'muted' },
        ],
        footerHint:
          compDevices.length === 0
            ? 'Sem equipamentos cadastrados'
            : softwareCount > 0
              ? `${softwareCount} registro(s) de software`
              : 'Clique para consultar o inventário de software',
      };
    });
  }, [companies, allDevices, allSoftware]);

  const activeCompany = useMemo(
    () => companies.find((c) => c.id === activeCompanyId) ?? null,
    [companies, activeCompanyId]
  );

  const items = softwareQuery.data ?? [];

  if (companiesQuery.isLoading || devicesQuery.isLoading) {
    return <LoadingState message="Carregando empresas..." />;
  }
  if (companiesQuery.isError || devicesQuery.isError) {
    return (
      <ErrorState
        error={companiesQuery.error || devicesQuery.error}
        onRetry={() => {
          void companiesQuery.refetch();
          void devicesQuery.refetch();
        }}
      />
    );
  }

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

      {/* Nível 1: Grade de Cards por Empresa */}
      {!activeCompanyId ? (
        <CompanySelectorGrid
          companies={companyCards}
          onSelectCompany={(companyId) => {
            setActiveCompanyId(companyId);
            setSearch('');
          }}
          emptyTitle="Nenhuma empresa encontrada"
          emptyDescription="Cadastre uma empresa para consultar o inventário de software."
        />
      ) : (
        <div className="space-y-5">
          <HierarchyBreadcrumb
            crumbs={[
              {
                label: 'Empresas',
                onClick: () => {
                  setActiveCompanyId(null);
                  setSearch('');
                },
              },
              {
                label: activeCompany?.name ?? 'Empresa selecionada',
              },
            ]}
            onBack={() => {
              setActiveCompanyId(null);
              setSearch('');
            }}
            backLabel="Voltar para Empresas"
          />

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
      )}
    </div>
  );
}
