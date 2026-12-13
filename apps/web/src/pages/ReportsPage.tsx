import { useState } from 'react';
import { Download, FileBarChart2, FileSpreadsheet, FileText, Globe } from 'lucide-react';
import { ApiError, downloadFile } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';

interface ReportDefinition {
  id: string;
  title: string;
  description: string;
  endpoint: string;
}

const REPORTS: ReportDefinition[] = [
  {
    id: 'devices-health',
    title: 'Saúde e Disponibilidade de Equipamentos',
    description: 'Lista completa de equipamentos, status atual, saúde 0-100, CPU, memória, disco e versão do agente.',
    endpoint: '/api/v1/reports/devices',
  },
  {
    id: 'inventory-official',
    title: 'Inventário Patrimonial Oficial',
    description: 'Consolidação de ativos, números de patrimônio, notas fiscais, centros de custo, garantias e componentes aprovados.',
    endpoint: '/api/v1/reports/inventory',
  },
  {
    id: 'hardware-changes',
    title: 'Auditoria de Alterações de Hardware',
    description: 'Histórico completo de alterações detectadas, aprovadas e contestadas com justificativas e responsáveis.',
    endpoint: '/api/v1/reports/hardware-changes',
  },
  {
    id: 'alerts-incidents',
    title: 'Incidentes e Alertas Operacionais',
    description: 'Relatório de alertas disparados, tempos de reconhecimento/resolução e severidades por empresa.',
    endpoint: '/api/v1/reports/alerts',
  },
  {
    id: 'software-catalog',
    title: 'Inventário de Softwares Instalados',
    description: 'Catálogo de softwares, versões e fornecedores para conformidade e licenciamento.',
    endpoint: '/api/v1/reports/software',
  },
  {
    id: 'warranties-status',
    title: 'Vigência de Garantias',
    description: 'Ativos com garantia ativa, vencendo nos próximos 90 dias ou expiradas.',
    endpoint: '/api/v1/reports/warranties',
  },
];

export function ReportsPage() {
  const { selectedCompanyId } = useAuth();
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleDownload = async (report: ReportDefinition, format: 'csv' | 'xlsx' | 'html') => {
    const key = `${report.id}-${format}`;
    setDownloadingKey(key);
    setErrorMsg(null);
    try {
      const dateStr = new Date().toISOString().slice(0, 10);
      await downloadFile(report.endpoint, `infrawatch-${report.id}-${dateStr}.${format}`, {
        format,
        companyId: selectedCompanyId || undefined,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError
          ? err.message
          : 'Não foi possível gerar o relatório. Verifique a disponibilidade da API.'
      );
    } finally {
      setDownloadingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Relatórios Corporativos
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Exporte relatórios gerenciais e de auditoria em CSV, Excel (XLSX) ou HTML pronto para impressão/PDF.
        </p>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {REPORTS.map((rep) => (
          <div key={rep.id} className="iw-card flex flex-col justify-between p-5">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-400">
                <FileBarChart2 className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-semibold text-slate-900 dark:text-white">{rep.title}</h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{rep.description}</p>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
              <button
                type="button"
                disabled={downloadingKey !== null}
                onClick={() => void handleDownload(rep, 'csv')}
                className="iw-btn-secondary px-3 py-1.5 text-xs"
              >
                <FileText className="h-3.5 w-3.5" />
                {downloadingKey === `${rep.id}-csv` ? 'Gerando...' : 'CSV'}
              </button>
              <button
                type="button"
                disabled={downloadingKey !== null}
                onClick={() => void handleDownload(rep, 'xlsx')}
                className="iw-btn-secondary px-3 py-1.5 text-xs"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                {downloadingKey === `${rep.id}-xlsx` ? 'Gerando...' : 'Excel (.xlsx)'}
              </button>
              <button
                type="button"
                disabled={downloadingKey !== null}
                onClick={() => void handleDownload(rep, 'html')}
                className="iw-btn-primary px-3 py-1.5 text-xs"
              >
                <Globe className="h-3.5 w-3.5" />
                <Download className="h-3.5 w-3.5" />
                {downloadingKey === `${rep.id}-html` ? 'Gerando...' : 'HTML Executivo'}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
