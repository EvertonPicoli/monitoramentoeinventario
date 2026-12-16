import {
  AlertCircle,
  AlertTriangle,
  BellOff,
  CheckCircle2,
  Clock,
  HelpCircle,
  Info,
  Lock,
  LockOpen,
  RefreshCw,
  ShieldAlert,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {
  ALERT_SEVERITY_LABEL,
  ALERT_STATUS_LABEL,
  cn,
  DEVICE_STATUS_LABEL,
  HARDWARE_CHANGE_STATUS_LABEL,
  SENSOR_AVAILABILITY_LABEL,
  TICKET_PRIORITY_LABEL,
  TICKET_STATUS_LABEL,
} from '@/lib/format';
import type {
  AlertSeverity,
  AlertStatus,
  DeviceStatus,
  DiskHealthRiskLevel,
  HardwareChangeStatus,
  SensorAvailabilityState,
  SupportTicketPriority,
  SupportTicketStatus,
} from '@/types/api';

type SemanticTone = 'normal' | 'attention' | 'warning' | 'critical' | 'unavailable' | 'info';

const TONE_CLASSES: Record<SemanticTone, string> = {
  normal:
    'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-300',
  attention:
    'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300',
  warning:
    'border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-900/70 dark:bg-orange-950/60 dark:text-orange-300',
  critical:
    'border-red-200 bg-red-50 text-red-800 dark:border-red-900/70 dark:bg-red-950/60 dark:text-red-300',
  unavailable:
    'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
  info:
    'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900/70 dark:bg-blue-950/60 dark:text-blue-300',
};

export function SemanticBadge({
  tone,
  label,
  icon,
  className,
}: {
  tone: SemanticTone;
  label: string;
  icon: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap',
        TONE_CLASSES[tone],
        className
      )}
    >
      <span className="shrink-0">{icon}</span>
      <span>{label}</span>
    </span>
  );
}

export function DeviceStatusBadge({ status }: { status: DeviceStatus }) {
  switch (status) {
    case 'Online':
      return <SemanticBadge tone="normal" label={DEVICE_STATUS_LABEL[status]} icon={<CheckCircle2 className="h-3.5 w-3.5" />} />;
    case 'Warning':
      return <SemanticBadge tone="warning" label={DEVICE_STATUS_LABEL[status]} icon={<AlertTriangle className="h-3.5 w-3.5" />} />;
    case 'Critical':
      return <SemanticBadge tone="critical" label={DEVICE_STATUS_LABEL[status]} icon={<XCircle className="h-3.5 w-3.5" />} />;
    case 'PendingApproval':
      return <SemanticBadge tone="attention" label={DEVICE_STATUS_LABEL[status]} icon={<Clock className="h-3.5 w-3.5" />} />;
    case 'Offline':
    default:
      return <SemanticBadge tone="unavailable" label={DEVICE_STATUS_LABEL[status] || status} icon={<WifiOff className="h-3.5 w-3.5" />} />;
  }
}

export function AlertSeverityBadge({ severity }: { severity: AlertSeverity }) {
  switch (severity) {
    case 'Critical':
      return <SemanticBadge tone="critical" label={ALERT_SEVERITY_LABEL[severity]} icon={<ShieldAlert className="h-3.5 w-3.5" />} />;
    case 'Warning':
      return <SemanticBadge tone="warning" label={ALERT_SEVERITY_LABEL[severity]} icon={<AlertTriangle className="h-3.5 w-3.5" />} />;
    case 'Attention':
      return <SemanticBadge tone="attention" label={ALERT_SEVERITY_LABEL[severity]} icon={<AlertCircle className="h-3.5 w-3.5" />} />;
    case 'Info':
    default:
      return <SemanticBadge tone="info" label={ALERT_SEVERITY_LABEL[severity] || severity} icon={<Info className="h-3.5 w-3.5" />} />;
  }
}

