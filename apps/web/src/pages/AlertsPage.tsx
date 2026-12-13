import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, Check, CheckCircle2, Plus, SlidersHorizontal } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { formatRelativeTime, SENSOR_CATEGORY_LABEL } from '@/lib/format';
import { AlertSeverityBadge, AlertStatusBadge } from '@/components/ui/StatusBadge';
import { Modal } from '@/components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { AlertItem, AlertRuleItem, AlertSeverity, SensorCategory } from '@/types/api';

export function AlertsPage() {
  const { selectedCompanyId } = useAuth();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<'alerts' | 'rules'>('alerts');
  const [statusFilter, setStatusFilter] = useState('Open');
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [ruleForm, setRuleForm] = useState({
    name: '',
    description: '',
    sensorCategory: 'Cpu' as SensorCategory,
    metricKey: 'cpu.load.total',
    operator: '>',
    threshold: 90,
    durationSeconds: 300,
    severity: 'Warning' as AlertSeverity,
  });

  const alertsQuery = useQuery({
    queryKey: ['alerts', selectedCompanyId, statusFilter],
    queryFn: async () => {
      const res = await api.get<AlertItem[] | { items: AlertItem[] }>('/api/v1/alerts', {
        companyId: selectedCompanyId || undefined,
        status: statusFilter || undefined,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    refetchInterval: 20_000,
  });

  const rulesQuery = useQuery({
    queryKey: ['alert-rules', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<AlertRuleItem[] | { items: AlertRuleItem[] }>('/api/v1/alert-rules', {
        companyId: selectedCompanyId || undefined,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: tab === 'rules',
  });

  const alertActionMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'acknowledge' | 'resolve' | 'silence' }) =>
      api.post(`/api/v1/alerts/${id}/${action}`, action === 'silence' ? { minutes: 60 } : undefined),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alerts'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  const createRuleMutation = useMutation({
    mutationFn: () =>
      api.post('/api/v1/alert-rules', {
        ...ruleForm,
        companyId: selectedCompanyId || null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alert-rules'] });
      setRuleModalOpen(false);
      setErrorMsg(null);
    },
    onError: (err) => setErrorMsg(err instanceof ApiError ? err.message : 'Erro ao criar regra de alerta.'),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Alertas &amp; Regras
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Acompanhamento de incidentes operacionais, reconhecimento, resolução, silenciamento e motor de regras.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setTab('alerts')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
                tab === 'alerts' ? 'bg-brand-600 text-white' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Bell className="h-3.5 w-3.5" />
              Alertas
            </button>
            <button
              type="button"
              onClick={() => setTab('rules')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
                tab === 'rules' ? 'bg-brand-600 text-white' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Regras
            </button>
          </div>
          <button type="button" onClick={() => setRuleModalOpen(true)} className="iw-btn-primary text-xs">
            <Plus className="h-4 w-4" />
            Nova Regra
          </button>
        </div>
      </div>

      {tab === 'alerts' ? (
        <>
          <div className="flex items-center gap-3">
            <select
              aria-label="Filtrar status de alerta"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="iw-input w-auto min-w-[180px]"
            >
              <option value="">Todos os status</option>
              <option value="Open">Abertos</option>
              <option value="Acknowledged">Reconhecidos</option>
              <option value="Silenced">Silenciados</option>
              <option value="Resolved">Resolvidos</option>
            </select>
          </div>

          {alertsQuery.isLoading ? (
            <LoadingState message="Carregando alertas..." />
          ) : alertsQuery.isError ? (
            <ErrorState error={alertsQuery.error} onRetry={() => void alertsQuery.refetch()} />
          ) : (alertsQuery.data?.length ?? 0) === 0 ? (
            <EmptyState
              title="Nenhum alerta neste filtro"
              description="O parque está sem alertas pendentes para os critérios selecionados."
              icon={<Bell className="h-6 w-6" />}
            />
          ) : (
            <div className="iw-card overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
                  <tr>
                    <th className="px-4 py-3">Alerta</th>
                    <th className="px-4 py-3">Equipamento</th>
                    <th className="px-4 py-3">Severidade</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Disparado</th>
                    <th className="px-4 py-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {alertsQuery.data!.map((alert) => (
                    <tr key={alert.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900 dark:text-white">{alert.title}</p>
                        <p className="text-xs text-slate-500">{alert.message}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">{alert.deviceName || '—'}</td>
                      <td className="px-4 py-3"><AlertSeverityBadge severity={alert.severity} /></td>
                      <td className="px-4 py-3"><AlertStatusBadge status={alert.status} /></td>
                      <td className="px-4 py-3 text-xs text-slate-500">{formatRelativeTime(alert.triggeredAtUtc)}</td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1.5">
                          {alert.status === 'Open' && (
                            <button
                              type="button"
                              onClick={() => alertActionMutation.mutate({ id: alert.id, action: 'acknowledge' })}
                              className="iw-btn-secondary px-2 py-1 text-xs"
                              title="Reconhecer"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {alert.status !== 'Resolved' && (
                            <>
                              <button
                                type="button"
                                onClick={() => alertActionMutation.mutate({ id: alert.id, action: 'silence' })}
                                className="iw-btn-secondary px-2 py-1 text-xs"
                                title="Silenciar por 1h"
                              >
                                <BellOff className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => alertActionMutation.mutate({ id: alert.id, action: 'resolve' })}
                                className="iw-btn-primary px-2.5 py-1 text-xs"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Resolver
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : rulesQuery.isLoading ? (
        <LoadingState message="Carregando regras de alerta..." />
      ) : rulesQuery.isError ? (
        <ErrorState error={rulesQuery.error} onRetry={() => void rulesQuery.refetch()} />
      ) : (rulesQuery.data?.length ?? 0) === 0 ? (
        <EmptyState
          title="Nenhuma regra configurada"
          description="Crie regras para temperatura, uso de CPU/RAM, espaço em disco, SMART ou offline."
          action={
            <button type="button" onClick={() => setRuleModalOpen(true)} className="iw-btn-primary">
              <Plus className="h-4 w-4" />
              Criar Primeira Regra
            </button>
          }
        />
      ) : (
        <div className="iw-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Regra</th>
                <th className="px-4 py-3">Categoria / Métrica</th>
                <th className="px-4 py-3">Condição</th>
                <th className="px-4 py-3">Severidade</th>
                <th className="px-4 py-3">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {rulesQuery.data!.map((rule) => (
                <tr key={rule.id}>
                  <td className="px-4 py-3">
                    <p className="font-medium">{rule.name}</p>
                    {rule.description && <p className="text-xs text-slate-500">{rule.description}</p>}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {SENSOR_CATEGORY_LABEL[rule.sensorCategory] || rule.sensorCategory} ·{' '}
                    <span className="font-mono">{rule.metricKey}</span>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">
                    {rule.operator} {rule.threshold} por {rule.durationSeconds}s
                  </td>
                  <td className="px-4 py-3"><AlertSeverityBadge severity={rule.severity} /></td>
                  <td className="px-4 py-3 text-xs font-medium">
                    {rule.isEnabled ? 'Ativa' : 'Desativada'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal Nova Regra */}
      <Modal open={ruleModalOpen} onClose={() => setRuleModalOpen(false)} title="Nova Regra de Alerta">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createRuleMutation.mutate();
          }}
          className="space-y-4"
        >
          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              {errorMsg}
            </div>
          )}
          <div>
            <label className="iw-label">Nome da Regra</label>
            <input
              required
              className="iw-input"
              placeholder="Ex.: CPU acima de 90% por 5 minutos"
              value={ruleForm.name}
              onChange={(e) => setRuleForm((f) => ({ ...f, name: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="iw-label">Categoria</label>
              <select
                value={ruleForm.sensorCategory}
                onChange={(e) => setRuleForm((f) => ({ ...f, sensorCategory: e.target.value as SensorCategory }))}
                className="iw-input"
              >
                {(Object.keys(SENSOR_CATEGORY_LABEL) as SensorCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {SENSOR_CATEGORY_LABEL[cat]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="iw-label">Severidade</label>
              <select
                value={ruleForm.severity}
                onChange={(e) => setRuleForm((f) => ({ ...f, severity: e.target.value as AlertSeverity }))}
                className="iw-input"
              >
                <option value="Info">Informação</option>
                <option value="Attention">Atenção</option>
                <option value="Warning">Alerta</option>
                <option value="Critical">Crítico</option>
              </select>
            </div>
          </div>
          <div>
            <label className="iw-label">Chave da Métrica</label>
            <input
              required
              className="iw-input font-mono"
              value={ruleForm.metricKey}
              onChange={(e) => setRuleForm((f) => ({ ...f, metricKey: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="iw-label">Operador</label>
              <select
                value={ruleForm.operator}
                onChange={(e) => setRuleForm((f) => ({ ...f, operator: e.target.value }))}
                className="iw-input font-mono"
              >
                <option value=">">&gt;</option>
                <option value=">=">&gt;=</option>
                <option value="<">&lt;</option>
                <option value="<=">&lt;=</option>
                <option value="==">==</option>
              </select>
            </div>
            <div>
              <label className="iw-label">Limite</label>
              <input
                type="number"
                required
                className="iw-input font-mono"
                value={ruleForm.threshold}
                onChange={(e) => setRuleForm((f) => ({ ...f, threshold: Number(e.target.value) }))}
              />
            </div>
            <div>
              <label className="iw-label">Duração (s)</label>
              <input
                type="number"
                required
                min={0}
                className="iw-input font-mono"
                value={ruleForm.durationSeconds}
                onChange={(e) => setRuleForm((f) => ({ ...f, durationSeconds: Number(e.target.value) }))}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setRuleModalOpen(false)} className="iw-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={createRuleMutation.isPending} className="iw-btn-primary">
              {createRuleMutation.isPending ? 'Criando...' : 'Criar Regra'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
