import { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Building2, ChevronRight, Search } from 'lucide-react';
import { cn } from '@/lib/format';
import { EmptyState } from '@/components/ui/EmptyState';

export interface CompanyCardMetric {
  label: string;
  value: string | number;
  tone?: 'default' | 'success' | 'warning' | 'danger' | 'muted';
}

export interface CompanyCardItem {
  id: string;
  name: string;
  legalName?: string | null;
  taxId?: string | null;
  metrics: CompanyCardMetric[];
  badgeText?: string | null;
  badgeTone?: 'warning' | 'danger' | 'info' | 'success';
  footerHint?: string;
}

interface CompanySelectorGridProps {
  companies: CompanyCardItem[];
  onSelectCompany: (companyId: string) => void;
  searchPlaceholder?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  actionLabel?: string;
}

const METRIC_TONE_CLASS: Record<NonNullable<CompanyCardMetric['tone']>, string> = {
  default: 'text-slate-900 dark:text-white',
  success: 'text-emerald-600 dark:text-emerald-400',
  warning: 'text-amber-600 dark:text-amber-400',
  danger: 'text-red-600 dark:text-red-400',
  muted: 'text-slate-500 dark:text-slate-400',
};

const BADGE_TONE_CLASS: Record<NonNullable<CompanyCardItem['badgeTone']>, string> = {
  warning: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  danger: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800',
  info: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
  success: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
};

export function CompanySelectorGrid({
  companies,
  onSelectCompany,
  searchPlaceholder = 'Buscar empresa por nome, razão social ou CNPJ...',
  emptyTitle = 'Nenhuma empresa encontrada',
  emptyDescription = 'Cadastre uma empresa ou ajuste o filtro de busca.',
  actionLabel = 'Ver computadores',
}: CompanySelectorGridProps) {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return companies;
    return companies.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.legalName ?? '').toLowerCase().includes(q) ||
        (c.taxId ?? '').toLowerCase().includes(q)
    );
  }, [companies, search]);

  return (
    <div className="space-y-4">
      <div className="iw-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={searchPlaceholder}
            className="iw-input pl-9"
          />
        </div>
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
          {filtered.length} {filtered.length === 1 ? 'empresa' : 'empresas'}
        </span>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title={emptyTitle}
          description={emptyDescription}
          icon={<Building2 className="h-6 w-6" />}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((company) => (
            <button
              key={company.id}
              type="button"
              onClick={() => onSelectCompany(company.id)}
              className="iw-card group flex flex-col justify-between p-5 text-left transition hover:border-brand-400 hover:shadow-md dark:hover:border-brand-600"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400">
                      <Building2 className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="truncate text-base font-bold text-slate-900 group-hover:text-brand-600 dark:text-white dark:group-hover:text-brand-400">
                        {company.name}
                      </h2>
                      {(company.legalName || company.taxId) && (
                        <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                          {[company.legalName, company.taxId].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                  </div>
                  {company.badgeText && (
                    <span
                      className={cn(
                        'shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
                        BADGE_TONE_CLASS[company.badgeTone ?? 'warning']
                      )}
                    >
                      {company.badgeText}
                    </span>
                  )}
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                  {company.metrics.slice(0, 3).map((m) => (
                    <div key={m.label} className="min-w-0">
                      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">{m.label}</p>
                      <p className={cn('mt-0.5 font-mono text-sm font-bold tabular-nums', METRIC_TONE_CLASS[m.tone ?? 'default'])}>
                        {m.value}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs font-semibold text-brand-600 dark:border-slate-800 dark:text-brand-400">
                <span className="truncate text-slate-500 font-normal dark:text-slate-400">
                  {company.footerHint || 'Clique para abrir'}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 group-hover:translate-x-0.5 transition">
                  {actionLabel}
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export interface HierarchyCrumb {
  label: string;
  onClick?: () => void;
}

export function HierarchyBreadcrumb({
  crumbs,
  backLabel,
  onBack,
  rightSlot,
}: {
  crumbs: HierarchyCrumb[];
  backLabel: string;
  onBack: () => void;
  rightSlot?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {backLabel}
        </button>
        <nav className="flex flex-wrap items-center gap-1 text-xs" aria-label="Navegação hierárquica">
          {crumbs.map((c, idx) => {
            const isLast = idx === crumbs.length - 1;
            return (
              <span key={`${c.label}-${idx}`} className="inline-flex items-center gap-1">
                {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-slate-400" />}
                {c.onClick && !isLast ? (
                  <button
                    type="button"
                    onClick={c.onClick}
                    className="font-medium text-slate-500 hover:text-brand-600 dark:text-slate-400 dark:hover:text-brand-400"
                  >
                    {c.label}
                  </button>
                ) : (
                  <span className="font-semibold text-slate-900 dark:text-white">{c.label}</span>
                )}
              </span>
            );
          })}
        </nav>
      </div>
      {rightSlot && <div className="flex flex-wrap items-center gap-2">{rightSlot}</div>}
    </div>
  );
}
