import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, FileCheck2, HelpCircle, XCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { formatDate } from '@/lib/format';
import { SemanticBadge } from '@/components/ui/StatusBadge';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { WarrantyItem } from '@/types/api';

export function WarrantiesPage() {
  const { selectedCompanyId } = useAuth();

  const warrantyQuery = useQuery({
    queryKey: ['warranties', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<WarrantyItem[] | { items: WarrantyItem[] }>('/api/v1/warranties', {
        companyId: selectedCompanyId || undefined,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  if (warrantyQuery.isLoading) return <LoadingState message="Carregando controle de garantias..." />;
  if (warrantyQuery.isError) return <ErrorState error={warrantyQuery.error} onRetry={() => void warrantyQuery.refetch()} />;

  const items = warrantyQuery.data ?? [];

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