export function AlertStatusBadge({ status }: { status: AlertStatus }) {
  switch (status) {
    case 'Open':
      return <SemanticBadge tone="critical" label={ALERT_STATUS_LABEL[status]} icon={<AlertCircle className="h-3.5 w-3.5" />} />;
    case 'Acknowledged':
      return <SemanticBadge tone="attention" label={ALERT_STATUS_LABEL[status]} icon={<Clock className="h-3.5 w-3.5" />} />;
    case 'Resolved':
      return <SemanticBadge tone="normal" label={ALERT_STATUS_LABEL[status]} icon={<CheckCircle2 className="h-3.5 w-3.5" />} />;
    case 'Silenced':
    default:
      return <SemanticBadge tone="unavailable" label={ALERT_STATUS_LABEL[status] || status} icon={<BellOff className="h-3.5 w-3.5" />} />;
  }
}

export function HardwareChangeStatusBadge({ status }: { status: HardwareChangeStatus }) {
  switch (status) {
    case 'Approved':
    case 'Resolved':
      return <SemanticBadge tone="normal" label={HARDWARE_CHANGE_STATUS_LABEL[status]} icon={<CheckCircle2 className="h-3.5 w-3.5" />} />;
    case 'Contested':
      return <SemanticBadge tone="critical" label={HARDWARE_CHANGE_STATUS_LABEL[status]} icon={<XCircle className="h-3.5 w-3.5" />} />;
    case 'AwaitingAnalysis':
    case 'Investigating':
      return <SemanticBadge tone="warning" label={HARDWARE_CHANGE_STATUS_LABEL[status]} icon={<AlertTriangle className="h-3.5 w-3.5" />} />;
    case 'Detected':
    case 'AwaitingConfirmation':
      return <SemanticBadge tone="attention" label={HARDWARE_CHANGE_STATUS_LABEL[status]} icon={<Clock className="h-3.5 w-3.5" />} />;
    case 'Cancelled':
    default:
      return <SemanticBadge tone="unavailable" label={HARDWARE_CHANGE_STATUS_LABEL[status] || status} icon={<HelpCircle className="h-3.5 w-3.5" />} />;
  }
}

export function SensorAvailabilityBadge({ state }: { state: SensorAvailabilityState }) {
  switch (state) {
    case 'Available':
      return <SemanticBadge tone="normal" label={SENSOR_AVAILABILITY_LABEL[state]} icon={<CheckCircle2 className="h-3.5 w-3.5" />} />;
    case 'StaleReading':
      return <SemanticBadge tone="attention" label={SENSOR_AVAILABILITY_LABEL[state]} icon={<Clock className="h-3.5 w-3.5" />} />;
    case 'ReadError':
    case 'InvalidReading':
      return <SemanticBadge tone="critical" label={SENSOR_AVAILABILITY_LABEL[state]} icon={<XCircle className="h-3.5 w-3.5" />} />;
    case 'InsufficientPermission':
      return <SemanticBadge tone="warning" label={SENSOR_AVAILABILITY_LABEL[state]} icon={<AlertTriangle className="h-3.5 w-3.5" />} />;
    default:
      return <SemanticBadge tone="unavailable" label={SENSOR_AVAILABILITY_LABEL[state] || state} icon={<HelpCircle className="h-3.5 w-3.5" />} />;
  }
}

export function DiskRiskBadge({ riskLevel, className }: { riskLevel?: DiskHealthRiskLevel | string | null; className?: string }) {
  switch (riskLevel) {
    case 'Healthy':
      return (
        <SemanticBadge
          tone="normal"
          label="Saudável"
          icon={<CheckCircle2 className="h-3.5 w-3.5" />}
          className={className}
        />
      );
    case 'Attention':
      return (
        <SemanticBadge
          tone="attention"
          label="Atenção"
          icon={<AlertCircle className="h-3.5 w-3.5" />}
          className={className}
        />
      );
    case 'Warning':
      return (
        <SemanticBadge
          tone="warning"
          label="Risco Elevado"
          icon={<AlertTriangle className="h-3.5 w-3.5" />}
          className={className}
        />
      );
    case 'Critical':
      return (
        <SemanticBadge
          tone="critical"
          label="Falha Iminente"
          icon={<XCircle className="h-3.5 w-3.5" />}
          className={className}
        />
      );
    case 'Unknown':
    default:
      return (
        <SemanticBadge
          tone="unavailable"
          label="Indeterminado"
          icon={<HelpCircle className="h-3.5 w-3.5" />}
          className={className}
        />
      );
  }
}

