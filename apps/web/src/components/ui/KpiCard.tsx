import { cn } from '@/lib/format';

interface KpiCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  icon: React.ReactNode;
  tone?: 'default' | 'normal' | 'attention' | 'warning' | 'critical' | 'info';
  onClick?: () => void;
}

const ICON_TONE: Record<NonNullable<KpiCardProps['tone']>, string> = {
  default: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  normal: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400',
  attention: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400',
  warning: 'bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-400',
  critical: 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-400',
  info: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400',
};

export function KpiCard({ title, value, subtitle, icon, tone = 'default', onClick }: KpiCardProps) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={cn(
        'iw-card flex items-start justify-between gap-3 p-4 text-left transition',
        onClick && 'hover:border-brand-400 dark:hover:border-brand-600 cursor-pointer'
      )}
    >
      <div className="min-w-0">
        <p className="truncate text-xs font-medium text-slate-500 dark:text-slate-400">{title}</p>
        <p className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-white">
          {value}
        </p>
        {subtitle && (
          <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
        )}
      </div>
      <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg', ICON_TONE[tone])}>
        {icon}
      </div>
    </Tag>
  );
}
