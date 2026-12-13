import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Users } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { Modal } from '@/components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { Company, UserItem } from '@/types/api';

const ROLES = [
  { value: 'SuperAdmin', label: 'Superadministrador' },
  { value: 'TenantAdmin', label: 'Administrador da Empresa' },
  { value: 'Operator', label: 'Operador de TI' },
  { value: 'Auditor', label: 'Auditor' },
  { value: 'ReadOnly', label: 'Somente Leitura' },
];

export function UsersPage() {
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    password: '',
    role: 'Operator',
    companyId: '',
  });

  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: async () => {
      const res = await api.get<UserItem[] | { items: UserItem[] }>('/api/v1/users');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  const companiesQuery = useQuery({
    queryKey: ['companies'],
    queryFn: async () => {
      const res = await api.get<Company[] | { items: Company[] }>('/api/v1/companies');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: modalOpen,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.post('/api/v1/users', {
        ...form,
        companyId: form.companyId || null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      setModalOpen(false);
      setForm({ fullName: '', email: '', password: '', role: 'Operator', companyId: '' });
      setErrorMsg(null);
    },
    onError: (err) => setErrorMsg(err instanceof ApiError ? err.message : 'Erro ao criar usuário.'),
  });

  if (usersQuery.isLoading) return <LoadingState message="Carregando usuários..." />;
  if (usersQuery.isError) return <ErrorState error={usersQuery.error} onRetry={() => void usersQuery.refetch()} />;

  const users = usersQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Usuários &amp; Permissões (RBAC)
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Controle de contas corporativas, papéis de acesso e vínculo multi-tenant.
          </p>
        </div>
        <button type="button" onClick={() => setModalOpen(true)} className="iw-btn-primary">
          <Plus className="h-4 w-4" />
          Novo Usuário
        </button>
      </div>

      {users.length === 0 ? (
        <EmptyState title="Nenhum usuário listado" description="Cadastre operadores, auditores e administradores." icon={<Users className="h-6 w-6" />} />
      ) : (
        <div className="iw-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Nome</th>
                <th className="px-4 py-3">E-mail</th>
                <th className="px-4 py-3">Papel</th>
                <th className="px-4 py-3">Empresa</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Último Acesso</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-2.5 font-medium">{u.fullName}</td>
                  <td className="px-4 py-2.5 font-mono text-xs">{u.email}</td>
                  <td className="px-4 py-2.5 text-xs font-semibold">{u.role}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">{u.companyName || 'Global'}</td>
                  <td className="px-4 py-2.5 text-xs">{u.isActive ? 'Ativo' : 'Inativo'}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">{formatDateTime(u.lastLoginUtc)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Novo Usuário Corporativo">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-4"
        >
          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{errorMsg}</div>
          )}
          <div>
            <label className="iw-label">Nome Completo</label>
            <input
              required
              className="iw-input"
              value={form.fullName}
              onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
            />
          </div>
          <div>
            <label className="iw-label">E-mail</label>
            <input
              required
              type="email"
              className="iw-input"
              value={form.email}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
            />
          </div>
          <div>
            <label className="iw-label">Senha Inicial</label>
            <input
              required
              type="password"
              minLength={8}
              className="iw-input"
              value={form.password}
              onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="iw-label">Papel RBAC</label>
              <select
                value={form.role}
                onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}
                className="iw-input"
              >
                {ROLES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="iw-label">Empresa (opcional)</label>
              <select
                value={form.companyId}
                onChange={(e) => setForm((f) => ({ ...f, companyId: e.target.value }))}
                className="iw-input"
              >
                <option value="">Acesso Global</option>
                {(companiesQuery.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="iw-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={createMutation.isPending} className="iw-btn-primary">
              {createMutation.isPending ? 'Criando...' : 'Criar Usuário'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
