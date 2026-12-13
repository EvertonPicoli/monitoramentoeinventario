import { useState } from 'react';
import { Download, FileBarChart2, FileSpreadsheet, FileText, Globe } from 'lucide-react';
import { ApiError, downloadFile } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';

interface ReportDefinition {
  id: string;
  type: 'inventory' | 'changes' | 'health' | 'alerts' | 'disks' | 'warranties' | 'security' | 'software';
  title: string;
  description: string;
}

const REPORTS: ReportDefinition[] = [
  {
    id: 'inventory',
    type: 'inventory',
    title: 'Inventário Patrimonial Oficial',
    description: 'Consolidação de ativos, números de patrimônio, fabricante, modelo, serial, IP e status.',
  },
  {
    id: 'changes',
    type: 'changes',
    title: 'Auditoria de Alterações de Hardware',
    description: 'Histórico completo de alterações detectadas, aprovadas e contestadas com justificativas e responsáveis.',
  },
  {
    id: 'health',
    type: 'health',
    title: 'Saúde e Disponibilidade de Equipamentos',
    description: 'Lista completa de equipamentos, status atual, saúde 0-100, conformidade, CPU, memória e disco.',
  },
  {
    id: 'alerts',
    type: 'alerts',
    title: 'Incidentes e Alertas Operacionais',
    description: 'Relatório de alertas disparados, severidades, status e histórico de resolução por empresa.',
  },
  {
    id: 'disks',
    type: 'disks',
    title: 'Saúde de Discos e Armazenamento (SMART)',
    description: 'Diagnóstico de discos físicos, uso de espaço, temperatura e alertas preventivos de falha.',
  },
  {
    id: 'warranties',
    type: 'warranties',
    title: 'Vigência de Garantias',
    description: 'Ativos com garantia ativa, vencendo nos próximos 30/90 dias ou expiradas.',
  },
  {
    id: 'security',
    type: 'security',
    title: 'Postura de Segurança de Endpoints',
    description: 'Status de antivírus/EDR, Firewall Windows, BitLocker, TPM e Secure Boot do parque.',
  },
  {
    id: 'software',
    type: 'software',
    title: 'Inventário de Softwares Instalados',
    description: 'Catálogo de softwares, versões e fornecedores para conformidade e licenciamento.',
  },
];

type ReportFormat = 'csv' | 'excel' | 'html';

const FORMAT_EXTENSION: Record<ReportFormat, string> = {
  csv: 'csv',
  excel: 'xls',
  html: 'html',
};

export function ReportsPage() {
  const { selectedCompanyId } = useAuth();
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleDownload = async (report: ReportDefinition, format: ReportFormat) => {
    const key = `${report.id}-${format}`;
    setDownloadingKey(key);
    setErrorMsg(null);
    try {
      const dateStr = new Date().toISOString().slice(0, 10);
      const ext = FORMAT_EXTENSION[format];
      await downloadFile(
        `/api/v1/reports/${report.type}`,
        `infrawatch-${report.type}-${dateStr}.${ext}`,
        {
          format,
          companyId: selectedCompanyId || undefined,
        }
      );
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
          Exporte relatórios gerenciais e de auditoria em CSV, Excel ou HTML pronto para impressão/PDF.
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
                onClick={() => void handleDownload(rep, 'excel')}
                className="iw-btn-secondary px-3 py-1.5 text-xs"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                {downloadingKey === `${rep.id}-excel` ? 'Gerando...' : 'Excel (.xls)'}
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
