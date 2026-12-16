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
import { COMPONENT_CATEGORY_LABEL, formatDateTime } from '@/lib/format';
import { Modal } from '@/components/ui/Modal';
import { QrCodeSvg } from '@/components/ui/QrCodeSvg';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type {
  DeviceSummary,
  HardwareComponentCategory,
  HardwareComponentItem,
  PagedResult,
} from '@/types/api';

const MANUAL_CATEGORIES: HardwareComponentCategory[] = ['Psu', 'Chassis', 'Cooler', 'Ups', 'Fan', 'Monitor', 'Other'];

interface DetectedResponse {
  snapshot?: {
    id: string;
    collectedAtUtc: string;
    componentCount: number;
  } | null;
  components?: HardwareComponentItem[];
}

interface OfficialResponse {
  approved: boolean;
  official?: {
    id: string;
    currentVersion: number;
    approvedByName?: string | null;
    approvedAtUtc?: string | null;
    approvalNotes?: string | null;
  } | null;
  components?: HardwareComponentItem[];
}

export function InventoryPage() {
  const { selectedCompanyId, hasPermission } = useAuth();
  const canManageInventory = hasPermission('inventory.approve') || hasPermission('devices.manage');
  const queryClient = useQueryClient();

  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [viewTab, setViewTab] = useState<'detected' | 'official' | 'manual'>('detected');
  const [assetModalOpen, setAssetModalOpen] = useState(false);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [assetForm, setAssetForm] = useState({
    assetTag: '',
    assignedUser: '',
    notes: '',
  });

  const [manualForm, setManualForm] = useState({
    category: 'Psu' as HardwareComponentCategory,
    name: '',
    manufacturer: '',
    model: '',
    serialNumber: '',
    assetTag: '',
    specifications: '',
    notes: '',
  });

  const devicesQuery = useQuery({
    queryKey: ['inventory', 'devices', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<PagedResult<DeviceSummary> | DeviceSummary[]>('/api/v1/devices', {
        companyId: selectedCompanyId || undefined,
        pageSize: 200,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  const devices = devicesQuery.data ?? [];
  const activeDevice =
    (selectedDeviceId ? devices.find((d) => d.id === selectedDeviceId) : null) ?? devices[0] ?? null;

  const detectedQuery = useQuery({
    queryKey: ['inventory', 'detected', activeDevice?.id],
    queryFn: () => api.get<DetectedResponse>(`/api/v1/inventory/devices/${activeDevice!.id}/detected`),
    enabled: Boolean(activeDevice?.id),
  });

  const officialQuery = useQuery({
    queryKey: ['inventory', 'official', activeDevice?.id],
    queryFn: () => api.get<OfficialResponse>(`/api/v1/inventory/devices/${activeDevice!.id}/official`),
    enabled: Boolean(activeDevice?.id),
  });

  const manualQuery = useQuery({
    queryKey: ['inventory', 'manual', activeDevice?.id],
    queryFn: () =>
      api.get<HardwareComponentItem[]>(`/api/v1/inventory/devices/${activeDevice!.id}/manual-components`),
    enabled: Boolean(activeDevice?.id),
  });

  const approveMutation = useMutation({
    mutationFn: (deviceId: string) =>
      api.post(`/api/v1/inventory/devices/${deviceId}/approve-initial`, {
        notes: 'Aprovação inicial do inventário oficial via painel web.',
      }),
    onSuccess: () => {
      setFeedback('Inventário oficial aprovado com sucesso.');
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setFeedback(err instanceof ApiError ? err.message : 'Erro ao aprovar inventário.'),
  });

  const saveAssetMutation = useMutation({
    mutationFn: (deviceId: string) =>
      api.patch(`/api/v1/devices/${deviceId}`, {
        assetTag: assetForm.assetTag.trim() || undefined,
        assignedUser: assetForm.assignedUser.trim() || undefined,
        notes: assetForm.notes.trim() || undefined,
      }),
    onSuccess: () => {
      setAssetModalOpen(false);
      setFeedback('Dados patrimoniais atualizados.');
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      void queryClient.invalidateQueries({ queryKey: ['devices'] });
    },
    onError: (err) => setFeedback(err instanceof ApiError ? err.message : 'Erro ao salvar patrimônio.'),
  });

  const addManualMutation = useMutation({
    mutationFn: (deviceId: string) =>
      api.post(`/api/v1/inventory/devices/${deviceId}/manual-components`, {
        category: manualForm.category,
        name: manualForm.name.trim(),
        manufacturer: manualForm.manufacturer.trim() || undefined,
        model: manualForm.model.trim() || undefined,
        serialNumber: manualForm.serialNumber.trim() || undefined,
        assetTag: manualForm.assetTag.trim() || undefined,
        specifications: manualForm.specifications.trim() || undefined,
        notes: manualForm.notes.trim() || undefined,
      }),
    onSuccess: () => {
      setManualModalOpen(false);
      setManualForm({
        category: 'Psu',
        name: '',
        manufacturer: '',
        model: '',
        serialNumber: '',
        assetTag: '',
        specifications: '',
        notes: '',
      });
      setFeedback('Componente manual registrado no inventário.');
      void queryClient.invalidateQueries({ queryKey: ['inventory', 'manual', activeDevice?.id] });
    },
    onError: (err) => setFeedback(err instanceof ApiError ? err.message : 'Erro ao cadastrar componente manual.'),
  });

  if (devicesQuery.isLoading) return <LoadingState message="Carregando inventário patrimonial..." />;
  if (devicesQuery.isError) {
    return <ErrorState error={devicesQuery.error} onRetry={() => void devicesQuery.refetch()} />;
  }

  const detectedComponents = detectedQuery.data?.components ?? [];
  const officialApproved = Boolean(officialQuery.data?.approved);
  const officialMeta = officialQuery.data?.official;
  const officialComponents = officialQuery.data?.components ?? [];
  const manualComponents = manualQuery.data ?? [];

  const openAssetEditor = (dev: DeviceSummary) => {
    setAssetForm({
      assetTag: dev.assetTag || '',
      assignedUser: dev.assignedUser || '',
      notes: '',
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

      {devices.length === 0 ? (
        <EmptyState
          title="Nenhum ativo no inventário"
          description="Assim que os agentes Windows enviarem o primeiro snapshot de hardware, os equipamentos aparecerão aqui para aprovação patrimonial."
          icon={<HardDrive className="h-6 w-6" />}
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Devices List */}
          <div className="iw-card max-h-[680px] overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 lg:col-span-4">
            {devices.map((dev) => {
              const isSelected = activeDevice?.id === dev.id;
              return (
                <button
                  key={dev.id}
                  type="button"
                  onClick={() => setSelectedDeviceId(dev.id)}
                  className={`flex w-full items-start justify-between gap-3 p-4 text-left transition ${
                    isSelected
                      ? 'bg-brand-50/70 dark:bg-brand-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate font-mono text-sm font-semibold text-slate-900 dark:text-white">
                      {dev.hostname}
                    </p>
                    <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                      Patrimônio: {dev.assetTag || 'Não atribuído'}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {[dev.manufacturer, dev.model].filter(Boolean).join(' ') || dev.operatingSystem || 'Windows'}
                    </p>
                  </div>
                  {(dev.pendingChangesCount ?? 0) > 0 && (
                    <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      {dev.pendingChangesCount} alt.
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Active Asset Workspace */}
          {activeDevice && (
            <div className="space-y-5 lg:col-span-8">
              {/* Patrimonial Header + QR Code */}
              <div className="iw-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-mono text-lg font-bold text-slate-900 dark:text-white">
                        {activeDevice.hostname}
                      </h2>
                      {officialApproved ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Inventário Oficial v{officialMeta?.currentVersion ?? 1}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          <ClipboardCheck className="h-3.5 w-3.5" />
                          Aguardando Aprovação Inicial
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {activeDevice.operatingSystem || 'Windows'}
                      {officialMeta?.approvedAtUtc
                        ? ` · Aprovado em ${formatDateTime(officialMeta.approvedAtUtc)} por ${officialMeta.approvedByName || 'Administrador'}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {!officialApproved && canManageInventory && (
                      <button
                        type="button"
                        disabled={approveMutation.isPending}
                        onClick={() => approveMutation.mutate(activeDevice.id)}
                        className="iw-btn-primary text-xs"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        Aprovar Inventário Inicial
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openAssetEditor(activeDevice)}
                      className="iw-btn-secondary text-xs"
                    >
                      <QrCode className="h-4 w-4" />
                      Dados Patrimoniais
                    </button>
                    {canManageInventory && (
                      <button
                        type="button"
                        onClick={() => setManualModalOpen(true)}
                        className="iw-btn-secondary text-xs"
                      >
                        <Plus className="h-4 w-4" />
                        Componente Manual
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-6 border-t border-slate-100 pt-4 dark:border-slate-800">
                  <dl className="grid flex-1 grid-cols-2 gap-4 text-xs sm:grid-cols-3">
                    <div>
                      <dt className="text-slate-500">Nº Patrimônio</dt>
                      <dd className="mt-0.5 font-mono text-sm font-semibold">{activeDevice.assetTag || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Serial</dt>
                      <dd className="mt-0.5 font-mono text-sm">{activeDevice.serialNumber || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Fabricante / Modelo</dt>
                      <dd className="mt-0.5 text-sm">
                        {[activeDevice.manufacturer, activeDevice.model].filter(Boolean).join(' ') || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Responsável</dt>
                      <dd className="mt-0.5 text-sm">{activeDevice.assignedUser || activeDevice.loggedInUser || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">IP Principal</dt>
                      <dd className="mt-0.5 font-mono text-sm">{activeDevice.primaryIpAddress || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Última Coleta</dt>
                      <dd className="mt-0.5 text-sm">{formatDateTime(detectedQuery.data?.snapshot?.collectedAtUtc)}</dd>
                    </div>
                  </dl>
                  <div className="flex flex-col items-center gap-1">
                    <QrCodeSvg value={`INFRAWATCH:${activeDevice.id}:${activeDevice.assetTag || activeDevice.hostname}`} size={96} />
                    <span className="font-mono text-[10px] text-slate-500">
                      {activeDevice.assetTag || activeDevice.hostname}
                    </span>
                  </div>
                </div>
              </div>

              {/* Detected vs Official vs Manual Switch */}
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
                      Detectado ({detectedComponents.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewTab('official')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        viewTab === 'official'
                          ? 'bg-brand-600 text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Oficial Aprovado ({officialComponents.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewTab('manual')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        viewTab === 'manual'
                          ? 'bg-brand-600 text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Manuais ({manualComponents.length})
                    </button>
                  </div>
                </div>

                {(() => {
                  const isLoadingTab =
                    (viewTab === 'detected' && detectedQuery.isLoading) ||
                    (viewTab === 'official' && officialQuery.isLoading) ||
                    (viewTab === 'manual' && manualQuery.isLoading);

                  if (isLoadingTab) return <LoadingState message="Carregando componentes..." />;

                  const list =
                    viewTab === 'detected'
                      ? detectedComponents
                      : viewTab === 'official'
                        ? officialComponents
                        : manualComponents;

                  if (list.length === 0) {
                    return (
                      <div className="p-8 text-center text-xs text-slate-500">
                        {viewTab === 'official'
                          ? canManageInventory
                            ? 'Nenhum componente oficial aprovado ainda. Clique em "Aprovar Inventário Inicial" para consolidar a linha de base.'
                            : 'O inventário oficial deste equipamento ainda está aguardando aprovação pela equipe responsável.'
                          : viewTab === 'manual'
                            ? canManageInventory
                              ? 'Nenhum componente manual cadastrado. Utilize o botão "Componente Manual" para registrar fontes, gabinetes, nobreaks ou monitores.'
                              : 'Nenhum componente manual cadastrado para este equipamento.'
                            : 'Nenhum componente detectado retornado para este ativo.'}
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
                          {list.map((c, idx) => (
                            <tr key={c.id || `${c.category}-${c.name}-${idx}`}>
                              <td className="px-4 py-2.5 text-xs">
                                {COMPONENT_CATEGORY_LABEL[c.category] || c.category}
                              </td>
                              <td className="px-4 py-2.5 font-medium">{c.name}</td>
                              <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">
                                {[c.manufacturer, c.model].filter(Boolean).join(' ') || '—'}
                              </td>
                              <td className="px-4 py-2.5 font-mono text-xs">{c.serialNumber || '—'}</td>
                              <td className="px-4 py-2.5 text-xs">
                                {viewTab === 'manual' || c.isManual ? 'Manual' : viewTab === 'official' ? 'Oficial' : 'Detectado'}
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
        subtitle={activeDevice ? `Ativo: ${activeDevice.hostname}` : undefined}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (activeDevice) saveAssetMutation.mutate(activeDevice.id);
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
              <label className="iw-label">Usuário Responsável</label>
              <input
                className="iw-input"
                placeholder="Nome do colaborador"
                value={assetForm.assignedUser}
                onChange={(e) => setAssetForm((f) => ({ ...f, assignedUser: e.target.value }))}
              />
            </div>
          </div>
          <div>
            <label className="iw-label">Observações Patrimoniais</label>
            <textarea
              rows={3}
              className="iw-input"
              value={assetForm.notes}
              onChange={(e) => setAssetForm((f) => ({ ...f, notes: e.target.value }))}
            />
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
            if (activeDevice) addManualMutation.mutate(activeDevice.id);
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
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
              <label className="iw-label">Nº Patrimônio</label>
              <input
                className="iw-input font-mono"
                placeholder="PAT-..."
                value={manualForm.assetTag}
                onChange={(e) => setManualForm((f) => ({ ...f, assetTag: e.target.value }))}
              />
            </div>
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
