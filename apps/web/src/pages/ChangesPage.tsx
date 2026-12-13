import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, GitCompareArrows, XCircle } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import {
  COMPONENT_CATEGORY_LABEL,
  formatDateTime,
  HARDWARE_CHANGE_REASON_LABEL,
  HARDWARE_CHANGE_TYPE_LABEL,
} from '@/lib/format';
import { HardwareChangeStatusBadge } from '@/components/ui/StatusBadge';
import { Modal } from '@/components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { HardwareChangeItem, HardwareChangeReason } from '@/types/api';

export function ChangesPage() {
  const { selectedCompanyId, user } = useAuth();
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = useState('');
  const [decisionItem, setDecisionItem] = useState<HardwareChangeItem | null>(null);
  const [decisionAction, setDecisionAction] = useState<'approve' | 'contest'>('approve');
  const [reason, setReason] = useState<HardwareChangeReason>('Upgrade');
  const [description, setDescription] = useState('');
  const [responsible, setResponsible] = useState(user?.fullName || '');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const changesQuery = useQuery({
    queryKey: ['hardware-changes', selectedCompanyId, statusFilter],
    queryFn: async () => {
      const res = await api.get<HardwareChangeItem[] | { items: HardwareChangeItem[] }>(
        '/api/v1/hardware-changes',
        {
          companyId: selectedCompanyId || undefined,
          status: statusFilter || undefined,
        }
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  const decisionMutation = useMutation({
    mutationFn: () =>
      api.post(`/api/v1/hardware-changes/${decisionItem!.id}/${decisionAction}`, {
        reason,
        description,
        responsibleName: responsible,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['hardware-changes'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setDecisionItem(null);
      setDescription('');
      setErrorMsg(null);
    },
    onError: (err) => setErrorMsg(err instanceof ApiError ? err.message : 'Erro ao registrar decisão.'),
  });

  const openDecision = (item: HardwareChangeItem, action: 'approve' | 'contest') => {
    setDecisionItem(item);
    setDecisionAction(action);
    setReason(action === 'contest' ? 'UnauthorizedChange' : 'Upgrade');
    setDescription('');
    setResponsible(user?.fullName || '');
    setErrorMsg(null);
  };

  if (changesQuery.isLoading) return <LoadingState message="Carregando fila de alterações de hardware..." />;
  if (changesQuery.isError) {
    return <ErrorState error={changesQuery.error} onRetry={() => void changesQuery.refetch()} />;
  }

  const changes = changesQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Alterações de Hardware
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Auditoria de mudanças físicas detectadas com análise Antes vs Depois, índice de confiança e justificativa obrigatória.
          </p>
        </div>

        <select
          aria-label="Filtrar por status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="iw-input w-auto min-w-[200px]"
        >
          <option value="">Todos os status</option>
          <option value="AwaitingAnalysis">Aguardando Análise</option>
          <option value="AwaitingConfirmation">Aguardando Confirmação</option>
          <option value="Investigating">Em Investigação</option>
          <option value="Approved">Aprovadas</option>
          <option value="Contested">Contestadas</option>
          <option value="Resolved">Resolvidas</option>
        </select>
      </div>

      {changes.length === 0 ? (
        <EmptyState
          title="Nenhuma alteração de hardware na fila"
          description="Quando o motor de detecção confirmar alterações de memória, disco, CPU, placa-mãe ou seriais, elas aparecerão aqui."
          icon={<GitCompareArrows className="h-6 w-6" />}
        />
      ) : (
        <div className="space-y-4">
          {changes.map((ch) => {
            const isPending = ['Detected', 'AwaitingConfirmation', 'AwaitingAnalysis', 'Investigating'].includes(
              ch.status
            );
            return (
              <div key={ch.id} className="iw-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                        {ch.deviceName}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        {COMPONENT_CATEGORY_LABEL[ch.componentCategory] || ch.componentCategory}
                      </span>
                      <span className="text-xs font-semibold text-brand-600 dark:text-brand-400">
                        {HARDWARE_CHANGE_TYPE_LABEL[ch.changeType] || ch.changeType}
                      </span>
                      <HardwareChangeStatusBadge status={ch.status} />
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {ch.companyName || '—'} · Componente: <strong>{ch.componentName}</strong> · Confiança:{' '}
                      <strong className="font-mono">{Math.round(ch.confidenceScore)}%</strong> · Detectado em{' '}
                      {formatDateTime(ch.detectedAtUtc)}
                    </p>
                  </div>

                  {isPending && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openDecision(ch, 'approve')}
                        className="iw-btn-primary px-3 py-1.5 text-xs"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Aprovar
                      </button>
                      <button
                        type="button"
                        onClick={() => openDecision(ch, 'contest')}
                        className="iw-btn-danger px-3 py-1.5 text-xs"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Contestar
                      </button>
                    </div>
                  )}
                </div>

                {/* Diff Antes vs Depois */}
                <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div className="rounded-lg border border-red-200/80 bg-red-50/50 p-3 dark:border-red-900/50 dark:bg-red-950/20">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-red-700 dark:text-red-400">
                      Antes (Inventário Oficial)
                    </p>
                    <p className="mt-1 font-mono text-xs text-slate-800 dark:text-slate-200">
                      {ch.previousValue || 'Ausente / Não registrado'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/50 p-3 dark:border-emerald-900/50 dark:bg-emerald-950/20">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                      Depois (Detectado pelo Agente)
                    </p>
                    <p className="mt-1 font-mono text-xs text-slate-800 dark:text-slate-200">
                      {ch.currentValue || 'Removido / Ausente'}
                    </p>
                  </div>
                </div>

                {ch.decisionNotes && (
                  <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                    <strong>Histórico da decisão:</strong>{' '}
                    {ch.reason ? `${HARDWARE_CHANGE_REASON_LABEL[ch.reason]} — ` : ''}
                    {ch.decisionNotes}{' '}
                    {ch.responsibleName ? `(Responsável: ${ch.responsibleName})` : ''}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Aprovar / Contestar */}
      <Modal
        open={Boolean(decisionItem)}
        onClose={() => setDecisionItem(null)}
        title={decisionAction === 'approve' ? 'Aprovar Alteração de Hardware' : 'Contestar Alteração de Hardware'}
        subtitle={
          decisionItem
            ? `${decisionItem.deviceName} · ${decisionItem.componentName} — Toda decisão é preservada em trilha imutável.`
            : undefined
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!description.trim() || !responsible.trim()) {
              setErrorMsg('Motivo, descrição detalhada e responsável são obrigatórios.');
              return;
            }
            decisionMutation.mutate();
          }}
          className="space-y-4"
        >
          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              {errorMsg}
            </div>
          )}

          <div>
            <label className="iw-label">Motivo Classificado *</label>
            <select
              required
              value={reason}
              onChange={(e) => setReason(e.target.value as HardwareChangeReason)}
              className="iw-input"
            >
              {(Object.keys(HARDWARE_CHANGE_REASON_LABEL) as HardwareChangeReason[]).map((r) => (
                <option key={r} value={r}>
                  {HARDWARE_CHANGE_REASON_LABEL[r]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="iw-label">Responsável pela Decisão *</label>
            <input
              required
              className="iw-input"
              placeholder="Nome completo do responsável técnico"
              value={responsible}
              onChange={(e) => setResponsible(e.target.value)}
            />
          </div>

          <div>
            <label className="iw-label">Descrição Detalhada / Justificativa *</label>
            <textarea
              required
              rows={4}
              className="iw-input"
              placeholder="Descreva o chamado, ordem de serviço ou contexto da auditoria..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setDecisionItem(null)} className="iw-btn-secondary">
              Cancelar
            </button>
            <button
              type="submit"
              disabled={decisionMutation.isPending}
              className={decisionAction === 'approve' ? 'iw-btn-primary' : 'iw-btn-danger'}
            >
              {decisionMutation.isPending
                ? 'Registrando...'
                : decisionAction === 'approve'
                  ? 'Confirmar Aprovação'
                  : 'Confirmar Contestação'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
