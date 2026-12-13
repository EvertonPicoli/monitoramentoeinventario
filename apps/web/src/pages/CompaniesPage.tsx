import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Building2, Check, Copy, KeyRound, Plus, Terminal } from 'lucide-react';
import { api, ApiError, getApiBaseUrl } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { Modal } from '@/components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { Company, EnrollmentTokenResponse } from '@/types/api';

const companySchema = z.object({
  name: z.string().min(2, 'Informe o nome da empresa.'),
  legalName: z.string().optional(),
  taxId: z.string().optional(),
  contactEmail: z.string().email('E-mail inválido.').optional().or(z.literal('')),
  contactPhone: z.string().optional(),
});

type CompanyFormValues = z.infer<typeof companySchema>;

export function CompaniesPage() {
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [tokenModalCompany, setTokenModalCompany] = useState<Company | null>(null);
  const [generatedToken, setGeneratedToken] = useState<EnrollmentTokenResponse | null>(null);
  const [copiedField, setCopiedField] = useState<'token' | 'cmd' | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [expiresInHours, setExpiresInHours] = useState(24);
  const [maxUses, setMaxUses] = useState(10);
  const [tokenSiteId, setTokenSiteId] = useState('');
  const [tokenDescription, setTokenDescription] = useState('');

  const companiesQuery = useQuery({
    queryKey: ['companies'],
    queryFn: async () => {
      const res = await api.get<Company[] | { items: Company[] }>('/api/v1/companies');
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  const companySitesQuery = useQuery({
    queryKey: ['company-sites', tokenModalCompany?.id],
    queryFn: async () => {
      const res = await api.get<Array<{ id: string; name: string }>>(
        `/api/v1/companies/${tokenModalCompany!.id}/sites`
      );
      return Array.isArray(res) ? res : [];
    },
    enabled: Boolean(tokenModalCompany?.id),
  });

  const form = useForm<CompanyFormValues>({
    resolver: zodResolver(companySchema),
    defaultValues: { name: '', legalName: '', taxId: '', contactEmail: '', contactPhone: '' },
  });

  const createMutation = useMutation({
    mutationFn: (payload: CompanyFormValues) =>
      api.post<Company>('/api/v1/companies', {
        name: payload.name,
        legalName: payload.legalName || undefined,
        taxId: payload.taxId || undefined,
        contactEmail: payload.contactEmail || undefined,
        contactPhone: payload.contactPhone || undefined,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['companies'] });
      form.reset();
      setFormError(null);
      setCreateOpen(false);
    },
    onError: (err) => {
      setFormError(err instanceof ApiError ? err.message : 'Erro ao cadastrar empresa.');
    },
  });

  const generateTokenMutation = useMutation({
    mutationFn: (companyId: string) =>
      api.post<EnrollmentTokenResponse>(`/api/v1/companies/${companyId}/enrollment-tokens`, {
        siteId: tokenSiteId || null,
        description: tokenDescription.trim() || undefined,
        expiresInMinutes: Math.max(5, Math.min(43200, Math.round(expiresInHours * 60))),
        maxUses,
      }),
    onSuccess: (data) => {
      setGeneratedToken(data);
      setFormError(null);
    },
    onError: (err) => {
      setFormError(err instanceof ApiError ? err.message : 'Erro ao gerar token de cadastramento.');
    },
  });

  const copyText = async (text: string, field: 'token' | 'cmd') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // ignora erro de clipboard
    }
  };

  const serverUrl = getApiBaseUrl() || window.location.origin;
  const plainTokenValue = generatedToken?.plainToken || generatedToken?.token || '';
  const powershellCommand = generatedToken
    ? generatedToken.installCommand ||
      `msiexec /i InfraWatch.Agent.msi /qn SERVER_URL="${serverUrl}" ENROLLMENT_TOKEN="${plainTokenValue}"`
    : '';

  if (companiesQuery.isLoading) return <LoadingState message="Carregando empresas..." />;
  if (companiesQuery.isError) {
    return <ErrorState error={companiesQuery.error} onRetry={() => void companiesQuery.refetch()} />;
  }

  const companies = companiesQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Empresas (Multi-Tenant)
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Gerencie organizações clientes e emita tokens temporários para pareamento de agentes Windows.
          </p>
        </div>
        <button type="button" onClick={() => setCreateOpen(true)} className="iw-btn-primary">
          <Plus className="h-4 w-4" />
          Nova Empresa
        </button>
      </div>

      {companies.length === 0 ? (
        <EmptyState
          title="Nenhuma empresa cadastrada"
          description="Cadastre a primeira empresa para organizar unidades, equipamentos e gerar tokens de instalação do agente."
          icon={<Building2 className="h-6 w-6" />}
          action={
            <button type="button" onClick={() => setCreateOpen(true)} className="iw-btn-primary">
              <Plus className="h-4 w-4" />
              Cadastrar Primeira Empresa
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {companies.map((company) => (
            <div key={company.id} className="iw-card flex flex-col justify-between p-5">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-400">
                      <Building2 className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="font-semibold text-slate-900 dark:text-white">{company.name}</h3>
                      {company.legalName && (
                        <p className="text-xs text-slate-500 dark:text-slate-400">{company.legalName}</p>
                      )}
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      company.isActive
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {company.isActive ? 'Ativa' : 'Inativa'}
                  </span>
                </div>

                <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-xs dark:border-slate-800">
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Documento / CNPJ</dt>
                    <dd className="mt-0.5 font-mono font-medium text-slate-800 dark:text-slate-200">
                      {company.taxId || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Setores</dt>
                    <dd className="mt-0.5 text-sm font-semibold text-slate-900 tabular-nums dark:text-white">
                      {company.departmentsCount ?? 0}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Equipamentos</dt>
                    <dd className="mt-0.5 text-sm font-semibold text-slate-900 tabular-nums dark:text-white">
                      {company.devicesCount ?? 0}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Unidades</dt>
                    <dd className="mt-0.5 text-sm font-semibold text-slate-900 tabular-nums dark:text-white">
                      {company.sitesCount ?? 0}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4 dark:border-slate-800">
                <span className="text-[11px] text-slate-400">
                  Criada em {formatDateTime(company.createdAtUtc)}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setTokenModalCompany(company);
                    setGeneratedToken(null);
                    setTokenSiteId('');
                    setTokenDescription('');
                    setFormError(null);
                  }}
                  className="iw-btn-secondary px-3 py-1.5 text-xs"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Token de Agente
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal Nova Empresa */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Cadastrar Nova Empresa"
        subtitle="Cada empresa opera em isolamento multi-tenant rigoroso."
      >
        <form
          onSubmit={form.handleSubmit((values) => createMutation.mutate(values))}
          className="space-y-4"
        >
          {formError && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              {formError}
            </div>
          )}
          <div>
            <label className="iw-label">Nome da Empresa</label>
            <input className="iw-input" placeholder="Ex.: Innova Tecnologia" {...form.register('name')} />
            {form.formState.errors.name && (
              <p className="mt-1 text-xs text-red-600">{form.formState.errors.name.message}</p>
            )}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="iw-label">Razão Social</label>
              <input className="iw-input" placeholder="Innova Tecnologia S.A." {...form.register('legalName')} />
            </div>
            <div>
              <label className="iw-label">CNPJ</label>
              <input className="iw-input font-mono" placeholder="00.000.000/0001-00" {...form.register('taxId')} />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="iw-label">E-mail de Contato</label>
              <input className="iw-input" type="email" placeholder="ti@empresa.com.br" {...form.register('contactEmail')} />
            </div>
            <div>
              <label className="iw-label">Telefone</label>
              <input className="iw-input" placeholder="(11) 99999-0000" {...form.register('contactPhone')} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="iw-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={createMutation.isPending} className="iw-btn-primary">
              {createMutation.isPending ? 'Salvando...' : 'Cadastrar Empresa'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Token Temporário de Cadastramento */}
      <Modal
        open={Boolean(tokenModalCompany)}
        onClose={() => {
          setTokenModalCompany(null);
          setGeneratedToken(null);
        }}
        size="lg"
        title="Token Temporário de Cadastramento de Agente"
        subtitle={
          tokenModalCompany
            ? `Empresa: ${tokenModalCompany.name} — O token completo é exibido apenas uma única vez.`
            : undefined
        }
      >
        {!generatedToken ? (
          <div className="space-y-4">
            {formError && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                {formError}
              </div>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="iw-label">Unidade (opcional)</label>
                <select
                  value={tokenSiteId}
                  onChange={(e) => setTokenSiteId(e.target.value)}
                  className="iw-input"
                >
                  <option value="">Sem vínculo específico</option>
                  {(companySitesQuery.data ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="iw-label">Descrição (opcional)</label>
                <input
                  type="text"
                  placeholder="Ex.: Lote Notebooks Financeiro"
                  value={tokenDescription}
                  onChange={(e) => setTokenDescription(e.target.value)}
                  className="iw-input"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="iw-label">Validade (horas)</label>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={expiresInHours}
                  onChange={(e) => setExpiresInHours(Number(e.target.value))}
                  className="iw-input"
                />
              </div>
              <div>
                <label className="iw-label">Limite de usos</label>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={maxUses}
                  onChange={(e) => setMaxUses(Number(e.target.value))}
                  className="iw-input"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTokenModalCompany(null)}
                className="iw-btn-secondary"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={generateTokenMutation.isPending || !tokenModalCompany}
                onClick={() => tokenModalCompany && generateTokenMutation.mutate(tokenModalCompany.id)}
                className="iw-btn-primary"
              >
                <KeyRound className="h-4 w-4" />
                {generateTokenMutation.isPending ? 'Gerando...' : 'Gerar Token Seguro'}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              <strong>Atenção:</strong> Copie e guarde este token agora. Por segurança, ele não será exibido novamente após fechar esta janela. Expira em{' '}
              <strong>{formatDateTime(generatedToken.expiresAtUtc)}</strong>.
            </div>

            <div>
              <label className="iw-label">Token de Cadastramento</label>
              <div className="flex items-center gap-2">
                <code className="flex-1 overflow-x-auto rounded-lg border border-slate-200 bg-slate-100 px-3 py-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
                  {plainTokenValue}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText(plainTokenValue, 'token')}
                  className="iw-btn-secondary shrink-0"
                >
                  {copiedField === 'token' ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                  {copiedField === 'token' ? 'Copiado' : 'Copiar'}
                </button>
              </div>
            </div>

            <div>
              <label className="iw-label flex items-center gap-1.5">
                <Terminal className="h-3.5 w-3.5" />
                Comando PowerShell / Instalação Silenciosa Windows
              </label>
              <div className="relative">
                <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-4 font-mono text-xs text-emerald-300">
                  {powershellCommand}
                </pre>
                <button
                  type="button"
                  onClick={() => void copyText(powershellCommand, 'cmd')}
                  className="mt-2 iw-btn-secondary text-xs"
                >
                  {copiedField === 'cmd' ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                  {copiedField === 'cmd' ? 'Comando copiado!' : 'Copiar comando PowerShell'}
                </button>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setTokenModalCompany(null);
                  setGeneratedToken(null);
                }}
                className="iw-btn-primary"
              >
                Concluir
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
