import { useEffect, useMemo, useState } from 'react';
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
import {
  CompanySelectorGrid,
  HierarchyBreadcrumb,
  type CompanyCardItem,
} from '@/components/hierarchy/CompanySelectorGrid';
import type {
  Company,
  DeviceSummary,
  HardwareChangeItem,
  HardwareChangeReason,
  HardwareChangeType,
  HardwareComponentCategory,
  PagedResult,
} from '@/types/api';

const PENDING_STATUSES = ['Detected', 'AwaitingConfirmation', 'AwaitingAnalysis', 'Investigating'];

function formatConfidence(score: number | undefined): number {
  if (score == null || Number.isNaN(score)) return 0;
  return score <= 1 ? Math.round(score * 100) : Math.round(score);
}

export function ChangesPage() {
  const { user, selectedCompanyId } = useAuth();
  const queryClient = useQueryClient();

  // Navegação hierárquica: Nível 1 (Empresas) → Nível 2 (Alterações da Empresa)
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [decisionItem, setDecisionItem] = useState<HardwareChangeItem | null>(null);
  const [decisionAction, setDecisionAction] = useState<'approve' | 'contest'>('approve');
  const [reason, setReason] = useState<HardwareChangeReason>('Upgrade');
  const [justification, setJustification] = useState('');
  const [responsiblePerson, setResponsiblePerson] = useState(user?.fullName || '');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setActiveCompanyId(user?.scopedCompanyId || selectedCompanyId || null);
  }, [selectedCompanyId, user?.scopedCompanyId]);

  const companiesQuery = useQuery({
    queryKey: ['companies', 'changes-hierarchy'],
    queryFn: async () => {
      const res = await api.get<PagedResult<Company> | Company[]>('/api/v1/companies');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    staleTime: 60_000,
  });

  const devicesQuery = useQuery({
    queryKey: ['devices', 'changes-lookup', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<PagedResult<DeviceSummary> | DeviceSummary[]>('/api/v1/devices', {
        companyId: selectedCompanyId || undefined,
        pageSize: 500,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    staleTime: 30_000,
  });

  const changesQuery = useQuery({
    queryKey: ['changes', statusFilter, selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<HardwareChangeItem[] | { items: HardwareChangeItem[] }>(
        '/api/v1/changes',
        {
          status: statusFilter || undefined,
          companyId: selectedCompanyId || undefined,
        }
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  const decisionMutation = useMutation({
    mutationFn: () =>
      api.post(`/api/v1/changes/${decisionItem!.id}/${decisionAction}`, {
        reason,
        justification: justification.trim(),
        responsiblePerson: responsiblePerson.trim(),
        expectedVersion: decisionItem!.version ?? 1,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['changes'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      setDecisionItem(null);
      setJustification('');
      setErrorMsg(null);
    },
    onError: (err) => setErrorMsg(err instanceof ApiError ? err.message : 'Erro ao registrar decisão.'),
  });

  const openDecision = (item: HardwareChangeItem, action: 'approve' | 'contest') => {
    setDecisionItem(item);
    setDecisionAction(action);
    setReason(action === 'contest' ? 'UnauthorizedChange' : 'Upgrade');
    setJustification('');
    setResponsiblePerson(user?.fullName || '');
    setErrorMsg(null);
  };

  const companies = useMemo(() => {
    const all = companiesQuery.data ?? [];
    const scopeId = user?.scopedCompanyId || selectedCompanyId;
    return scopeId ? all.filter((c) => c.id === scopeId) : all;
  }, [companiesQuery.data, selectedCompanyId, user?.scopedCompanyId]);

  const allDevices = devicesQuery.data ?? [];
  const allChanges = changesQuery.data ?? [];

  const deviceCompanyMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of allDevices) {
      map.set(d.id, d.companyId);
    }
    return map;
  }, [allDevices]);

  const companyNameToId = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of companies) {
      map.set(c.name.toLowerCase(), c.id);
    }
    return map;
  }, [companies]);

  const resolveChangeCompanyId = (ch: HardwareChangeItem): string | undefined => {
    const byDevice = deviceCompanyMap.get(ch.deviceId);
    if (byDevice) return byDevice;
    if (ch.companyName) return companyNameToId.get(ch.companyName.toLowerCase());
    return undefined;
  };

  const companyCards = useMemo<CompanyCardItem[]>(() => {
    const devicesByCompany = new Map<string, number>();
    for (const d of allDevices) {
      devicesByCompany.set(d.companyId, (devicesByCompany.get(d.companyId) ?? 0) + 1);
    }

    const totalByCompany = new Map<string, number>();
    const pendingByCompany = new Map<string, number>();
    for (const ch of allChanges) {
      const cid = resolveChangeCompanyId(ch);
      if (!cid) continue;
      totalByCompany.set(cid, (totalByCompany.get(cid) ?? 0) + 1);
      if (PENDING_STATUSES.includes(ch.status)) {
        pendingByCompany.set(cid, (pendingByCompany.get(cid) ?? 0) + 1);
      }
    }

    return companies.map((company) => {
      const deviceCount = devicesByCompany.get(company.id) ?? 0;
      const total = totalByCompany.get(company.id) ?? 0;
      const pending = pendingByCompany.get(company.id) ?? 0;

      return {
        id: company.id,
        name: company.name,
        legalName: company.legalName,
        taxId: company.taxId,
        metrics: [
          { label: 'Equipamentos', value: deviceCount, tone: 'default' },
          { label: 'Pendentes', value: pending, tone: pending > 0 ? 'warning' : 'muted' },
          { label: 'Total', value: total, tone: total > 0 ? 'default' : 'muted' },
        ],
        footerHint:
          pending > 0
            ? `${pending} alteração(ões) aguardando análise`
            : total > 0
              ? 'Todas as alterações revisadas'
              : 'Nenhuma alteração registrada',
      };
    });
  }, [companies, allDevices, allChanges, deviceCompanyMap, companyNameToId]);

  const activeCompany = useMemo(
    () => companies.find((c) => c.id === activeCompanyId) ?? null,
    [companies, activeCompanyId]
  );

  const changes = useMemo(() => {
    if (!activeCompanyId) return [];
    return allChanges.filter((ch) => resolveChangeCompanyId(ch) === activeCompanyId);
  }, [allChanges, activeCompanyId, deviceCompanyMap, companyNameToId]);

  const isLoading = companiesQuery.isLoading || devicesQuery.isLoading || changesQuery.isLoading;
  const isError = companiesQuery.isError || devicesQuery.isError || changesQuery.isError;
  const firstError = companiesQuery.error || devicesQuery.error || changesQuery.error;

  if (isLoading) return <LoadingState message="Carregando alterações de hardware..." />;
  if (isError) {
    return (
      <ErrorState
        error={firstError}
        onRetry={() => {
          void companiesQuery.refetch();
          void devicesQuery.refetch();
          void changesQuery.refetch();
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Alterações de Hardware
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Auditoria de mudanças físicas detectadas com análise Antes vs Depois, índice de confiança e justificativa obrigatória.
        </p>
      </div>

      {/* Nível 1: Grade de Cards por Empresa */}
      {!activeCompanyId ? (
        <CompanySelectorGrid
          companies={companyCards}
          onSelectCompany={(companyId) => setActiveCompanyId(companyId)}
          emptyTitle="Nenhuma empresa encontrada"
          emptyDescription="Cadastre uma empresa para acompanhar alterações de hardware detectadas."
        />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <HierarchyBreadcrumb
              crumbs={[
                {
                  label: 'Empresas',
                  onClick: () => setActiveCompanyId(null),
                },
                {
                  label: activeCompany?.name ?? 'Empresa selecionada',
                },
              ]}
              onBack={() => setActiveCompanyId(null)}
              backLabel="Voltar para Empresas"
            />

            <select
              aria-label="Filtrar por status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="iw-input w-auto min-w-[200px]"
            >
              <option value="">Todos os status</option>
              <option value="Detected">Detectadas</option>
              <option value="AwaitingConfirmation">Aguardando Confirmação</option>
              <option value="AwaitingAnalysis">Aguardando Análise</option>
              <option value="Investigating">Em Investigação</option>
              <option value="Approved">Aprovadas</option>
              <option value="Contested">Contestadas</option>
              <option value="Resolved">Resolvidas</option>
            </select>
          </div>

          {changes.length === 0 ? (
            <EmptyState
              title="Nenhuma alteração de hardware na fila"
              description="Quando o motor de detecção confirmar alterações de memória, disco, CPU, placa-mãe ou seriais para esta empresa, elas aparecerão aqui."
              icon={<GitCompareArrows className="h-6 w-6" />}
            />
          ) : (
            <div className="space-y-4">
              {changes.map((ch) => {
                const isPending = PENDING_STATUSES.includes(ch.status);
                const deviceLabel = ch.deviceHostname || ch.deviceName || ch.deviceId;
                const items = ch.items ?? [];

                return (
                  <div key={ch.id} className="iw-card p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                            {deviceLabel}
                          </span>
                          <HardwareChangeStatusBadge status={ch.status} />
                          {ch.confirmationCount != null && ch.requiredConfirmations != null && (
                            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              Confirmações: {ch.confirmationCount}/{ch.requiredConfirmations}
                            </span>
                          )}
                        </div>
                        {ch.summary && (
                          <p className="mt-1 text-sm font-medium text-slate-800 dark:text-slate-200">
                            {ch.summary}
                          </p>
                        )}
                        <p className="mt-1 text-xs text-slate-500">
                          Confiança: <strong className="font-mono">{formatConfidence(ch.confidenceScore)}%</strong> · Detectado em{' '}
                          {formatDateTime(ch.detectedAtUtc)}
                          {ch.version ? ` · Versão #${ch.version}` : ''}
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

                    {/* Items Diff List */}
                    {items.length > 0 ? (
                      <div className="mt-4 space-y-3">
                        {items.map((item) => {
                          const beforeText = item.oldSummary || item.previousValueJson || 'Ausente / Não registrado';
                          const afterText = item.newSummary || item.newValueJson || 'Removido / Ausente';
                          const typeLabel =
                            HARDWARE_CHANGE_TYPE_LABEL[item.changeType as HardwareChangeType] || item.changeType;
                          const catLabel =
                            item.category
                              ? COMPONENT_CATEGORY_LABEL[item.category as HardwareComponentCategory] || item.category
                              : null;

                          return (
                            <div
                              key={item.id}
                              className="rounded-lg border border-slate-200 bg-slate-50/40 p-3 dark:border-slate-800 dark:bg-slate-900/40"
                            >
                              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                                {catLabel && (
                                  <span className="rounded bg-slate-200/70 px-2 py-0.5 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                    {catLabel}
                                  </span>
                                )}
                                <span className="font-semibold text-brand-600 dark:text-brand-400">{typeLabel}</span>
                                <span className="font-mono text-slate-700 dark:text-slate-300">
                                  {item.componentName || item.componentKey}
                                </span>
                                {item.componentKey && item.componentName && (
                                  <span className="font-mono text-[11px] text-slate-400">({item.componentKey})</span>
                                )}
                              </div>
                              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                                <div className="rounded-lg border border-red-200/80 bg-red-50/50 p-2.5 dark:border-red-900/50 dark:bg-red-950/20">
                                  <p className="text-[11px] font-semibold uppercase tracking-wide text-red-700 dark:text-red-400">
                                    Antes (Inventário Oficial)
                                  </p>
                                  <p className="mt-1 break-all font-mono text-xs text-slate-800 dark:text-slate-200">
                                    {beforeText}
                                  </p>
                                </div>
                                <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/50 p-2.5 dark:border-emerald-900/50 dark:bg-emerald-950/20">
                                  <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                                    Depois (Detectado pelo Agente)
                                  </p>
                                  <p className="mt-1 break-all font-mono text-xs text-slate-800 dark:text-slate-200">
                                    {afterText}
                                  </p>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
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
                    )}

                    {(ch.justification || ch.decisionNotes) && (
                      <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                        <strong>Histórico da decisão:</strong>{' '}
                        {ch.reason ? `${HARDWARE_CHANGE_REASON_LABEL[ch.reason] || ch.reason} — ` : ''}
                        {ch.justification || ch.decisionNotes}{' '}
                        {(ch.responsiblePerson || ch.responsibleName)
                          ? `(Responsável: ${ch.responsiblePerson || ch.responsibleName})`
                          : ''}
                        {ch.reviewedByName ? ` · Revisado por ${ch.reviewedByName}` : ''}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Modal Aprovar / Contestar */}
      <Modal
        open={Boolean(decisionItem)}
        onClose={() => setDecisionItem(null)}
        title={decisionAction === 'approve' ? 'Aprovar Alteração de Hardware' : 'Contestar Alteração de Hardware'}
        subtitle={
          decisionItem
            ? `${decisionItem.deviceHostname || decisionItem.deviceName || decisionItem.deviceId} — Toda decisão é preservada em trilha imutável.`
            : undefined
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (justification.trim().length < 5 || responsiblePerson.trim().length < 2) {
              setErrorMsg('Informe uma justificativa com ao menos 5 caracteres e o nome do responsável.');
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
              minLength={2}
              className="iw-input"
              placeholder="Nome completo do responsável técnico"
              value={responsiblePerson}
              onChange={(e) => setResponsiblePerson(e.target.value)}
            />
          </div>

          <div>
            <label className="iw-label">Justificativa Detalhada *</label>
            <textarea
              required
              minLength={5}
              rows={4}
              className="iw-input"
              placeholder="Descreva o chamado, ordem de serviço ou contexto da auditoria (mínimo 5 caracteres)..."
              value={justification}
              onChange={(e) => setJustification(e.target.value)}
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
