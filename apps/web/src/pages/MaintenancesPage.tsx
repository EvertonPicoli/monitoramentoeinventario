import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Wrench } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { formatDate } from '@/lib/format';
import { Modal } from '@/components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { DeviceSummary, MaintenanceItem, PagedResult } from '@/types/api';

export function MaintenancesPage() {
  const { selectedCompanyId, user } = useAuth();
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [form, setForm] = useState({
    deviceId: '',
    type: 'Preventive' as MaintenanceItem['type'],
    title: '',
    description: '',
    technicianName: user?.fullName || '',
    scheduledForUtc: '',
  });

  const maintQuery = useQuery({
    queryKey: ['maintenances', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<MaintenanceItem[] | { items: MaintenanceItem[] }>('/api/v1/maintenances', {
        companyId: selectedCompanyId || undefined,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  const devicesQuery = useQuery({
    queryKey: ['devices', 'selector', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<PagedResult<DeviceSummary> | DeviceSummary[]>('/api/v1/devices', {
        companyId: selectedCompanyId || undefined,
        pageSize: 200,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: modalOpen,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.post('/api/v1/maintenances', {
        ...form,
        scheduledForUtc: form.scheduledForUtc || null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['maintenances'] });
      setModalOpen(false);
      setForm({
        deviceId: '',
        type: 'Preventive',
        title: '',
        description: '',
        technicianName: user?.fullName || '',
        scheduledForUtc: '',
      });
      setErrorMsg(null);
    },
    onError: (err) => setErrorMsg(err instanceof ApiError ? err.message : 'Erro ao registrar manutenção.'),
  });

  if (maintQuery.isLoading) return <LoadingState message="Carregando manutenções..." />;
  if (maintQuery.isError) return <ErrorState error={maintQuery.error} onRetry={() => void maintQuery.refetch()} />;

  const items = maintQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Manutenções
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Histórico e agendamento de manutenções preventivas, corretivas e upgrades de hardware.
          </p>
        </div>
        <button type="button" onClick={() => setModalOpen(true)} className="iw-btn-primary">
          <Plus className="h-4 w-4" />
          Registrar Manutenção
        </button>
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="Nenhuma manutenção registrada"
          description="Registre limpezas preventivas, trocas de pasta térmica, upgrades e reparos corretivos."
          icon={<Wrench className="h-6 w-6" />}
          action={
            <button type="button" onClick={() => setModalOpen(true)} className="iw-btn-primary">
              <Plus className="h-4 w-4" />
              Registrar Primeira Manutenção
            </button>
          }
        />
      ) : (
        <div className="iw-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Equipamento</th>
                <th className="px-4 py-3">Título</th>
                <th className="px-4 py-3">Tipo</th>
                <th className="px-4 py-3">Técnico</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Data</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {items.map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-2.5 font-mono text-xs font-semibold">{m.deviceName}</td>
                  <td className="px-4 py-2.5">
                    <p className="font-medium">{m.title}</p>
                    <p className="text-xs text-slate-500">{m.description}</p>
                  </td>
                  <td className="px-4 py-2.5 text-xs">{m.type}</td>
                  <td className="px-4 py-2.5 text-xs">{m.technicianName}</td>
                  <td className="px-4 py-2.5 text-xs font-medium">{m.status}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">
                    {formatDate(m.completedAtUtc || m.scheduledForUtc || m.createdAtUtc)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Registrar Manutenção">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-4"
        >
          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              {errorMsg}
            </div>
          )}
          <div>
            <label className="iw-label">Equipamento</label>
            <select
              required
              value={form.deviceId}
              onChange={(e) => setForm((f) => ({ ...f, deviceId: e.target.value }))}
              className="iw-input"
            >
              <option value="">Selecione um equipamento</option>
              {(devicesQuery.data ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.hostname} ({d.companyName || '—'})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="iw-label">Tipo</label>
              <select
                value={form.type}
                onChange={(e) => setForm((f) => ({ ...f, type: e.target.value as MaintenanceItem['type'] }))}
                className="iw-input"
              >
                <option value="Preventive">Preventiva</option>
                <option value="Corrective">Corretiva</option>
                <option value="Upgrade">Upgrade</option>
                <option value="Inspection">Inspeção</option>
              </select>
            </div>
            <div>
              <label className="iw-label">Data Prevista</label>
              <input
                type="date"
                className="iw-input"
                value={form.scheduledForUtc}
                onChange={(e) => setForm((f) => ({ ...f, scheduledForUtc: e.target.value }))}
              />
            </div>
          </div>
          <div>
            <label className="iw-label">Título</label>
            <input
              required
              className="iw-input"
              placeholder="Ex.: Substituição de SSD NVMe e limpeza térmica"
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
            />
          </div>
          <div>
            <label className="iw-label">Técnico Responsável</label>
            <input
              required
              className="iw-input"
              value={form.technicianName}
              onChange={(e) => setForm((f) => ({ ...f, technicianName: e.target.value }))}
            />
          </div>
          <div>
            <label className="iw-label">Descrição</label>
            <textarea
              rows={3}
              required
              className="iw-input"
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="iw-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={createMutation.isPending} className="iw-btn-primary">
              {createMutation.isPending ? 'Salvando...' : 'Registrar'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
