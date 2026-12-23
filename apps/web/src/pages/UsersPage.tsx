import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Plus, Users } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { Modal } from '@/components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { Company, UserItem } from '@/types/api';

const ROLES = [
  { value: 'CLIENT_PORTAL', label: 'Portal do Cliente (Empresa)' },
  { value: 'SUPER_ADMIN', label: 'Superadministrador' },
  { value: 'COMPANY_ADMIN', label: 'Administrador da Empresa' },
  { value: 'IT_MANAGER', label: 'Gestor de TI' },
  { value: 'TECHNICIAN', label: 'Técnico / Operador' },
  { value: 'ASSET_MANAGER', label: 'Gestor Patrimonial' },
  { value: 'AUDITOR', label: 'Auditor' },
  { value: 'VIEWER', label: 'Somente Leitura' },
];

export function UsersPage() {
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    password: '',
    roleCode: 'TECHNICIAN',
    companyId: '',
  });

  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: async () => {
      const res = await api.get<UserItem[] | { items: UserItem[] }>('/api/v1/users');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    refetchInterval: 15_000,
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
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        password: form.password,
        roleCode: form.roleCode,
        companyId: form.companyId || null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      setModalOpen(false);
      setForm({ fullName: '', email: '', password: '', roleCode: 'TECHNICIAN', companyId: '' });
      setErrorMsg(null);
    },
    onError: (err) => setErrorMsg(err instanceof ApiError ? err.message : 'Erro ao criar usuário.'),
  });

  if (usersQuery.isLoading) return <LoadingState message="Carregando usuários..." />;
  if (usersQuery.isError) return <ErrorState error={usersQuery.error} onRetry={() => void usersQuery.refetch()} />;

  const users = usersQuery.data ?? [];

  const renderRoles = (u: UserItem) => {
    const labelFor = (codeOrName: string) =>
      ROLES.find((r) => r.value === codeOrName)?.label || codeOrName;
    if (Array.isArray(u.roles) && u.roles.length > 0) {
      return u.roles
        .map((r) => (typeof r === 'string' ? labelFor(r) : r.name || labelFor(r.code)))
        .join(', ');
    }
    if (u.isSuperAdmin) return 'Superadministrador';
    return u.role ? labelFor(u.role) : '—';
  };

  const isClientPortalRole = form.roleCode === 'CLIENT_PORTAL';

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
        <button
          type="button"
          onClick={() => {
            setErrorMsg(null);
            setModalOpen(true);
          }}
          className="iw-btn-primary"
        >
          <Plus className="h-4 w-4" />
          Novo Usuário
        </button>
      </div>

      {users.length === 0 ? (
        <EmptyState
          title="Nenhum usuário listado"
          description="Cadastre operadores, auditores e administradores."
          icon={<Users className="h-6 w-6" />}
        />
      ) : (
        <div className="iw-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Nome</th>
                <th className="px-4 py-3">E-mail</th>
                <th className="px-4 py-3">Papéis RBAC</th>
                <th className="px-4 py-3">MFA</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Último Acesso</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {users.map((u) => {
                const isOnline = Boolean((u as UserItem & { isOnline?: boolean }).isOnline);
                return (
                <tr key={u.id}>
                  <td className="px-4 py-2.5 font-medium">
                    <div className="flex items-center gap-2">
                      <span
                        className={`relative inline-flex h-2.5 w-2.5 shrink-0 rounded-full ${
                          isOnline ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
                        }`}
                        title={isOnline ? 'Online (sessão ativa)' : 'Offline'}
                      >
                        {isOnline && (
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                        )}
                      </span>
                      <span>{u.fullName}</span>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs">{u.email}</td>
                  <td className="px-4 py-2.5 text-xs font-semibold">{renderRoles(u)}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">
                    {u.mfaEnabled ? 'Ativo' : 'Desativado'}
                  </td>
                  <td className="px-4 py-2.5 text-xs">
                    {isOnline ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                        Online
                      </span>
                    ) : u.isActive ? (
                      <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                        Offline
                      </span>
                    ) : (
                      <span className="text-slate-400">Inativo</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">
                    {formatDateTime(u.lastLoginAtUtc || u.lastLoginUtc)}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Novo Usuário Corporativo">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (form.password.length < 10) {
              setErrorMsg('A senha inicial deve ter no mínimo 10 caracteres.');
              return;
            }
            if (isClientPortalRole && !form.companyId) {
              setErrorMsg('Selecione a empresa vinculada ao usuário do Portal do Cliente.');
              return;
            }
            createMutation.mutate();
          }}
          className="space-y-4"
        >
          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              {errorMsg}
            </div>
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
            <label className="iw-label">Senha Inicial (mínimo 10 caracteres)</label>
            <input
              required
              type="password"
              minLength={10}
              placeholder="Mínimo 10 caracteres"
              className="iw-input"
              value={form.password}
              onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="iw-label">Papel RBAC</label>
              <select
                value={form.roleCode}
                onChange={(e) => setForm((f) => ({ ...f, roleCode: e.target.value }))}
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
              <label className="iw-label">
                {isClientPortalRole ? (
                  <span>
                    Empresa <span className="text-red-600 dark:text-red-400">*</span>
                  </span>
                ) : (
                  'Empresa (opcional)'
                )}
              </label>
              <select
                required={isClientPortalRole}
                value={form.companyId}
                onChange={(e) => {
                  setErrorMsg(null);
                  setForm((f) => ({ ...f, companyId: e.target.value }));
                }}
                className="iw-input"
              >
                <option value="">
                  {isClientPortalRole ? 'Selecione a empresa...' : 'Acesso Global'}
                </option>
                {(companiesQuery.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {isClientPortalRole && (
            <div className="flex items-start gap-2.5 rounded-lg border border-brand-200 bg-brand-50/70 p-3 text-xs text-brand-900 dark:border-brand-900/70 dark:bg-brand-950/40 dark:text-brand-200">
              <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-brand-600 dark:text-brand-400" />
              <p>
                O usuário verá apenas os equipamentos, inventário, alertas, chamados e relatórios desta empresa, com menu simplificado.
              </p>
            </div>
          )}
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
