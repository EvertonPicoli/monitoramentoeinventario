import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileBarChart2,
  FileText,
  Globe,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  MapPin,
  Network,
  Plus,
  Printer,
  RefreshCw,
  Terminal,
  Unlock,
  Usb,
} from 'lucide-react';
import { api, ApiError, getApiBaseUrl } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { Modal } from '@/components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { Company, Department, EnrollmentTokenResponse, Site } from '@/types/api';

const companySchema = z.object({
  name: z.string().min(2, 'Informe o nome da empresa.'),
  legalName: z.string().optional(),
  taxId: z.string().optional(),
  contactEmail: z.string().email('E-mail inválido.').optional().or(z.literal('')),
  contactPhone: z.string().optional(),
});

type CompanyFormValues = z.infer<typeof companySchema>;

interface SiteBlockPolicy {
  companyId?: string;
  enabled?: boolean;
  isEnabled?: boolean;
  domains?: string[];
  blockedDomains?: string[];
  updatedAtUtc?: string;
}

interface NetworkDiscoveryItem {
  id?: string;
  ipAddress?: string;
  ip?: string;
  hostname?: string;
  deviceType?: string;
  type?: string;
  openPorts?: string | number[];
  macAddress?: string;
  mac?: string;
  isOnline?: boolean;
  status?: string;
  lastSeenAtUtc?: string;
}

interface ExecutiveReportResponse {
  company?: {
    id?: string;
    name?: string;
    legalName?: string;
    taxId?: string;
  };
  summary?: {
    totalDevices?: number;
    onlineDevices?: number;
    offlineDevices?: number;
    averageHealthScore?: number;
    complianceRate?: number;
    compliancePercent?: number;
    alertsLast30Days?: number;
    ticketsLast30Days?: number;
    disksAtRiskCount?: number;
  };
  disksAtRisk?: Array<{
    deviceId?: string;
    hostname?: string;
    drive?: string;
    model?: string;
    status?: string;
    healthScore?: number;
    freePercent?: number;
  }>;
  devices?: Array<{
    id?: string;
    hostname?: string;
    operatingSystem?: string;
    ipAddress?: string;
    isOnline?: boolean;
    healthScore?: number;
    lastSeenAtUtc?: string;
    siteName?: string;
    departmentName?: string;
    userName?: string;
  }>;
}

interface CompanyCardProps {
  company: Company;
  expanded: boolean;
  onToggleExpand: () => void;
  onOpenTokenModal: (company: Company, defaultSiteId?: string) => void;
  onOpenNewSiteModal: (company: Company) => void;
  onOpenNewSectorModal: (company: Company, site: Site) => void;
  onOpenUsbModal: (company: Company) => void;
  onOpenSiteBlockModal: (company: Company) => void;
  onOpenNetworkDiscoveryModal: (company: Company) => void;
  onOpenExecutiveReportModal: (company: Company) => void;
}

