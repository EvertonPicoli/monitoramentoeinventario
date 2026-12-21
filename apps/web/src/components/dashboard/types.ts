import type { Company, DeviceSummary, DiskHealthItem } from '@/types/api';

export interface DiskHealthListResponse {
  totalDisks?: number;
  healthyCount?: number;
  attentionCount?: number;
  warningCount?: number;
  criticalCount?: number;
  unknownCount?: number;
  totalBadBlocks?: number;
  totalReadWriteErrors?: number;
  protectedBitLockerCount?: number;
  unprotectedBitLockerCount?: number;
  disks?: Array<DiskHealthItem & { companyId?: string; deviceDisplayName?: string | null }>;
}

export interface EnrichedDevice extends DeviceSummary {
  worstDisk?: DiskHealthItem | null;
  deviceBadBlocks: number;
  disksCount: number;
}

export interface CompanyNocGroup {
  company: Company;
  devices: EnrichedDevice[];
  totalDevices: number;
  onlineCount: number;
  warningCount: number;
  criticalCount: number;
  offlineCount: number;
  avgHealthScore: number;
  avgCpuPercent: number | null;
  avgMemoryPercent: number | null;
  maxTemperatureC: number | null;
  totalOpenAlerts: number;
  totalPendingChanges: number;
  totalBadBlocks: number;
  disksAtRiskCount: number;
  hasRisk: boolean;
}
