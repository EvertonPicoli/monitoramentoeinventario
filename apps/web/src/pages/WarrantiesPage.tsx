import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, FileCheck2, HelpCircle, XCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { formatDate } from '@/lib/format';
import { SemanticBadge } from '@/components/ui/StatusBadge';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import {
  CompanySelectorGrid,
  HierarchyBreadcrumb,
  type CompanyCardItem,
} from '@/components/hierarchy/CompanySelectorGrid';
import type { Company, DeviceSummary, PagedResult, WarrantyItem } from '@/types/api';

type WarrantyWithCompany = WarrantyItem & { companyId?: string | null };

export function WarrantiesPage() {
  const { selectedCompanyId, user } = useAuth();
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(
    user?.scopedCompanyId ?? null
  );

  const effectiveCompanyId = activeCompanyId || user?.scopedCompanyId || null;

  const companiesQuery = useQuery({
    queryKey: ['warranties-companies', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<Company[] | { items: Company[] }>('/api/v1/companies');
      const list = Array.isArray(res) ? res : res?.items ?? [];
      return selectedCompanyId ? list.filter((c) => c.id === selectedCompanyId) : list;
    },
    staleTime: 60_000,
  });

  const devicesQuery = useQuery({
    queryKey: ['warranties-devices', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<PagedResult<DeviceSummary> | DeviceSummary[]>('/api/v1/devices', {
        companyId: selectedCompanyId || undefined,
        pageSize: 500,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
    staleTime: 30_000,
  });

  const warrantyQuery = useQuery({
    queryKey: ['warranties', selectedCompanyId, effectiveCompanyId],
    queryFn: async () => {
      const res = await api.get<WarrantyWithCompany[] | { items: WarrantyWithCompany[] }>(
        '/api/v1/warranties',
        {
          companyId: effectiveCompanyId || selectedCompanyId || undefined,
        }
      );
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  const deviceCompanyMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of devicesQuery.data ?? []) {
      if (d.companyId) map.set(d.id, d.companyId);
    }
    return map;
  }, [devicesQuery.data]);

  const companyCards = useMemo<CompanyCardItem[]>(() => {
    const companies = companiesQuery.data ?? [];
    const warranties = warrantyQuery.data ?? [];

    return companies.map((c) => {
      const companyWarranties = warranties.filter(
        (w) => (w.companyId ?? deviceCompanyMap.get(w.deviceId)) === c.id
      );
      const active = companyWarranties.filter((w) => w.status === 'Active').length;
      const expiringSoon = companyWarranties.filter((w) => w.status === 'ExpiringSoon').length;
      const expired = companyWarranties.filter((w) => w.status === 'Expired').length;

      return {
        id: c.id,
        name: c.name,
        legalName: c.legalName,
        taxId: c.taxId,
        metrics: [
          {
            label: 'Vigentes',
            value: active,
            tone: active > 0 ? 'success' : 'muted',
          },
          {
            label: 'Vencendo',
            value: expiringSoon,
            tone: expiringSoon > 0 ? 'warning' : 'muted',
          },
          {
            label: 'Vencidas',
            value: expired,
            tone: expired > 0 ? 'danger' : 'muted',
          },
        ],
        badgeText:
          expiringSoon > 0
            ? `${expiringSoon} vencendo`
            : expired > 0
              ? `${expired} vencida${expired === 1 ? '' : 's'}`
              : null,
        badgeTone: expiringSoon > 0 ? 'warning' : 'danger',
        footerHint:
          companyWarranties.length === 0
            ? 'Nenhuma garantia cadastrada'
            : `${companyWarranties.length} equipamento${companyWarranties.length === 1 ? '' : 's'}`,
      };
    });
  }, [companiesQuery.data, warrantyQuery.data, deviceCompanyMap]);

  if (companiesQuery.isLoading || warrantyQuery.isLoading) {
    return <LoadingState message="Carregando controle de garantias..." />;
  }
  if (warrantyQuery.isError) {
    return <ErrorState error={warrantyQuery.error} onRetry={() => void warrantyQuery.refetch()} />;
  }

  const activeCompany = (companiesQuery.data ?? []).find((c) => c.id === effectiveCompanyId);
  const items = warrantyQuery.data ?? [];

  if (!effectiveCompanyId) {
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Controle de Garantias
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Selecione uma empresa para acompanhar a vigência contratual, notas fiscais e alertas de vencimento.
          </p>
        </div>

        <CompanySelectorGrid
          companies={companyCards}
          onSelectCompany={(id) => setActiveCompanyId(id)}
          actionLabel="Ver garantias"
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Controle de Garantias
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Acompanhamento de vigência contratual, notas fiscais e alertas de vencimento próximo.
        </p>
      </div>

      {!user?.scopedCompanyId && (
        <HierarchyBreadcrumb
          backLabel="Voltar para Empresas"
          onBack={() => setActiveCompanyId(null)}
          crumbs={[
            { label: 'Empresas', onClick: () => setActiveCompanyId(null) },
            { label: activeCompany?.name || 'Empresa selecionada' },
          ]}
        />
      )}

      {items.length === 0 ? (
        <EmptyState
          title="Nenhuma garantia cadastrada"
          description="Preencha a data de garantia na ficha patrimonial em Inventário para monitorar vencimentos aqui."
          icon={<FileCheck2 className="h-6 w-6" />}
        />
      ) : (
        <div className="iw-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Equipamento</th>
                <th className="px-4 py-3">Patrimônio</th>
                <th className="px-4 py-3">Fabricante / Modelo</th>
                <th className="px-4 py-3">Nota Fiscal</th>
                <th className="px-4 py-3">Vencimento</th>
                <th className="px-4 py-3">Situação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {items.map((w) => (
                <tr key={w.deviceId}>
                  <td className="px-4 py-2.5 font-mono text-xs font-semibold">{w.deviceName}</td>
                  <td className="px-4 py-2.5 font-mono text-xs">{w.assetTag || '—'}</td>
                  <td className="px-4 py-2.5 text-xs">
                    {[w.manufacturer, w.model].filter(Boolean).join(' ') || '—'}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs">{w.invoiceNumber || '—'}</td>
                  <td className="px-4 py-2.5 text-xs">{formatDate(w.warrantyExpiresAtUtc)}</td>
                  <td className="px-4 py-2.5">
                    {w.status === 'Active' ? (
                      <SemanticBadge tone="normal" label="Vigente" icon={<CheckCircle2 className="h-3.5 w-3.5" />} />
                    ) : w.status === 'ExpiringSoon' ? (
                      <SemanticBadge tone="attention" label="Vencendo em breve" icon={<AlertTriangle className="h-3.5 w-3.5" />} />
                    ) : w.status === 'Expired' ? (
                      <SemanticBadge tone="critical" label="Vencida" icon={<XCircle className="h-3.5 w-3.5" />} />
                    ) : (
                      <SemanticBadge tone="unavailable" label="Sem informação" icon={<HelpCircle className="h-3.5 w-3.5" />} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
