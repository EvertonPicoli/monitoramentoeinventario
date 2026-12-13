import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ClipboardCheck,
  HardDrive,
  Plus,
  QrCode,
  ShieldCheck,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { COMPONENT_CATEGORY_LABEL, formatDate } from '@/lib/format';
import { Modal } from '@/components/ui/Modal';
import { QrCodeSvg } from '@/components/ui/QrCodeSvg';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { HardwareComponentCategory, InventoryAssetRecord } from '@/types/api';

const MANUAL_CATEGORIES: HardwareComponentCategory[] = ['Psu', 'Chassis', 'Cooler', 'Ups', 'Fan', 'Monitor', 'Other'];

export function InventoryPage() {
  const { selectedCompanyId } = useAuth();
  const queryClient = useQueryClient();

  const [selectedAsset, setSelectedAsset] = useState<InventoryAssetRecord | null>(null);
  const [viewTab, setViewTab] = useState<'detected' | 'approved'>('detected');
  const [assetModalOpen, setAssetModalOpen] = useState(false);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [assetForm, setAssetForm] = useState({
    assetTag: '',
    invoiceNumber: '',
    supplier: '',
    warrantyExpiresAtUtc: '',
    costCenter: '',
    assignedUser: '',
  });

  const [manualForm, setManualForm] = useState({
    category: 'Psu' as HardwareComponentCategory,
    name: '',
    manufacturer: '',
    model: '',
    serialNumber: '',
    notes: '',
  });

  const inventoryQuery = useQuery({
    queryKey: ['inventory', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<InventoryAssetRecord[] | { items: InventoryAssetRecord[] }>(
        '/api/v1/inventory',
        { companyId: selectedCompanyId || undefined }
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  const approveMutation = useMutation({
    mutationFn: (deviceId: string) => api.post(`/api/v1/inventory/${deviceId}/approve`),
    onSuccess: () => {
      setFeedback('Inventário oficial aprovado com sucesso.');
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setFeedback(err instanceof ApiError ? err.message : 'Erro ao aprovar inventário.'),
  });

  const saveAssetMutation = useMutation({
    mutationFn: (deviceId: string) =>
      api.put(`/api/v1/inventory/${deviceId}/asset`, {
        ...assetForm,
        warrantyExpiresAtUtc: assetForm.warrantyExpiresAtUtc || null,
      }),
    onSuccess: () => {
      setAssetModalOpen(false);
      setFeedback('Dados patrimoniais atualizados.');
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err) => setFeedback(err instanceof ApiError ? err.message : 'Erro ao salvar patrimônio.'),
  });

  const addManualMutation = useMutation({
    mutationFn: (deviceId: string) =>
      api.post(`/api/v1/inventory/${deviceId}/manual-components`, manualForm),
    onSuccess: () => {
      setManualModalOpen(false);
      setManualForm({ category: 'Psu', name: '', manufacturer: '', model: '', serialNumber: '', notes: '' });
      setFeedback('Componente manual registrado no inventário.');
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err) => setFeedback(err instanceof ApiError ? err.message : 'Erro ao cadastrar componente manual.'),
  });

  if (inventoryQuery.isLoading) return <LoadingState message="Carregando inventário patrimonial..." />;
  if (inventoryQuery.isError) {
    return <ErrorState error={inventoryQuery.error} onRetry={() => void inventoryQuery.refetch()} />;
  }

  const records = inventoryQuery.data ?? [];
  const active = selectedAsset
    ? records.find((r) => r.deviceId === selectedAsset.deviceId) ?? selectedAsset
    : records[0] ?? null;

  const openAssetEditor = (rec: InventoryAssetRecord) => {
    setSelectedAsset(rec);
    setAssetForm({
      assetTag: rec.assetTag || '',
      invoiceNumber: rec.invoiceNumber || '',
      supplier: rec.supplier || '',
      warrantyExpiresAtUtc: rec.warrantyExpiresAtUtc ? rec.warrantyExpiresAtUtc.slice(0, 10) : '',
      costCenter: rec.costCenter || '',
      assignedUser: rec.assignedUser || '',
    });
    setAssetModalOpen(true);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Inventário &amp; Patrimônio
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Separação auditável entre Inventário Detectado pelo agente e Inventário Oficial Aprovado, com ficha patrimonial e componentes manuais.
        </p>
      </div>

      {feedback && (
        <div className="flex items-center justify-between rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-xs font-medium text-brand-900 dark:border-brand-900 dark:bg-brand-950/50 dark:text-brand-200">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} className="underline">
            Fechar
          </button>
        </div>
      )}

      {records.length === 0 ? (
        <EmptyState
          title="Nenhum ativo no inventário"
          description="Assim que os agentes Windows enviarem o primeiro snapshot de hardware, os equipamentos aparecerão aqui para aprovação patrimonial."
          icon={<HardDrive className="h-6 w-6" />}
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Assets List */}
          <div className="iw-card max-h-[680px] overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 lg:col-span-4">
            {records.map((rec) => {
              const isSelected = active?.deviceId === rec.deviceId;
              return (
                <button
                  key={rec.deviceId}
                  type="button"
                  onClick={() => setSelectedAsset(rec)}
                  className={`flex w-full items-start justify-between gap-3 p-4 text-left transition ${
                    isSelected
                      ? 'bg-brand-50/70 dark:bg-brand-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate font-mono text-sm font-semibold text-slate-900 dark:text-white">
                      {rec.hostname}
                    </p>
                    <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {rec.companyName || '—'} · Patrimônio: {rec.assetTag || 'Não atribuído'}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Detectados: {rec.detectedComponentsCount} · Aprovados: {rec.approvedComponentsCount} · Manuais: {rec.manualComponentsCount}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      rec.inventoryApproved
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                    }`}
                  >
                    {rec.inventoryApproved ? 'Aprovado' : 'Pendente'}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Active Asset Workspace */}
          {active && (
            <div className="space-y-5 lg:col-span-8">
              {/* Patrimonial Header + QR Code */}
              <div className="iw-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="font-mono text-lg font-bold text-slate-900 dark:text-white">
                        {active.hostname}
                      </h2>
                      {active.inventoryApproved ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Inventário Oficial Aprovado
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          <ClipboardCheck className="h-3.5 w-3.5" />
                          Aguardando Aprovação Inicial
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {active.companyName || '—'} {active.siteName ? `· ${active.siteName}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {!active.inventoryApproved && (
                      <button
                        type="button"
                        disabled={approveMutation.isPending}
                        onClick={() => approveMutation.mutate(active.deviceId)}
                        className="iw-btn-primary text-xs"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        Aprovar Inventário Inicial
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openAssetEditor(active)}
                      className="iw-btn-secondary text-xs"
                    >
                      <QrCode className="h-4 w-4" />
                      Dados Patrimoniais
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAsset(active);
                        setManualModalOpen(true);
                      }}
                      className="iw-btn-secondary text-xs"
                    >
                      <Plus className="h-4 w-4" />
                      Componente Manual
                    </button>
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-6 border-t border-slate-100 pt-4 dark:border-slate-800">
                  <dl className="grid flex-1 grid-cols-2 gap-4 text-xs sm:grid-cols-3">
                    <div>
                      <dt className="text-slate-500">Nº Patrimônio</dt>
                      <dd className="mt-0.5 font-mono text-sm font-semibold">{active.assetTag || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Nota Fiscal</dt>
                      <dd className="mt-0.5 font-mono text-sm">{active.invoiceNumber || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Centro de Custo</dt>
                      <dd className="mt-0.5 font-mono text-sm">{active.costCenter || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Fornecedor</dt>
                      <dd className="mt-0.5 text-sm">{active.supplier || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Garantia até</dt>
                      <dd className="mt-0.5 text-sm font-medium">{formatDate(active.warrantyExpiresAtUtc)}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Responsável</dt>
                      <dd className="mt-0.5 text-sm">{active.assignedUser || '—'}</dd>
                    </div>
                  </dl>
                  <div className="flex flex-col items-center gap-1">
                    <QrCodeSvg value={`INFRAWATCH:${active.deviceId}:${active.assetTag || active.hostname}`} size={96} />
                    <span className="font-mono text-[10px] text-slate-500">{active.assetTag || active.hostname}</span>
                  </div>
                </div>
              </div>

              {/* Detected vs Approved Switch */}
              <div className="iw-card overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3 dark:border-slate-800">
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => setViewTab('detected')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        viewTab === 'detected'
                          ? 'bg-brand-600 text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Inventário Detectado ({active.detectedComponents?.length ?? active.detectedComponentsCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewTab('approved')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        viewTab === 'approved'
                          ? 'bg-brand-600 text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Oficial Aprovado ({active.approvedComponents?.length ?? active.approvedComponentsCount})
                    </button>
                  </div>
                </div>

                {(() => {
                  const list =
                    viewTab === 'detected'
                      ? active.detectedComponents ?? []
                      : active.approvedComponents ?? [];

                  if (list.length === 0) {
                    return (
                      <div className="p-8 text-center text-xs text-slate-500">
                        {viewTab === 'approved'
                          ? 'Nenhum componente oficial aprovado ainda. Clique em "Aprovar Inventário Inicial" para consolidar a linha de base.'
                          : 'Nenhum componente detectado detalhado retornado para este ativo.'}
                      </div>
                    );
                  }

                  return (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
                          <tr>
                            <th className="px-4 py-3">Categoria</th>
                            <th className="px-4 py-3">Componente</th>
                            <th className="px-4 py-3">Fabricante / Modelo</th>
                            <th className="px-4 py-3">Serial</th>
                            <th className="px-4 py-3">Tipo</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                          {list.map((c) => (
                            <tr key={c.id}>
                              <td className="px-4 py-2.5 text-xs">
                                {COMPONENT_CATEGORY_LABEL[c.category] || c.category}
                              </td>
                              <td className="px-4 py-2.5 font-medium">{c.name}</td>
                              <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">
                                {[c.manufacturer, c.model].filter(Boolean).join(' ') || '—'}
                              </td>
                              <td className="px-4 py-2.5 font-mono text-xs">{c.serialNumber || '—'}</td>
                              <td className="px-4 py-2.5 text-xs">
                                {c.isManual ? 'Manual' : 'Automático'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal Dados Patrimoniais */}
      <Modal
        open={assetModalOpen}
        onClose={() => setAssetModalOpen(false)}
        title="Ficha Patrimonial do Equipamento"
        subtitle={active ? `Ativo: ${active.hostname}` : undefined}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (active) saveAssetMutation.mutate(active.deviceId);
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="iw-label">Nº Patrimônio</label>
              <input
                className="iw-input font-mono"
                placeholder="PAT-004821"
                value={assetForm.assetTag}
                onChange={(e) => setAssetForm((f) => ({ ...f, assetTag: e.target.value }))}
              />
            </div>
            <div>
              <label className="iw-label">Nota Fiscal</label>
              <input
                className="iw-input font-mono"
                placeholder="NF-e 98234"
                value={assetForm.invoiceNumber}
                onChange={(e) => setAssetForm((f) => ({ ...f, invoiceNumber: e.target.value }))}
              />
            </div>
            <div>
              <label className="iw-label">Centro de Custo</label>
              <input
                className="iw-input font-mono"
                placeholder="CC-TI-01"
                value={assetForm.costCenter}
                onChange={(e) => setAssetForm((f) => ({ ...f, costCenter: e.target.value }))}
              />
            </div>
            <div>
              <label className="iw-label">Vencimento da Garantia</label>
              <input
                type="date"
                className="iw-input"
                value={assetForm.warrantyExpiresAtUtc}
                onChange={(e) => setAssetForm((f) => ({ ...f, warrantyExpiresAtUtc: e.target.value }))}
              />
            </div>
            <div>
              <label className="iw-label">Fornecedor</label>
              <input
                className="iw-input"
                placeholder="Dell / Lenovo / Distribuidor"
                value={assetForm.supplier}
                onChange={(e) => setAssetForm((f) => ({ ...f, supplier: e.target.value }))}
              />
            </div>
            <div>
              <label className="iw-label">Usuário Responsável</label>
              <input
                className="iw-input"
                placeholder="Nome do colaborador"
                value={assetForm.assignedUser}
                onChange={(e) => setAssetForm((f) => ({ ...f, assignedUser: e.target.value }))}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAssetModalOpen(false)} className="iw-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={saveAssetMutation.isPending} className="iw-btn-primary">
              {saveAssetMutation.isPending ? 'Salvando...' : 'Salvar Patrimônio'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Componente Manual */}
      <Modal
        open={manualModalOpen}
        onClose={() => setManualModalOpen(false)}
        title="Cadastrar Componente Manual"
        subtitle="Registre itens não detectáveis por software (fonte, gabinete, cooler, nobreak, etc.)."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (active) addManualMutation.mutate(active.deviceId);
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="iw-label">Categoria</label>
              <select
                value={manualForm.category}
                onChange={(e) =>
                  setManualForm((f) => ({ ...f, category: e.target.value as HardwareComponentCategory }))
                }
                className="iw-input"
              >
                {MANUAL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {COMPONENT_CATEGORY_LABEL[cat]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="iw-label">Nome / Descrição Curta</label>
              <input
                required
                className="iw-input"
                placeholder="Ex.: Fonte 650W 80 Plus Gold"
                value={manualForm.name}
                onChange={(e) => setManualForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>
            <div>
              <label className="iw-label">Fabricante</label>
              <input
                className="iw-input"
                placeholder="Ex.: Corsair / APC / Noctua"
                value={manualForm.manufacturer}
                onChange={(e) => setManualForm((f) => ({ ...f, manufacturer: e.target.value }))}
              />
            </div>
            <div>
              <label className="iw-label">Modelo</label>
              <input
                className="iw-input"
                placeholder="RM650x"
                value={manualForm.model}
                onChange={(e) => setManualForm((f) => ({ ...f, model: e.target.value }))}
              />
            </div>
          </div>
          <div>
            <label className="iw-label">Número de Série</label>
            <input
              className="iw-input font-mono"
              placeholder="SN-..."
              value={manualForm.serialNumber}
              onChange={(e) => setManualForm((f) => ({ ...f, serialNumber: e.target.value }))}
            />
          </div>
          <div>
            <label className="iw-label">Observações</label>
            <textarea
              rows={2}
              className="iw-input"
              value={manualForm.notes}
              onChange={(e) => setManualForm((f) => ({ ...f, notes: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setManualModalOpen(false)} className="iw-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={addManualMutation.isPending} className="iw-btn-primary">
              {addManualMutation.isPending ? 'Registrando...' : 'Adicionar Componente'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