export function BitLockerStatusBadge({
  status,
  className,
}: {
  status?: string | null;
  className?: string;
}) {
  const normalized = (status || '').trim().toLowerCase();
  if (
    normalized === 'protected' ||
    normalized === 'encrypted' ||
    normalized === 'fullyencrypted' ||
    normalized === 'on' ||
    normalized === 'protegido'
  ) {
    return (
      <SemanticBadge
        tone="normal"
        label="Protegido"
        icon={<Lock className="h-3.5 w-3.5" />}
        className={className}
      />
    );
  }
  if (
    normalized === 'encrypting' ||
    normalized === 'encryptioninprogress' ||
    normalized === 'criptografando'
  ) {
    return (
      <SemanticBadge
        tone="info"
        label="Criptografando"
        icon={<RefreshCw className="h-3.5 w-3.5" />}
        className={className}
      />
    );
  }
  if (
    normalized === 'unencrypted' ||
    normalized === 'decrypted' ||
    normalized === 'fullydecrypted' ||
    normalized === 'off' ||
    normalized === 'disabled' ||
    normalized === 'sem criptografia' ||
    normalized === 'notprotected'
  ) {
    return (
      <SemanticBadge
        tone="warning"
        label="Sem Criptografia"
        icon={<LockOpen className="h-3.5 w-3.5" />}
        className={className}
      />
    );
  }
  if (normalized === 'suspended' || normalized === 'suspenso' || normalized === 'decrypting') {
    return (
      <SemanticBadge
        tone="attention"
        label={normalized === 'decrypting' ? 'Descriptografando' : 'Suspenso'}
        icon={<AlertTriangle className="h-3.5 w-3.5" />}
        className={className}
      />
    );
  }
  return (
    <SemanticBadge
      tone="unavailable"
      label="Desconhecido"
      icon={<HelpCircle className="h-3.5 w-3.5" />}
      className={className}
    />
  );
}

export function TicketStatusBadge({
  status,
  className,
}: {
  status: SupportTicketStatus;
  className?: string;
}) {
  switch (status) {
    case 'Open':
      return (
        <SemanticBadge
          tone="critical"
          label={TICKET_STATUS_LABEL[status]}
          icon={<AlertCircle className="h-3.5 w-3.5" />}
          className={className}
        />
      );
    case 'InProgress':
      return (
        <SemanticBadge
          tone="info"
          label={TICKET_STATUS_LABEL[status]}
          icon={<RefreshCw className="h-3.5 w-3.5" />}
          className={className}
        />
      );
    case 'WaitingUser':
      return (
        <SemanticBadge
          tone="attention"
          label={TICKET_STATUS_LABEL[status]}
          icon={<Clock className="h-3.5 w-3.5" />}
          className={className}
        />
      );
    case 'Resolved':
      return (
        <SemanticBadge
          tone="normal"
          label={TICKET_STATUS_LABEL[status]}
          icon={<CheckCircle2 className="h-3.5 w-3.5" />}
          className={className}
        />
      );
    case 'Closed':
    default:
      return (
        <SemanticBadge
          tone="unavailable"
          label={TICKET_STATUS_LABEL[status] || status}
          icon={<CheckCircle2 className="h-3.5 w-3.5" />}
          className={className}
        />
      );
  }
}

export function TicketPriorityBadge({
  priority,
  className,
}: {
  priority: SupportTicketPriority;
  className?: string;
}) {
  switch (priority) {
    case 'Urgent':
      return (
        <SemanticBadge
          tone="critical"
          label={TICKET_PRIORITY_LABEL[priority]}
          icon={<ShieldAlert className="h-3.5 w-3.5" />}
          className={className}
        />
      );
    case 'High':
      return (
        <SemanticBadge
          tone="warning"
          label={TICKET_PRIORITY_LABEL[priority]}
          icon={<AlertTriangle className="h-3.5 w-3.5" />}
          className={className}
        />
      );
    case 'Normal':
      return (
        <SemanticBadge
          tone="info"
          label={TICKET_PRIORITY_LABEL[priority]}
          icon={<Info className="h-3.5 w-3.5" />}
          className={className}
        />
      );
    case 'Low':
    default:
      return (
        <SemanticBadge
          tone="unavailable"
          label={TICKET_PRIORITY_LABEL[priority] || priority}
          icon={<Clock className="h-3.5 w-3.5" />}
          className={className}
        />
      );
  }
}
