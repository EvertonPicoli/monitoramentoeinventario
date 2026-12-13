import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Layers, MapPin, Plus } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { Modal } from '@/components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { Company, Department, Site } from '@/types/api';

export function SitesPage() {
  const { selectedCompanyId } = useAuth();
  const queryClient = useQueryClient();

  const [siteModalOpen, setSiteModalOpen] = useState(false);
  const [sectorModalSite, setSectorModalSite] = useState<Site | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [siteForm, setSiteForm] = useState({
    companyId: selectedCompanyId,
    name: '',
    city: '',
    state: '',
    address: '',
  });
  const [sectorForm, setSectorForm] = useState({ name: '', costCenter: '' });

  const companiesQuery = useQuery({
    queryKey: ['companies'],
    queryFn: async () => {
      const res = await api.get<Company[] | { items: Company[] }>('/api/v1/companies');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  const sitesQuery = useQuery({
    queryKey: ['sites', selectedCompanyId, companiesQuery.data?.length],
    queryFn: async (): Promise<Site[]> => {
      const companies = companiesQuery.data ?? [];
      const companyMap = new Map(companies.map((c) => [c.id, c.name]));

      // Tenta primeiro o endpoint consolidado GET /api/v1/sites
      try {
        const res = await api.get<Site[] | { items: Site[] }>('/api/v1/sites', {
          companyId: selectedCompanyId || undefined,
        });
        const list = Array.isArray(res) ? res : res?.items ?? [];
        return list.map((s) => ({
          ...s,
          companyName: s.companyName || companyMap.get(s.companyId),
        }));
      } catch (err) {
        if (!(err instanceof ApiError) || err.statusCode !== 404) {
          throw err;
        }
      }

      // Fallback para endpoints por empresa: GET /api/v1/companies/{companyId}/sites e /departments
      const targetCompanies = selectedCompanyId
        ? companies.filter((c) => c.id === selectedCompanyId)
        : companies;

      const results = await Promise.all(
        targetCompanies.map(async (comp) => {
          const [compSites, compDepts] = await Promise.all([
            api.get<Site[]>(`/api/v1/companies/${comp.id}/sites`).catch(() => [] as Site[]),
            api.get<Department[]>(`/api/v1/companies/${comp.id}/departments`).catch(() => [] as Department[]),
          ]);
          const depts = Array.isArray(compDepts) ? compDepts : [];
          return (Array.isArray(compSites) ? compSites : []).map((s) => ({
            ...s,
            companyName: s.companyName || comp.name,
            departments: depts.filter((d) => d.siteId === s.id || !d.siteId),
          }));
        })
      );
      return results.flat();
    },
    enabled: !companiesQuery.isLoading,
  });

  const createSiteMutation = useMutation({
    mutationFn: () => {
      const companyId = siteForm.companyId || selectedCompanyId || companiesQuery.data?.[0]?.id;
      if (!companyId) {
        throw new ApiError('Selecione uma empresa antes de cadastrar uma unidade.', 400);
      }
      return api.post(`/api/v1/companies/${companyId}/sites`, {
        name: siteForm.name,
        city: siteForm.city || undefined,
        state: siteForm.state || undefined,
        address: siteForm.address || undefined,
        timeZone: 'America/Sao_Paulo',
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['sites'] });
      void queryClient.invalidateQueries({ queryKey: ['companies'] });
      setSiteModalOpen(false);
      setSiteForm({ companyId: selectedCompanyId, name: '', city: '', state: '', address: '' });
      setErrorMsg(null);
    },
    onError: (err) => setErrorMsg(err instanceof ApiError ? err.message : 'Erro ao criar unidade.'),
  });

  const createSectorMutation = useMutation({
    mutationFn: (site: Site) =>
      api.post(`/api/v1/companies/${site.companyId}/departments`, {
        siteId: site.id,
        name: sectorForm.name,
        costCenter: sectorForm.costCenter || undefined,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['sites'] });
      void queryClient.invalidateQueries({ queryKey: ['companies'] });
      setSectorModalSite(null);
      setSectorForm({ name: '', costCenter: '' });
      setErrorMsg(null);
    },
    onError: (err) => setErrorMsg(err instanceof ApiError ? err.message : 'Erro ao criar setor.'),
  });

  if (sitesQuery.isLoading) return <LoadingState message="Carregando unidades e setores..." />;
  if (sitesQuery.isError) {
    return <ErrorState error={sitesQuery.error} onRetry={() => void sitesQuery.refetch()} />;
  }

  const sites = sitesQuery.data ?? [];
  const companies = companiesQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Unidades e Setores
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Estrutura física de filiais, datacenters, escritórios e centros de custo.
          </p>
        </div>
        <button type="button" onClick={() => setSiteModalOpen(true)} className="iw-btn-primary">
          <Plus className="h-4 w-4" />
          Nova Unidade
        </button>
      </div>

      {sites.length === 0 ? (
        <EmptyState
          title="Nenhuma unidade cadastrada"
          description="Organize seus equipamentos por matriz, filiais e setores internos."
          icon={<MapPin className="h-6 w-6" />}
          action={
            <button type="button" onClick={() => setSiteModalOpen(true)} className="iw-btn-primary">
              <Plus className="h-4 w-4" />
              Cadastrar Unidade
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {sites.map((site) => (
            <div key={site.id} className="iw-card p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    <MapPin className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-slate-900 dark:text-white">{site.name}</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {site.companyName || 'Empresa'} • {[site.city, site.state].filter(Boolean).join(' / ') || 'Local não informado'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSectorModalSite(site);
                    setErrorMsg(null);
                  }}
                  className="iw-btn-secondary px-2.5 py-1.5 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Setor
                </button>
              </div>

              {site.address && (
                <p className="mt-3 text-xs text-slate-600 dark:text-slate-400">{site.address}</p>
              )}

              <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
                {(() => {
                  const deptList = site.departments ?? site.sectors ?? [];
                  return (
                    <>
                      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400">
                        <Layers className="h-3.5 w-3.5" />
                        Setores / Departamentos ({deptList.length})
                      </p>
                      {deptList.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {deptList.map((sec) => (
                            <span
                              key={sec.id}
                              className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            >
                              {sec.name}
                              {sec.costCenter ? ` · CC ${sec.costCenter}` : ''}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-400">Nenhum setor cadastrado nesta unidade.</p>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={siteModalOpen} onClose={() => setSiteModalOpen(false)} title="Nova Unidade">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createSiteMutation.mutate();
          }}
          className="space-y-4"
        >
          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              {errorMsg}
            </div>
          )}
          <div>
            <label className="iw-label">Empresa</label>
            <select
              required
              value={siteForm.companyId || selectedCompanyId || companies[0]?.id || ''}
              onChange={(e) => setSiteForm((f) => ({ ...f, companyId: e.target.value }))}
              className="iw-input"
            >
              <option value="">Selecione a empresa</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="iw-label">Nome da Unidade</label>
            <input
              required
              className="iw-input"
              placeholder="Ex.: Matriz São Paulo"
              value={siteForm.name}
              onChange={(e) => setSiteForm((f) => ({ ...f, name: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="iw-label">Cidade</label>
              <input
                className="iw-input"
                placeholder="São Paulo"
                value={siteForm.city}
                onChange={(e) => setSiteForm((f) => ({ ...f, city: e.target.value }))}
              />
            </div>
            <div>
              <label className="iw-label">UF</label>
              <input
                className="iw-input"
                placeholder="SP"
                maxLength={2}
                value={siteForm.state}
                onChange={(e) => setSiteForm((f) => ({ ...f, state: e.target.value.toUpperCase() }))}
              />
            </div>
          </div>
          <div>
            <label className="iw-label">Endereço</label>
            <input
              className="iw-input"
              placeholder="Av. Paulista, 1000"
              value={siteForm.address}
              onChange={(e) => setSiteForm((f) => ({ ...f, address: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSiteModalOpen(false)} className="iw-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={createSiteMutation.isPending} className="iw-btn-primary">
              {createSiteMutation.isPending ? 'Salvando...' : 'Salvar Unidade'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(sectorModalSite)}
        onClose={() => setSectorModalSite(null)}
        title="Novo Setor"
        subtitle={sectorModalSite ? `Unidade: ${sectorModalSite.name}` : undefined}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (sectorModalSite) createSectorMutation.mutate(sectorModalSite);
          }}
          className="space-y-4"
        >
          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              {errorMsg}
            </div>
          )}
          <div>
            <label className="iw-label">Nome do Setor</label>
            <input
              required
              className="iw-input"
              placeholder="Ex.: Engenharia / Datacenter"
              value={sectorForm.name}
              onChange={(e) => setSectorForm((f) => ({ ...f, name: e.target.value }))}
            />
          </div>
          <div>
            <label className="iw-label">Centro de Custo</label>
            <input
              className="iw-input font-mono"
              placeholder="CC-4010"
              value={sectorForm.costCenter}
              onChange={(e) => setSectorForm((f) => ({ ...f, costCenter: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSectorModalSite(null)} className="iw-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={createSectorMutation.isPending} className="iw-btn-primary">
              {createSectorMutation.isPending ? 'Salvando...' : 'Adicionar Setor'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
