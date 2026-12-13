import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Clock, DatabaseBackup, HelpCircle, XCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { formatBytes, formatDateTime } from '@/lib/format';
import { SemanticBadge } from '@/components/ui/StatusBadge';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/EmptyState';
import type { BackupJobItem } from '@/types/api';

export function BackupsPage() {
  const { selectedCompanyId } = useAuth();

  const backupsQuery = useQuery({
    queryKey: ['backups', selectedCompanyId],
    queryFn: async () => {
      const res = await api.get<BackupJobItem[] | { items: BackupJobItem[] }>('/api/v1/backups', {
        companyId: selectedCompanyId || undefined,
      });
      return Array.isArray(res) ? res : res?.items ?? [];
    },
  });

  if (backupsQuery.isLoading) return <LoadingState message="Carregando rotinas de backup..." />;
  if (backupsQuery.isError) return <ErrorState error={backupsQuery.error} onRetry={() => void backupsQuery.refetch()} />;

  const items = backupsQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Backups Corporativos
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Status das rotinas de backup (Windows Server Backup, Veeam, SQL e provedores integrados).
        </p>
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="Nenhuma rotina de backup detectada"
          description="Quando os servidores reportarem jobs de backup, o status da última execução será exibido aqui."
          icon={<DatabaseBackup className="h-6 w-6" />}
        />
      ) : (
        <div className="iw-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Servidor</th>
                <th className="px-4 py-3">Rotina / Provedor</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Última Execução</th>
                <th className="px-4 py-3">Volume</th>
                <th className="px-4 py-3">Detalhes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {items.map((b) => (
                <tr key={b.id}>
                  <td className="px-4 py-2.5 font-mono text-xs font-semibold">{b.deviceName}</td>
                  <td className="px-4 py-2.5">
                    <p className="font-medium">{b.jobName}</p>
                    <p className="text-xs text-slate-500">{b.provider}</p>
                  </td>
                  <td className="px-4 py-2.5">
                    {b.status === 'Success' ? (
                      <SemanticBadge tone="normal" label="Sucesso" icon={<CheckCircle2 className="h-3.5 w-3.5" />} />
                    ) : b.status === 'Warning' ? (
                      <SemanticBadge tone="warning" label="Com Avisos" icon={<AlertTriangle className="h-3.5 w-3.5" />} />
                    ) : b.status === 'Failed' ? (
                      <SemanticBadge tone="critical" label="Falhou" icon={<XCircle className="h-3.5 w-3.5" />} />
                    ) : b.status === 'Running' ? (
                      <SemanticBadge tone="info" label="Executando" icon={<Clock className="h-3.5 w-3.5" />} />
                    ) : (
                      <SemanticBadge tone="unavailable" label="Desconhecido" icon={<HelpCircle className="h-3.5 w-3.5" />} />
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-xs">{formatDateTime(b.lastRunUtc)}</td>
                  <td className="px-4 py-2.5 font-mono text-xs">{formatBytes(b.sizeBytes)}</td>
                  <td className="max-w-xs truncate px-4 py-2.5 text-xs text-slate-500">{b.message || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