function CompanyCard({
  company,
  expanded,
  onToggleExpand,
  onOpenTokenModal,
  onOpenNewSiteModal,
  onOpenNewSectorModal,
  onOpenUsbModal,
  onOpenSiteBlockModal,
  onOpenNetworkDiscoveryModal,
  onOpenExecutiveReportModal,
}: CompanyCardProps) {
  const navigate = useNavigate();
  const sitesQuery = useQuery({
    queryKey: ['company-sites', company.id],
    queryFn: async () => {
      const res = await api.get<Site[] | { items: Site[] }>(
        `/api/v1/companies/${company.id}/sites`
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    staleTime: 30_000,
  });

  const departmentsQuery = useQuery({
    queryKey: ['company-departments', company.id],
    queryFn: async () => {
      const res = await api.get<Department[] | { items: Department[] }>(
        `/api/v1/companies/${company.id}/departments`
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: expanded,
    staleTime: 30_000,
  });

  const sites = sitesQuery.data ?? [];
  const departments = departmentsQuery.data ?? [];
  const sitesCount = sitesQuery.isSuccess ? sites.length : (company.sitesCount ?? 0);
  const departmentsCount = departmentsQuery.isSuccess
    ? departments.length
    : (company.departmentsCount ?? 0);

  const unitsSummaryText = (() => {
    if (sitesQuery.isSuccess) {
      if (sites.length === 0) return 'Nenhuma unidade cadastrada';
      const countLabel = sites.length === 1 ? '1 unidade' : `${sites.length} unidades`;
      const preview = sites
        .slice(0, 3)
        .map((s) => s.name)
        .join(', ');
      const extra = sites.length > 3 ? ` (+${sites.length - 3})` : '';
      return `${countLabel}: ${preview}${extra}`;
    }
    if (sitesCount === 0) return 'Nenhuma unidade cadastrada';
    return sitesCount === 1 ? '1 unidade cadastrada' : `${sitesCount} unidades cadastradas`;
  })();

  const generalDepartments = departments.filter((d) => !d.siteId);

  return (
    <div
      className={`iw-card flex flex-col justify-between p-5 transition-all ${
        expanded ? 'md:col-span-2 xl:col-span-3 ring-1 ring-brand-500/25 dark:ring-brand-400/20' : ''
      }`}
    >
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-400">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-white">{company.name}</h3>
              {company.legalName && (
                <p className="text-xs text-slate-500 dark:text-slate-400">{company.legalName}</p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                company.isActive
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
              }`}
            >
              {company.isActive ? 'Ativa' : 'Inativa'}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                company.usbStorageBlocked
                  ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-900/60'
                  : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
              }`}
              title={
                company.usbStorageBlocked
                  ? 'Pendrives e armazenamento removível bloqueados nesta empresa'
                  : 'Pendrives e armazenamento removível liberados nesta empresa'
              }
            >
              {company.usbStorageBlocked ? (
                <Lock className="h-3 w-3" />
              ) : (
                <Unlock className="h-3 w-3" />
              )}
              {company.usbStorageBlocked ? 'USB Bloqueado' : 'USB Liberado'}
            </span>
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-xs dark:border-slate-800 sm:grid-cols-4">
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Documento / CNPJ</dt>
            <dd className="mt-0.5 font-mono font-medium text-slate-800 dark:text-slate-200">
              {company.taxId || '—'}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Unidades</dt>
            <dd className="mt-0.5 text-sm font-semibold text-slate-900 tabular-nums dark:text-white">
              {sitesCount}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Setores</dt>
            <dd className="mt-0.5 text-sm font-semibold text-slate-900 tabular-nums dark:text-white">
              {departmentsCount}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Equipamentos</dt>
            <dd className="mt-0.5 text-sm font-semibold text-slate-900 tabular-nums dark:text-white">
              {company.devicesCount ?? 0}
            </dd>
          </div>
        </dl>

        {/* Resumo de Unidades (Matriz / Filiais) */}
        <div
          className="mt-3.5 flex items-center gap-2 rounded-lg border border-slate-100 bg-slate-50/80 px-3 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300"
          title={unitsSummaryText}
        >
          <MapPin className="h-3.5 w-3.5 shrink-0 text-brand-600 dark:text-brand-400" />
          <span className="truncate">{unitsSummaryText}</span>
        </div>
      </div>

      {/* Rodapé de Ações */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
        <span className="text-[11px] text-slate-400">
          Criada em {formatDateTime(company.createdAtUtc)}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleExpand}
            aria-expanded={expanded}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              expanded
                ? 'border-brand-300 bg-brand-50 text-brand-700 hover:bg-brand-100 dark:border-brand-800 dark:bg-brand-950/60 dark:text-brand-300 dark:hover:bg-brand-950'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <MapPin className="h-3.5 w-3.5" />
            <span>Gerenciar Unidades (Matriz / Filiais)</span>
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => onOpenUsbModal(company)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              company.usbStorageBlocked
                ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-950/70'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <Usb className="h-3.5 w-3.5" />
            Bloqueio USB
          </button>
          <button
            type="button"
            onClick={() => onOpenSiteBlockModal(company)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Globe className="h-3.5 w-3.5" />
            Bloqueio de Sites
          </button>
          <button
            type="button"
            onClick={() => onOpenNetworkDiscoveryModal(company)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Network className="h-3.5 w-3.5" />
            Descoberta de Rede
          </button>
          <button
            type="button"
            onClick={() => onOpenExecutiveReportModal(company)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <FileText className="h-3.5 w-3.5" />
            Relatório Executivo
          </button>
          <button
            type="button"
            onClick={() => navigate(`/reports?companyId=${company.id}`)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <FileBarChart2 className="h-3.5 w-3.5" />
            Relatórios
          </button>
          <button
            type="button"
            onClick={() => onOpenTokenModal(company)}
            className="iw-btn-secondary px-3 py-1.5 text-xs"
          >
            <KeyRound className="h-3.5 w-3.5" />
            Token de Agente
          </button>
        </div>
      </div>

      {/* Painel Expansível de Unidades & Setores */}
      {expanded && (
        <div className="mt-4 border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <MapPin className="h-4 w-4 text-brand-600 dark:text-brand-400" />
                Unidades (Matriz / Filiais) &amp; Setores
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Estruture filiais, escritórios, datacenters e centros de custo desta empresa.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenNewSiteModal(company)}
              className="iw-btn-primary px-3 py-1.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              Nova Unidade
            </button>
          </div>

          {sitesQuery.isLoading || departmentsQuery.isLoading ? (
            <div className="mt-4 flex items-center gap-2 rounded-lg border border-slate-100 bg-slate-50 px-4 py-6 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-brand-600" />
              Carregando unidades e setores de {company.name}...
            </div>
          ) : sitesQuery.isError ? (
            <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
              <span>Não foi possível carregar as unidades desta empresa.</span>
              <button
                type="button"
                onClick={() => {
                  void sitesQuery.refetch();
                  void departmentsQuery.refetch();
                }}
                className="font-semibold underline hover:no-underline"
              >
                Tentar novamente
              </button>
            </div>
          ) : sites.length === 0 ? (
            <div className="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-6 py-8 text-center dark:border-slate-800 dark:bg-slate-900/40">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                <MapPin className="h-5 w-5" />
              </div>
              <p className="mt-2.5 text-sm font-medium text-slate-800 dark:text-slate-200">
                Nenhuma unidade cadastrada nesta empresa
              </p>
              <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                Cadastre a Matriz e as Filiais para organizar equipamentos, setores e emitir tokens de agente já vinculados à unidade correta.
              </p>
              <button
                type="button"
                onClick={() => onOpenNewSiteModal(company)}
                className="mt-4 iw-btn-primary px-3 py-1.5 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                Cadastrar Primeira Unidade
              </button>
            </div>
          ) : (
            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {sites.map((site) => {
                const unitDepts =
                  departments.length > 0
                    ? departments.filter((d) => d.siteId === site.id)
                    : (site.departments ?? site.sectors ?? []);
                const locationText = [site.city, site.state].filter(Boolean).join(' / ');

                return (
                  <div
                    key={site.id}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-900/60"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-slate-700 shadow-sm ring-1 ring-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700">
                            <MapPin className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <h5 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                              {site.name}
                            </h5>
                            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                              {locationText || 'Local não informado'}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onOpenTokenModal(company, site.id)}
                            title={`Gerar token de agente para ${site.name}`}
                            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-brand-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-brand-400"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenNewSectorModal(company, site)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                          >
                            <Plus className="h-3 w-3" />
                            Setor
                          </button>
                        </div>
                      </div>

                      {site.address && (
                        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                          {site.address}
                        </p>
                      )}
                    </div>

                    <div className="mt-3 border-t border-slate-200/80 pt-3 dark:border-slate-800">
                      <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        <Layers className="h-3 w-3" />
                        Setores ({unitDepts.length})
                      </p>
                      {unitDepts.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {unitDepts.map((sec) => (
                            <span
                              key={sec.id}
                              className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            >
                              {sec.name}
                              {sec.costCenter ? ` · CC ${sec.costCenter}` : ''}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-400 dark:text-slate-500">
                          Nenhum setor cadastrado nesta unidade.
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {generalDepartments.length > 0 && (
            <div className="mt-3 rounded-lg border border-slate-200/80 bg-slate-50/50 p-3 dark:border-slate-800 dark:bg-slate-900/40">
              <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <Layers className="h-3 w-3" />
                Setores Gerais da Empresa ({generalDepartments.length})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {generalDepartments.map((sec) => (
                  <span
                    key={sec.id}
                    className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    {sec.name}
                    {sec.costCenter ? ` · CC ${sec.costCenter}` : ''}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function CompaniesPage() {
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [expandedCompanyIds, setExpandedCompanyIds] = useState<Record<string, boolean>>({});
  const [tokenModalCompany, setTokenModalCompany] = useState<Company | null>(null);
  const [generatedToken, setGeneratedToken] = useState<EnrollmentTokenResponse | null>(null);
  const [copiedField, setCopiedField] = useState<'token' | 'cmd' | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [expiresInHours, setExpiresInHours] = useState(24);
  const [maxUses, setMaxUses] = useState(10);
  const [tokenSiteId, setTokenSiteId] = useState('');
  const [tokenDescription, setTokenDescription] = useState('');

  // Modal Nova Unidade
  const [siteModalCompany, setSiteModalCompany] = useState<Company | null>(null);
  const [siteForm, setSiteForm] = useState({ name: '', city: '', state: '', address: '' });
  const [siteError, setSiteError] = useState<string | null>(null);

  // Modal Novo Setor
  const [sectorModalTarget, setSectorModalTarget] = useState<{
    company: Company;
    site: Site;
  } | null>(null);
  const [sectorForm, setSectorForm] = useState({ name: '', costCenter: '' });
  const [sectorError, setSectorError] = useState<string | null>(null);

  // Modal Política USB (Bloqueio de Pendrive)
  const [usbModalCompany, setUsbModalCompany] = useState<Company | null>(null);
  const [usbBlocked, setUsbBlocked] = useState(false);
  const [usbPassword, setUsbPassword] = useState('');
  const [usbUnlockDurationMinutes, setUsbUnlockDurationMinutes] = useState(30);
  const [usbError, setUsbError] = useState<string | null>(null);

  // Modal Bloqueio de Sites
  const [siteBlockModalCompany, setSiteBlockModalCompany] = useState<Company | null>(null);
  const [siteBlockEnabled, setSiteBlockEnabled] = useState(false);
  const [siteBlockDomainsText, setSiteBlockDomainsText] = useState('');
  const [siteBlockError, setSiteBlockError] = useState<string | null>(null);
  const [siteBlockSuccess, setSiteBlockSuccess] = useState<string | null>(null);

  // Modal Descoberta de Rede
  const [networkModalCompany, setNetworkModalCompany] = useState<Company | null>(null);
  const [networkScanMessage, setNetworkScanMessage] = useState<string | null>(null);
  const [networkScanError, setNetworkScanError] = useState<string | null>(null);

  // Modal Relatório Executivo
  const [reportModalCompany, setReportModalCompany] = useState<Company | null>(null);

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
      const res = await api.get<Site[] | { items: Site[] }>(
        `/api/v1/companies/${tokenModalCompany!.id}/sites`
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: Boolean(tokenModalCompany?.id),
  });

  const enrollmentTokensQuery = useQuery({
    queryKey: ['company-enrollment-tokens', tokenModalCompany?.id],
    queryFn: async () => {
      const res = await api.get<
        Array<{
          id: string;
          tokenPrefix: string;
          description?: string | null;
          maxUses: number;
          usedCount: number;
          expiresAtUtc: string;
          isRevoked: boolean;
          lastUsedAtUtc?: string | null;
          createdAtUtc: string;
        }>
      >(`/api/v1/companies/${tokenModalCompany!.id}/enrollment-tokens`);
      return Array.isArray(res) ? res : [];
    },
    enabled: Boolean(tokenModalCompany?.id),
  });

  const revokeTokenMutation = useMutation({
    mutationFn: ({ companyId, tokenId }: { companyId: string; tokenId: string }) =>
      api.delete(`/api/v1/companies/${companyId}/enrollment-tokens/${tokenId}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['company-enrollment-tokens', tokenModalCompany?.id],
      });
    },
  });

  const siteBlockQuery = useQuery({
    queryKey: ['rmm-site-block', siteBlockModalCompany?.id],
    queryFn: async () => {
      const res = await api.get<SiteBlockPolicy>(
        `/api/v1/rmm/site-block/${siteBlockModalCompany!.id}`
      );
      const enabled = Boolean(res?.enabled ?? res?.isEnabled);
      const domains = res?.domains ?? res?.blockedDomains ?? [];
      setSiteBlockEnabled(enabled);
      setSiteBlockDomainsText(Array.isArray(domains) ? domains.join('\n') : '');
      return res;
    },
    enabled: Boolean(siteBlockModalCompany?.id),
    staleTime: 0,
  });

  const networkDiscoveryQuery = useQuery({
    queryKey: ['rmm-network-discovery', networkModalCompany?.id],
    queryFn: async () => {
      const res = await api.get<NetworkDiscoveryItem[] | { items: NetworkDiscoveryItem[] }>(
        `/api/v1/rmm/network-discovery?companyId=${networkModalCompany!.id}`
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    enabled: Boolean(networkModalCompany?.id),
    staleTime: 0,
  });

  const executiveReportQuery = useQuery({
    queryKey: ['rmm-executive-report', reportModalCompany?.id],
    queryFn: async () => {
      return api.get<ExecutiveReportResponse>(
        `/api/v1/rmm/executive-report/${reportModalCompany!.id}`
      );
    },
    enabled: Boolean(reportModalCompany?.id),
    staleTime: 0,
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

  const createSiteMutation = useMutation({
    mutationFn: (companyId: string) =>
      api.post<Site>(`/api/v1/companies/${companyId}/sites`, {
        name: siteForm.name.trim(),
        city: siteForm.city.trim() || undefined,
        state: siteForm.state.trim() || undefined,
        address: siteForm.address.trim() || undefined,
        timeZone: 'America/Sao_Paulo',
      }),
    onSuccess: (_data, companyId) => {
      void queryClient.invalidateQueries({ queryKey: ['company-sites', companyId] });
      void queryClient.invalidateQueries({ queryKey: ['companies'] });
      setSiteModalCompany(null);
      setSiteForm({ name: '', city: '', state: '', address: '' });
      setSiteError(null);
    },
    onError: (err) => {
      setSiteError(err instanceof ApiError ? err.message : 'Erro ao cadastrar unidade.');
    },
  });

  const createSectorMutation = useMutation({
    mutationFn: (target: { company: Company; site: Site }) =>
      api.post<Department>(`/api/v1/companies/${target.company.id}/departments`, {
        siteId: target.site.id,
        name: sectorForm.name.trim(),
        costCenter: sectorForm.costCenter.trim() || undefined,
      }),
    onSuccess: (_data, target) => {
      void queryClient.invalidateQueries({ queryKey: ['company-departments', target.company.id] });
      void queryClient.invalidateQueries({ queryKey: ['company-sites', target.company.id] });
      void queryClient.invalidateQueries({ queryKey: ['companies'] });
      setSectorModalTarget(null);
      setSectorForm({ name: '', costCenter: '' });
      setSectorError(null);
    },
    onError: (err) => {
      setSectorError(err instanceof ApiError ? err.message : 'Erro ao cadastrar setor.');
    },
  });

  const updateUsbPolicyMutation = useMutation({
    mutationFn: (companyId: string) =>
      api.put(`/api/v1/companies/${companyId}/usb-policy`, {
        usbStorageBlocked: usbBlocked,
        usbUnlockDurationMinutes,
        ...(usbPassword.trim() ? { password: usbPassword.trim() } : {}),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['companies'] });
      setUsbModalCompany(null);
      setUsbPassword('');
      setUsbError(null);
    },
    onError: (err) => {
      setUsbError(err instanceof ApiError ? err.message : 'Erro ao salvar política de bloqueio USB.');
    },
  });

  const updateSiteBlockMutation = useMutation({
    mutationFn: (companyId: string) => {
      const domains = siteBlockDomainsText
        .split('\n')
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean);
      return api.put(`/api/v1/rmm/site-block/${companyId}`, {
        enabled: siteBlockEnabled,
        domains,
      });
    },
    onSuccess: () => {
      setSiteBlockError(null);
      setSiteBlockSuccess('Política de bloqueio de sites salva e enviada para todos os PCs da empresa.');
      void queryClient.invalidateQueries({ queryKey: ['rmm-site-block', siteBlockModalCompany?.id] });
    },
    onError: (err) => {
      setSiteBlockSuccess(null);
      setSiteBlockError(
        err instanceof ApiError ? err.message : 'Erro ao salvar política de bloqueio de sites.'
      );
    },
  });

  const triggerNetworkScanMutation = useMutation({
    mutationFn: (companyId: string) =>
      api.post('/api/v1/rmm/commands', {
        companyId,
        commandType: 'NetworkDiscovery',
        payload: '',
      }),
    onSuccess: () => {
      setNetworkScanError(null);
      setNetworkScanMessage('Comando de descoberta de rede enfileirado para execução local.');
      void queryClient.invalidateQueries({
        queryKey: ['rmm-network-discovery', networkModalCompany?.id],
      });
    },
    onError: (err) => {
      setNetworkScanMessage(null);
      setNetworkScanError(
        err instanceof ApiError ? err.message : 'Erro ao iniciar varredura de rede local.'
      );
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
      void queryClient.invalidateQueries({
        queryKey: ['company-enrollment-tokens', tokenModalCompany?.id],
      });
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

  const toggleCompanyExpanded = (companyId: string) => {
    setExpandedCompanyIds((prev) => ({ ...prev, [companyId]: !prev[companyId] }));
  };

  const openTokenModal = (company: Company, defaultSiteId = '') => {
    setTokenModalCompany(company);
    setGeneratedToken(null);
    setTokenSiteId(defaultSiteId);
    setTokenDescription('');
    setFormError(null);
  };

  const openNewSiteModal = (company: Company) => {
    setSiteModalCompany(company);
    setSiteForm({ name: '', city: '', state: '', address: '' });
    setSiteError(null);
  };

  const openNewSectorModal = (company: Company, site: Site) => {
    setSectorModalTarget({ company, site });
    setSectorForm({ name: '', costCenter: '' });
    setSectorError(null);
  };

  const openUsbModal = (company: Company) => {
    setUsbModalCompany(company);
    setUsbBlocked(Boolean(company.usbStorageBlocked));
    setUsbUnlockDurationMinutes(company.usbUnlockDurationMinutes || 30);
    setUsbPassword('');
    setUsbError(null);
  };

  const openSiteBlockModal = (company: Company) => {
    setSiteBlockModalCompany(company);
    setSiteBlockEnabled(false);
    setSiteBlockDomainsText('');
    setSiteBlockError(null);
    setSiteBlockSuccess(null);
  };

  const openNetworkDiscoveryModal = (company: Company) => {
    setNetworkModalCompany(company);
    setNetworkScanMessage(null);
    setNetworkScanError(null);
  };

  const openExecutiveReportModal = (company: Company) => {
    setReportModalCompany(company);
  };

  const rawApiUrl = getApiBaseUrl();
  const serverUrl = rawApiUrl
    ? rawApiUrl
    : window.location.port === '5173'
      ? `${window.location.protocol}//${window.location.hostname}:5050`
      : window.location.origin;
  const plainTokenValue = generatedToken?.plainToken || generatedToken?.token || '';
  const powershellCommand = generatedToken
    ? generatedToken.installCommand ||
      `msiexec /i "$env:USERPROFILE\\Downloads\\InfraWatchAgent.msi" /qn SERVER_URL="${serverUrl}" ENROLLMENT_TOKEN="${plainTokenValue}"`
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
            Gerencie organizações clientes, unidades (Matriz / Filiais), setores e emita tokens para pareamento de agentes Windows.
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
          description="Cadastre a primeira empresa para organizar unidades, setores, equipamentos e gerar tokens de instalação do agente."
          icon={<Building2 className="h-6 w-6" />}
          action={
            <button type="button" onClick={() => setCreateOpen(true)} className="iw-btn-primary">
              <Plus className="h-4 w-4" />
              Cadastrar Primeira Empresa
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          {companies.map((company) => (
            <CompanyCard
              key={company.id}
              company={company}
              expanded={Boolean(expandedCompanyIds[company.id])}
              onToggleExpand={() => toggleCompanyExpanded(company.id)}
              onOpenTokenModal={openTokenModal}
              onOpenNewSiteModal={openNewSiteModal}
              onOpenNewSectorModal={openNewSectorModal}
              onOpenUsbModal={openUsbModal}
              onOpenSiteBlockModal={openSiteBlockModal}
              onOpenNetworkDiscoveryModal={openNetworkDiscoveryModal}
              onOpenExecutiveReportModal={openExecutiveReportModal}
            />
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

      {/* Modal Nova Unidade (Matriz / Filial) */}
      <Modal
        open={Boolean(siteModalCompany)}
        onClose={() => setSiteModalCompany(null)}
        title="Nova Unidade (Matriz / Filial)"
        subtitle={siteModalCompany ? `Empresa: ${siteModalCompany.name}` : undefined}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (siteModalCompany) createSiteMutation.mutate(siteModalCompany.id);
          }}
          className="space-y-4"
        >
          {siteError && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              {siteError}
            </div>
          )}
          <div>
            <label className="iw-label">Nome da Unidade</label>
            <input
              required
              className="iw-input"
              placeholder="Ex.: Matriz, Filial 1, Filial 2"
              value={siteForm.name}
              onChange={(e) => setSiteForm((f) => ({ ...f, name: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="iw-label">Cidade</label>
              <input
                className="iw-input"
                placeholder="Ex.: São Paulo"
                value={siteForm.city}
                onChange={(e) => setSiteForm((f) => ({ ...f, city: e.target.value }))}
              />
            </div>
            <div>
              <label className="iw-label">UF</label>
              <input
                className="iw-input font-mono uppercase"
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
              placeholder="Ex.: Av. Paulista, 1000 — Bela Vista"
              value={siteForm.address}
              onChange={(e) => setSiteForm((f) => ({ ...f, address: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSiteModalCompany(null)}
              className="iw-btn-secondary"
            >
              Cancelar
            </button>
            <button type="submit" disabled={createSiteMutation.isPending} className="iw-btn-primary">
              {createSiteMutation.isPending ? 'Salvando...' : 'Salvar Unidade'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Novo Setor */}
      <Modal
        open={Boolean(sectorModalTarget)}
        onClose={() => setSectorModalTarget(null)}
        title="Novo Setor / Departamento"
        subtitle={
          sectorModalTarget
            ? `${sectorModalTarget.company.name} · Unidade: ${sectorModalTarget.site.name}`
            : undefined
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (sectorModalTarget) createSectorMutation.mutate(sectorModalTarget);
          }}
          className="space-y-4"
        >
          {sectorError && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              {sectorError}
            </div>
          )}
          <div>
            <label className="iw-label">Nome do Setor</label>
            <input
              required
              className="iw-input"
              placeholder="Ex.: Financeiro, TI, Engenharia / Datacenter"
              value={sectorForm.name}
              onChange={(e) => setSectorForm((f) => ({ ...f, name: e.target.value }))}
            />
          </div>
          <div>
            <label className="iw-label">Centro de Custo (opcional)</label>
            <input
              className="iw-input font-mono"
              placeholder="Ex.: CC-4010"
              value={sectorForm.costCenter}
              onChange={(e) => setSectorForm((f) => ({ ...f, costCenter: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSectorModalTarget(null)}
              className="iw-btn-secondary"
            >
              Cancelar
            </button>
            <button type="submit" disabled={createSectorMutation.isPending} className="iw-btn-primary">
              {createSectorMutation.isPending ? 'Salvando...' : 'Adicionar Setor'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Política de Bloqueio USB */}
      <Modal
        open={Boolean(usbModalCompany)}
        onClose={() => {
          setUsbModalCompany(null);
          setUsbPassword('');
          setUsbError(null);
        }}
        title="Bloqueio de Pendrive (USB Storage)"
        subtitle={usbModalCompany ? `Empresa: ${usbModalCompany.name}` : undefined}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (usbModalCompany) updateUsbPolicyMutation.mutate(usbModalCompany.id);
          }}
          className="space-y-4"
        >
          {usbError && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              {usbError}
            </div>
          )}

          <label
            className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition ${
              usbBlocked
                ? 'border-amber-300 bg-amber-50/70 dark:border-amber-800/80 dark:bg-amber-950/30'
                : 'border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/40'
            }`}
          >
            <input
              type="checkbox"
              checked={usbBlocked}
              onChange={(e) => setUsbBlocked(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
            />
            <div className="text-xs">
              <p className="font-semibold text-slate-900 dark:text-white">
                Bloquear pendrives e armazenamento removível em todos os computadores desta empresa
              </p>
              <p className="mt-1 text-slate-600 dark:text-slate-400">
                Status atual:{' '}
                <strong className={usbBlocked ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-300'}>
                  {usbBlocked ? 'Bloqueado' : 'Não bloqueado'}
                </strong>
              </p>
            </div>
          </label>

          <div>
            <label className="iw-label">Senha de liberação da empresa</label>
            <input
              type="password"
              autoComplete="new-password"
              className="iw-input"
              placeholder={
                usbModalCompany?.hasUsbPassword
                  ? '•••••••• (deixe em branco para manter a atual)'
                  : 'Digite uma senha para liberar pendrives'
              }
              value={usbPassword}
              onChange={(e) => setUsbPassword(e.target.value)}
            />
            {usbModalCompany?.hasUsbPassword ? (
              <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                Senha configurada — digite apenas se quiser alterar
              </p>
            ) : (
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Defina uma senha para permitir a liberação temporária na estação.
              </p>
            )}
          </div>

          <div>
            <label className="iw-label">Tempo de liberação temporária</label>
            <select
              className="iw-input"
              value={usbUnlockDurationMinutes}
              onChange={(e) => setUsbUnlockDurationMinutes(Number(e.target.value))}
            >
              <option value={15}>15 minutos</option>
              <option value={30}>30 minutos</option>
              <option value={60}>60 minutos</option>
              <option value={120}>120 minutos</option>
              <option value={240}>240 minutos</option>
            </select>
          </div>

          <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-200">
            Mouse, teclado, webcam e impressoras continuam funcionando normalmente. Para liberar um pendrive, o técnico/usuário clica no ícone do InfraWatch na bandeja → Liberar Pendrive (Senha).
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setUsbModalCompany(null);
                setUsbPassword('');
                setUsbError(null);
              }}
              className="iw-btn-secondary"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={updateUsbPolicyMutation.isPending}
              className="iw-btn-primary"
            >
              <Usb className="h-4 w-4" />
              {updateUsbPolicyMutation.isPending ? 'Salvando...' : 'Salvar Política USB'}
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
            <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold">URL do Servidor (detectada automaticamente)</p>
                  <code className="mt-0.5 block font-mono text-[11px] text-blue-950 dark:text-blue-100">
                    {serverUrl}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => void copyText(serverUrl, 'token')}
                  className="iw-btn-secondary py-1.5 text-xs"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copiar URL
                </button>
              </div>
              <p className="mt-1 text-[11px] text-blue-700/90 dark:text-blue-300/80">
                Em produção atrás de domínio/HTTPS, esta URL é atualizada automaticamente.
              </p>
            </div>
            {formError && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                {formError}
              </div>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="iw-label">Unidade (Matriz / Filial) — opcional</label>
                <select
                  value={tokenSiteId}
                  onChange={(e) => setTokenSiteId(e.target.value)}
                  className="iw-input"
                  disabled={companySitesQuery.isLoading}
                >
                  <option value="">Sem vínculo específico</option>
                  {(companySitesQuery.data ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {s.city ? ` — ${s.city}${s.state ? `/${s.state}` : ''}` : ''}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Quando selecionada, o agente já nasce vinculado à unidade correta.
                </p>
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

            <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                  Tokens Gerados ({enrollmentTokensQuery.data?.length ?? 0})
                </h4>
              </div>
              {enrollmentTokensQuery.isLoading ? (
                <p className="py-4 text-center text-xs text-slate-500">Carregando tokens...</p>
              ) : (enrollmentTokensQuery.data?.length ?? 0) === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-300 py-4 text-center text-xs text-slate-500 dark:border-slate-700">
                  Nenhum token gerado para esta empresa ainda.
                </p>
              ) : (
                <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 border-b bg-slate-50 text-[11px] uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-800/80">
                      <tr>
                        <th className="px-3 py-2">Prefixo</th>
                        <th className="px-3 py-2">Descrição</th>
                        <th className="px-3 py-2">Uso / Máquinas</th>
                        <th className="px-3 py-2">Validade</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2 text-right">Ação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {(enrollmentTokensQuery.data ?? []).map((t) => {
                        const isExpired = new Date(t.expiresAtUtc).getTime() < Date.now();
                        const isExhausted = t.usedCount >= t.maxUses;
                        const isActive = !t.isRevoked && !isExpired && !isExhausted;
                        const statusLabel = t.isRevoked
                          ? 'Revogado'
                          : isExpired
                            ? 'Expirado'
                            : isExhausted
                              ? 'Esgotado'
                              : 'Ativo';
                        const statusClass = isActive
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400';

                        return (
                          <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="px-3 py-2 font-mono font-semibold text-slate-900 dark:text-white">
                              {t.tokenPrefix}…
                            </td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                              {t.description || '—'}
                            </td>
                            <td className="px-3 py-2 font-mono">
                              {t.usedCount} / {t.maxUses}
                            </td>
                            <td className="px-3 py-2 text-slate-500">
                              {formatDateTime(t.expiresAtUtc)}
                            </td>
                            <td className="px-3 py-2">
                              <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusClass}`}>
                                {statusLabel}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right">
                              {!t.isRevoked && tokenModalCompany && (
                                <button
                                  type="button"
                                  disabled={revokeTokenMutation.isPending}
                                  onClick={() =>
                                    revokeTokenMutation.mutate({
                                      companyId: tokenModalCompany.id,
                                      tokenId: t.id,
                                    })
                                  }
                                  className="text-[11px] font-medium text-red-600 hover:underline disabled:opacity-50 dark:text-red-400"
                                >
                                  Revogar
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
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

      {/* Modal Bloqueio de Sites */}
      <Modal
        open={Boolean(siteBlockModalCompany)}
        onClose={() => {
          setSiteBlockModalCompany(null);
          setSiteBlockError(null);
          setSiteBlockSuccess(null);
        }}
        title="Bloqueio de Sites"
        subtitle={siteBlockModalCompany ? `Empresa: ${siteBlockModalCompany.name}` : undefined}
      >
        {siteBlockQuery.isLoading ? (
          <div className="flex items-center gap-2 py-8 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-brand-600" />
            Carregando política de bloqueio de sites...
          </div>
        ) : siteBlockQuery.isError ? (
          <div className="space-y-3 py-2">
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              Não foi possível carregar a política de bloqueio de sites.
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void siteBlockQuery.refetch()}
                className="iw-btn-secondary text-xs"
              >
                Tentar novamente
              </button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (siteBlockModalCompany) updateSiteBlockMutation.mutate(siteBlockModalCompany.id);
            }}
            className="space-y-4"
          >
            {siteBlockError && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                {siteBlockError}
              </div>
            )}
            {siteBlockSuccess && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
                {siteBlockSuccess}
              </div>
            )}

            <label
              className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-4 transition ${
                siteBlockEnabled
                  ? 'border-brand-300 bg-brand-50/60 dark:border-brand-800/80 dark:bg-brand-950/30'
                  : 'border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/40'
              }`}
            >
              <div className="text-xs">
                <p className="font-semibold text-slate-900 dark:text-white">
                  Ativar bloqueio de sites nesta empresa
                </p>
                <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                  Aplica o bloqueio via arquivo hosts em todos os PCs gerenciados da empresa.
                </p>
              </div>
              <input
                type="checkbox"
                checked={siteBlockEnabled}
                onChange={(e) => setSiteBlockEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
              />
            </label>

            <div>
              <label className="iw-label">Domínios bloqueados (um por linha)</label>
              <textarea
                rows={7}
                className="iw-input font-mono text-xs"
                placeholder={'facebook.com\ninstagram.com\ntiktok.com'}
                value={siteBlockDomainsText}
                onChange={(e) => setSiteBlockDomainsText(e.target.value)}
              />
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Informe apenas o domínio (ex.: <code>facebook.com</code>). Linhas vazias serão ignoradas.
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setSiteBlockModalCompany(null);
                  setSiteBlockError(null);
                  setSiteBlockSuccess(null);
                }}
                className="iw-btn-secondary"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={updateSiteBlockMutation.isPending}
                className="iw-btn-primary"
              >
                <Globe className="h-4 w-4" />
                {updateSiteBlockMutation.isPending
                  ? 'Salvando...'
                  : 'Salvar e Aplicar em Todos os PCs'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal Descoberta de Rede */}
      <Modal
        open={Boolean(networkModalCompany)}
        onClose={() => {
          setNetworkModalCompany(null);
          setNetworkScanMessage(null);
          setNetworkScanError(null);
        }}
        size="xl"
        title="Descoberta de Rede Local"
        subtitle={
          networkModalCompany
            ? `Dispositivos identificados na rede de ${networkModalCompany.name}`
            : undefined
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Visualize ativos descobertos na LAN (IP, Hostname, Tipo, Portas Abertas, MAC e Status).
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void networkDiscoveryQuery.refetch()}
                disabled={networkDiscoveryQuery.isFetching}
                className="iw-btn-secondary px-3 py-1.5 text-xs"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${networkDiscoveryQuery.isFetching ? 'animate-spin' : ''}`}
                />
                Atualizar
              </button>
              <button
                type="button"
                disabled={triggerNetworkScanMutation.isPending || !networkModalCompany}
                onClick={() =>
                  networkModalCompany && triggerNetworkScanMutation.mutate(networkModalCompany.id)
                }
                className="iw-btn-primary px-3 py-1.5 text-xs"
              >
                <Network className="h-3.5 w-3.5" />
                {triggerNetworkScanMutation.isPending ? 'Enfileirando...' : 'Escanear Rede Local'}
              </button>
            </div>
          </div>

          {networkScanError && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              {networkScanError}
            </div>
          )}
          {networkScanMessage && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
              {networkScanMessage}
            </div>
          )}

          {networkDiscoveryQuery.isLoading ? (
            <div className="flex items-center gap-2 py-8 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-brand-600" />
              Carregando ativos descobertos...
            </div>
          ) : networkDiscoveryQuery.isError ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              Não foi possível carregar os resultados da descoberta de rede.
            </div>
          ) : (networkDiscoveryQuery.data ?? []).length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-6 py-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-400">
              Nenhum ativo descoberto ainda. Clique em <strong>Escanear Rede Local</strong> para iniciar a varredura.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800/70 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2.5">IP</th>
                    <th className="px-3 py-2.5">Hostname</th>
                    <th className="px-3 py-2.5">Tipo</th>
                    <th className="px-3 py-2.5">Portas Abertas</th>
                    <th className="px-3 py-2.5">MAC</th>
                    <th className="px-3 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(networkDiscoveryQuery.data ?? []).map((item, idx) => {
                    const ip = item.ipAddress || item.ip || '—';
                    const type = item.deviceType || item.type || '—';
                    const mac = item.macAddress || item.mac || '—';
                    const ports = Array.isArray(item.openPorts)
                      ? item.openPorts.join(', ')
                      : item.openPorts || '—';
                    const isOnline =
                      typeof item.isOnline === 'boolean'
                        ? item.isOnline
                        : String(item.status || '').toLowerCase() === 'online';
                    return (
                      <tr key={item.id || `${ip}-${idx}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-2.5 font-mono font-medium text-slate-900 dark:text-slate-100">
                          {ip}
                        </td>
                        <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">
                          {item.hostname || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 dark:text-slate-400">{type}</td>
                        <td className="px-3 py-2.5 font-mono text-slate-600 dark:text-slate-400">
                          {ports}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-600 dark:text-slate-400">
                          {mac}
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
                              isOnline
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                            }`}
                          >
                            {isOnline ? 'Online' : 'Offline'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex justify-end pt-2">
            <button
              type="button"
              onClick={() => setNetworkModalCompany(null)}
              className="iw-btn-secondary"
            >
              Fechar
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal Relatório Executivo */}
      <Modal
        open={Boolean(reportModalCompany)}
        onClose={() => setReportModalCompany(null)}
        size="xl"
        title="Relatório Executivo"
        subtitle={
          reportModalCompany
            ? `Visão executiva de parque e conformidade — ${reportModalCompany.name}`
            : undefined
        }
      >
        {executiveReportQuery.isLoading ? (
          <div className="flex items-center gap-2 py-8 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-brand-600" />
            Gerando relatório executivo...
          </div>
        ) : executiveReportQuery.isError ? (
          <div className="space-y-3 py-2">
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
              Não foi possível carregar o relatório executivo desta empresa.
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void executiveReportQuery.refetch()}
                className="iw-btn-secondary text-xs"
              >
                Tentar novamente
              </button>
            </div>
          </div>
        ) : (
          (() => {
            const report = executiveReportQuery.data;
            const summary = report?.summary;
            const devices = report?.devices ?? [];
            const disksAtRisk = report?.disksAtRisk ?? [];
            const totalDevices = summary?.totalDevices ?? devices.length;
            const onlineDevices =
              summary?.onlineDevices ?? devices.filter((d) => d.isOnline).length;
            const offlineDevices =
              summary?.offlineDevices ?? Math.max(0, totalDevices - onlineDevices);
            const avgHealth = summary?.averageHealthScore;
            const compliance = summary?.complianceRate ?? summary?.compliancePercent;
            const alerts30d = summary?.alertsLast30Days ?? 0;
            const tickets30d = summary?.ticketsLast30Days ?? 0;
            const disksRiskCount = summary?.disksAtRiskCount ?? disksAtRisk.length;

            return (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {report?.company?.name || reportModalCompany?.name}
                    </p>
                    {report?.company?.taxId && (
                      <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        CNPJ: {report.company.taxId}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="iw-btn-primary px-3 py-1.5 text-xs print:hidden"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Imprimir / Salvar PDF
                  </button>
                </div>

                {/* KPIs Executivos */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Equipamentos</p>
                    <p className="mt-1 text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                      {totalDevices}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Online/Offline</p>
                    <p className="mt-1 text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                      <span className="text-emerald-600 dark:text-emerald-400">{onlineDevices}</span>
                      <span className="text-slate-400"> / </span>
                      <span className="text-slate-500 dark:text-slate-400">{offlineDevices}</span>
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Saúde Média</p>
                    <p className="mt-1 text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                      {typeof avgHealth === 'number' ? `${Math.round(avgHealth)}%` : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Conformidade</p>
                    <p className="mt-1 text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                      {typeof compliance === 'number' ? `${Math.round(compliance)}%` : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Alertas 30d</p>
                    <p className="mt-1 text-lg font-bold tabular-nums text-amber-600 dark:text-amber-400">
                      {alerts30d}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Chamados 30d</p>
                    <p className="mt-1 text-lg font-bold tabular-nums text-brand-600 dark:text-brand-400">
                      {tickets30d}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Discos em Risco</p>
                    <p
                      className={`mt-1 text-lg font-bold tabular-nums ${
                        disksRiskCount > 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {disksRiskCount}
                    </p>
                  </div>
                </div>

                {/* Tabela de Máquinas */}
                <div>
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Máquinas ({devices.length})
                  </h4>
                  {devices.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-400">
                      Nenhum equipamento encontrado para esta empresa.
                    </div>
                  ) : (
                    <div className="max-h-72 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                          <tr>
                            <th className="px-3 py-2">Hostname</th>
                            <th className="px-3 py-2">Sistema</th>
                            <th className="px-3 py-2">IP</th>
                            <th className="px-3 py-2">Saúde</th>
                            <th className="px-3 py-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {devices.map((dev, idx) => (
                            <tr key={dev.id || `${dev.hostname}-${idx}`}>
                              <td className="px-3 py-2 font-medium text-slate-900 dark:text-white">
                                {dev.hostname || '—'}
                              </td>
                              <td className="px-3 py-2 text-slate-600 dark:text-slate-400">
                                {dev.operatingSystem || '—'}
                              </td>
                              <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-400">
                                {dev.ipAddress || '—'}
                              </td>
                              <td className="px-3 py-2 tabular-nums text-slate-700 dark:text-slate-300">
                                {typeof dev.healthScore === 'number'
                                  ? `${Math.round(dev.healthScore)}%`
                                  : '—'}
                              </td>
                              <td className="px-3 py-2">
                                <span
                                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                    dev.isOnline
                                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                                  }`}
                                >
                                  {dev.isOnline ? 'Online' : 'Offline'}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="flex justify-end pt-2 print:hidden">
                  <button
                    type="button"
                    onClick={() => setReportModalCompany(null)}
                    className="iw-btn-secondary"
                  >
                    Fechar
                  </button>
                </div>
              </div>
            );
          })()
        )}
      </Modal>
    </div>
  );
}
