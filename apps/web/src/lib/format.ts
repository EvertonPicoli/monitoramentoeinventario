import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type {
  AlertSeverity,
  AlertStatus,
  DeviceStatus,
  HardwareChangeReason,
  HardwareChangeStatus,
  HardwareChangeType,
  HardwareComponentCategory,
  SensorAvailabilityState,
  SensorCategory,
  SupportTicketPriority,
  SupportTicketStatus,
} from '@/types/api';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatDate(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

export function formatRelativeTime(value?: string | null): string {
  if (!value) return 'Nunca';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const diffSeconds = Math.floor((Date.now() - date.getTime()) / 1000);

  if (diffSeconds < 0) return 'Agora';
  if (diffSeconds < 60) return `há ${diffSeconds}s`;
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `há ${diffMinutes} min`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `há ${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `há ${diffDays}d`;
  return formatDate(value);
}

export function formatBytes(bytes?: number | null): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes)) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, index);
  return `${value.toFixed(index >= 3 ? 2 : 1)} ${units[index]}`;
}

export function formatPercent(value?: number | null): string {
  if (value === undefined || value === null || Number.isNaN(value)) return '—';
  return `${value.toFixed(1)}%`;
}

export function formatTemp(value?: number | null): string {
  if (value === undefined || value === null || Number.isNaN(value)) return '—';
  return `${value.toFixed(1)} °C`;
}

export function formatUptime(seconds?: number | null): string {
  if (!seconds || seconds <= 0) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export const DEVICE_STATUS_LABEL: Record<DeviceStatus, string> = {
  Online: 'Online',
  Offline: 'Offline',
  Warning: 'Alerta',
  Critical: 'Crítico',
  PendingApproval: 'Aguardando Aprovação',
};

export const ALERT_SEVERITY_LABEL: Record<AlertSeverity, string> = {
  Info: 'Informação',
  Attention: 'Atenção',
  Warning: 'Alerta',
  Critical: 'Crítico',
};

export const ALERT_STATUS_LABEL: Record<AlertStatus, string> = {
  Open: 'Aberto',
  Acknowledged: 'Reconhecido',
  Resolved: 'Resolvido',
  Silenced: 'Silenciado',
};

export const HARDWARE_CHANGE_STATUS_LABEL: Record<HardwareChangeStatus, string> = {
  Detected: 'Detectada',
  AwaitingConfirmation: 'Aguardando Confirmação',
  AwaitingAnalysis: 'Aguardando Análise',
  Investigating: 'Em Investigação',
  Approved: 'Aprovada',
  Contested: 'Contestada',
  Resolved: 'Resolvida',
  Cancelled: 'Cancelada',
};

export const HARDWARE_CHANGE_TYPE_LABEL: Record<HardwareChangeType, string> = {
  Added: 'Adicionado',
  Removed: 'Removido',
  Replaced: 'Substituído',
  CapacityChanged: 'Capacidade Alterada',
  ModelChanged: 'Modelo Alterado',
  SerialChanged: 'Serial Alterado',
  SlotChanged: 'Slot Alterado',
  FirmwareChanged: 'Firmware Alterado',
  BiosUpdated: 'BIOS Atualizada',
  ConfigChanged: 'Configuração Alterada',
};

export const HARDWARE_CHANGE_REASON_LABEL: Record<HardwareChangeReason, string> = {
  Upgrade: 'Upgrade Planejado',
  DefectReplacement: 'Troca por Defeito',
  PreventiveMaintenance: 'Manutenção Preventiva',
  CorrectiveMaintenance: 'Manutenção Corretiva',
  Transfer: 'Transferência de Patrimônio',
  Warranty: 'Acionamento de Garantia',
  AuthorizedRemoval: 'Remoção Autorizada',
  UnauthorizedChange: 'Alteração Não Autorizada',
  InventoryError: 'Erro de Inventário',
  Other: 'Outro Motivo',
};

export const COMPONENT_CATEGORY_LABEL: Record<HardwareComponentCategory, string> = {
  Cpu: 'Processador',
  Motherboard: 'Placa-mãe',
  MemoryModule: 'Módulo de Memória',
  StorageDrive: 'Armazenamento',
  Gpu: 'Placa de Vídeo (GPU)',
  NetworkAdapter: 'Placa de Rede',
  Monitor: 'Monitor',
  Printer: 'Impressora',
  PciDevice: 'Dispositivo PCI',
  UsbPeripheral: 'Periférico USB',
  Controller: 'Controladora',
  Battery: 'Bateria',
  Ups: 'Nobreak (UPS)',
  Bios: 'BIOS/UEFI',
  Tpm: 'Módulo TPM',
  Psu: 'Fonte de Alimentação',
  Chassis: 'Gabinete',
  Cooler: 'Cooler',
  Fan: 'Ventoinha',
  Other: 'Outro',
};

export const SENSOR_CATEGORY_LABEL: Record<SensorCategory, string> = {
  Cpu: 'Processador',
  Memory: 'Memória',
  Storage: 'Armazenamento',
  Gpu: 'GPU',
  Network: 'Rede',
  Motherboard: 'Placa-mãe',
  Power: 'Energia',
  Thermal: 'Térmico',
  Cooling: 'Refrigeração',
  Battery: 'Bateria',
  Ups: 'Nobreak',
  OperatingSystem: 'Sistema Operacional',
  Security: 'Segurança',
  Virtualization: 'Virtualização',
  Process: 'Processos',
  Service: 'Serviços',
  Custom: 'Personalizado',
};

export const SENSOR_AVAILABILITY_LABEL: Record<SensorAvailabilityState, string> = {
  Available: 'Disponível',
  Unavailable: 'Indisponível',
  Unsupported: 'Não Suportado',
  InsufficientPermission: 'Sem Permissão',
  ReadError: 'Erro de Leitura',
  InvalidReading: 'Leitura Inválida',
  StaleReading: 'Leitura Antiga',
};

export const TICKET_STATUS_LABEL: Record<SupportTicketStatus, string> = {
  Open: 'Aberto',
  InProgress: 'Em Atendimento',
  WaitingUser: 'Aguardando Usuário',
  Resolved: 'Resolvido',
  Closed: 'Fechado',
};

export const TICKET_PRIORITY_LABEL: Record<SupportTicketPriority, string> = {
  Low: 'Baixa',
  Normal: 'Normal',
  High: 'Alta',
  Urgent: 'Urgente',
};

export function healthScoreColor(score: number): string {
  if (score >= 85) return 'text-emerald-600 dark:text-emerald-400';
  if (score >= 65) return 'text-amber-600 dark:text-amber-400';
  if (score >= 45) return 'text-orange-600 dark:text-orange-400';
  return 'text-red-600 dark:text-red-400';
}
