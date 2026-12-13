export type DeviceStatus = 'Online' | 'Offline' | 'Warning' | 'Critical' | 'PendingApproval';

export type AlertSeverity = 'Info' | 'Attention' | 'Warning' | 'Critical';

export type AlertStatus = 'Open' | 'Acknowledged' | 'Resolved' | 'Silenced';

export type SensorCategory =
  | 'Cpu'
  | 'Memory'
  | 'Storage'
  | 'Gpu'
  | 'Network'
  | 'Motherboard'
  | 'Power'
  | 'Thermal'
  | 'Cooling'
  | 'Battery'
  | 'Ups'
  | 'OperatingSystem'
  | 'Security'
  | 'Virtualization'
  | 'Process'
  | 'Service'
  | 'Custom';

export type SensorType =
  | 'Temperature'
  | 'Load'
  | 'Voltage'
  | 'Current'
  | 'Power'
  | 'Frequency'
  | 'FanSpeed'
  | 'DataSize'
  | 'Throughput'
  | 'Latency'
  | 'Percentage'
  | 'Count'
  | 'Status'
  | 'Boolean'
  | 'Duration'
  | 'Health'
  | 'WearLevel'
  | 'ErrorCount'
  | 'Other';

export type SensorAvailabilityState =
  | 'Available'
  | 'Unavailable'
  | 'Unsupported'
  | 'InsufficientPermission'
  | 'ReadError'
  | 'InvalidReading'
  | 'StaleReading';

export type SensorQuality = 'Good' | 'Uncertain' | 'Degraded' | 'Bad' | 'Simulated' | 'Unknown';

export type HardwareComponentCategory =
  | 'Cpu'
  | 'Motherboard'
  | 'MemoryModule'
  | 'StorageDrive'
  | 'Gpu'
  | 'NetworkAdapter'
  | 'Monitor'
  | 'Printer'
  | 'PciDevice'
  | 'UsbPeripheral'
  | 'Controller'
  | 'Battery'
  | 'Ups'
  | 'Bios'
  | 'Tpm'
  | 'Psu'
  | 'Chassis'
  | 'Cooler'
  | 'Fan'
  | 'Other';

export type HardwareChangeType =
  | 'Added'
  | 'Removed'
  | 'Replaced'
  | 'CapacityChanged'
  | 'ModelChanged'
  | 'SerialChanged'
  | 'SlotChanged'
  | 'FirmwareChanged'
  | 'BiosUpdated'
  | 'ConfigChanged';

export type HardwareChangeStatus =
  | 'Detected'
  | 'AwaitingConfirmation'
  | 'AwaitingAnalysis'
  | 'Investigating'
  | 'Approved'
  | 'Contested'
  | 'Resolved'
  | 'Cancelled';

export type HardwareChangeReason =
  | 'Upgrade'
  | 'DefectReplacement'
  | 'PreventiveMaintenance'
  | 'CorrectiveMaintenance'
  | 'Transfer'
  | 'Warranty'
  | 'AuthorizedRemoval'
  | 'UnauthorizedChange'
  | 'InventoryError'
  | 'Other';

export type MonitoringProfile = 'Eco' | 'Standard' | 'Intensive' | 'Server' | 'Custom';

export type TimeRangePreset = '15m' | '1h' | '6h' | '24h' | '7d' | '30d' | '90d';

export interface PagedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasPreviousPage: boolean;
  hasNextPage: boolean;
}

export interface ApiErrorResponse {
  code?: string;
  message?: string;
  statusCode?: number;
  traceId?: string;
  timestampUtc?: string;
  validationErrors?: Record<string, string[]>;
}

export interface AuthStatusResponse {
  hasAdmin: boolean;
  version?: string;
  environment?: string;
}

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  role: string;
  tenantId?: string | null;
  companyName?: string | null;
}

export interface AuthResponse {
  accessToken: string;
  expiresAtUtc?: string;
  user: AuthUser;
}

export interface DashboardSummary {
  totalCompanies: number;
  totalDevices: number;
  onlineDevices: number;
  offlineDevices: number;
  warningDevices: number;
  criticalDevices: number;
  devicesWithoutApprovedInventory: number;
  pendingHardwareChanges: number;
  openAlerts: number;
  disksAtRisk: number;
  highTemperatureDevices: number;
  fullDiskDevices: number;
  antivirusDisabledDevices: number;
  expiringWarranties: number;
  averageHealthScore?: number;
  osDistribution: Array<{ name: string; count: number }>;
  statusDistribution?: Array<{ status: string; count: number }>;
  healthTrend: Array<{ timestampUtc: string; averageHealth: number; onlineCount?: number }>;
  recentIncidents: Array<{
    id: string;
    title: string;
    deviceName: string;
    deviceId?: string;
    companyName?: string;
    severity: AlertSeverity;
    status: AlertStatus;
    occurredAtUtc: string;
  }>;
}

export interface Company {
  id: string;
  name: string;
  tradeName?: string;
  document?: string;
  code?: string;
  isActive: boolean;
  deviceCount?: number;
  siteCount?: number;
  createdAtUtc?: string;
}

export interface EnrollmentTokenResponse {
  id?: string;
  token: string;
  companyId: string;
  companyName?: string;
  siteId?: string | null;
  expiresAtUtc: string;
  maxUses?: number | null;
  installCommand?: string;
}

export interface Site {
  id: string;
  companyId: string;
  companyName?: string;
  name: string;
  city?: string;
  state?: string;
  address?: string;
  deviceCount?: number;
  sectors?: Sector[];
}

export interface Sector {
  id: string;
  siteId: string;
  name: string;
  costCenter?: string;
}

export interface DeviceSummary {
  id: string;
  hostname: string;
  displayName?: string;
  companyId: string;
  companyName?: string;
  siteId?: string | null;
  siteName?: string | null;
  sectorName?: string | null;
  deviceType?: string;
  operatingSystem?: string;
  osVersion?: string;
  ipAddress?: string;
  status: DeviceStatus;
  healthScore: number;
  cpuUsagePercent?: number | null;
  memoryUsagePercent?: number | null;
  maxTemperatureC?: number | null;
  diskUsagePercent?: number | null;
  openAlertsCount: number;
  pendingChangesCount: number;
  inventoryApproved: boolean;
  lastSeenUtc?: string | null;
  agentVersion?: string | null;
  monitoringProfile?: MonitoringProfile;
}

export interface DeviceDetail extends DeviceSummary {
  manufacturer?: string;
  model?: string;
  serialNumber?: string;
  domain?: string;
  fqdn?: string;
  macAddress?: string;
  uptimeSeconds?: number | null;
  architecture?: string;
  assetTag?: string;
  invoiceNumber?: string;
  costCenter?: string;
  warrantyExpiresAtUtc?: string | null;
  assignedUser?: string;
  notes?: string;
  cpuModel?: string;
  cpuCores?: number;
  cpuThreads?: number;
  totalMemoryBytes?: number;
  antivirusStatus?: string;
  firewallEnabled?: boolean;
  bitLockerStatus?: string;
  tpmVersion?: string;
  secureBootEnabled?: boolean;
  pendingUpdatesCount?: number;
  collectionIntervalSeconds?: number;
}

export interface SensorNode {
  id: string;
  deviceId: string;
  deviceName?: string;
  componentName: string;
  groupName: string;
  name: string;
  sensorKey: string;
  category: SensorCategory;
  sensorType: SensorType;
  unit?: string;
  currentValue?: number | null;
  stringValue?: string | null;
  minValue?: number | null;
  maxValue?: number | null;
  warningThreshold?: number | null;
  criticalThreshold?: number | null;
  availability: SensorAvailabilityState;
  quality: SensorQuality;
  lastCollectedAtUtc?: string | null;
  isFavorite?: boolean;
}

export interface SensorTreeDevice {
  deviceId: string;
  deviceName: string;
  companyName?: string;
  status: DeviceStatus;
  components: Array<{
    componentName: string;
    groups: Array<{
      groupName: string;
      sensors: SensorNode[];
    }>;
  }>;
}

export interface TelemetryPoint {
  timestampUtc: string;
  value: number | null;
  minValue?: number | null;
  maxValue?: number | null;
  availability?: SensorAvailabilityState;
}

export interface HardwareComponentItem {
  id: string;
  deviceId: string;
  deviceName?: string;
  category: HardwareComponentCategory;
  name: string;
  manufacturer?: string;
  model?: string;
  serialNumber?: string;
  slot?: string;
  capacityText?: string;
  firmwareVersion?: string;
  isManual: boolean;
  isApproved: boolean;
  detectedAtUtc?: string;
  notes?: string;
}

export interface InventoryAssetRecord {
  deviceId: string;
  hostname: string;
  companyName?: string;
  siteName?: string;
  assetTag?: string;
  invoiceNumber?: string;
  supplier?: string;
  purchaseDateUtc?: string | null;
  warrantyExpiresAtUtc?: string | null;
  costCenter?: string;
  assignedUser?: string;
  inventoryApproved: boolean;
  approvedAtUtc?: string | null;
  approvedBy?: string | null;
  detectedComponentsCount: number;
  approvedComponentsCount: number;
  manualComponentsCount: number;
  detectedComponents?: HardwareComponentItem[];
  approvedComponents?: HardwareComponentItem[];
}

export interface HardwareChangeItem {
  id: string;
  deviceId: string;
  deviceName: string;
  companyName?: string;
  componentCategory: HardwareComponentCategory;
  componentName: string;
  changeType: HardwareChangeType;
  status: HardwareChangeStatus;
  confidenceScore: number;
  confirmationsCount?: number;
  previousValue?: string | null;
  currentValue?: string | null;
  previousDetails?: Record<string, string | null>;
  currentDetails?: Record<string, string | null>;
  detectedAtUtc: string;
  resolvedAtUtc?: string | null;
  reason?: HardwareChangeReason | null;
  decisionNotes?: string | null;
  responsibleName?: string | null;
}

export interface AlertItem {
  id: string;
  deviceId?: string;
  deviceName?: string;
  companyName?: string;
  ruleId?: string;
  ruleName?: string;
  title: string;
  message: string;
  severity: AlertSeverity;
  status: AlertStatus;
  metricValue?: number | null;
  thresholdValue?: number | null;
  unit?: string;
  triggeredAtUtc: string;
  acknowledgedAtUtc?: string | null;
  acknowledgedBy?: string | null;
  resolvedAtUtc?: string | null;
  silencedUntilUtc?: string | null;
}

export interface AlertRuleItem {
  id: string;
  name: string;
  description?: string;
  sensorCategory: SensorCategory;
  metricKey: string;
  operator: string;
  threshold: number;
  durationSeconds: number;
  severity: AlertSeverity;
  isEnabled: boolean;
  companyId?: string | null;
}

export interface DeviceEventItem {
  id: string;
  deviceId: string;
  deviceName?: string;
  companyName?: string;
  source: string;
  logName?: string;
  eventCode?: number;
  level: string;
  message: string;
  occurredAtUtc: string;
}

export interface AgentDiagnosticItem {
  id: string;
  deviceId: string;
  deviceName: string;
  companyName?: string;
  agentVersion: string;
  status: DeviceStatus;
  offlineQueueDepth: number;
  failedSensorsCount: number;
  agentCpuPercent?: number | null;
  agentMemoryMb?: number | null;
  lastHeartbeatUtc?: string | null;
  lastSyncError?: string | null;
  latencyMs?: number | null;
}

export interface SoftwareInventoryItem {
  id: string;
  deviceId?: string;
  deviceName?: string;
  name: string;
  publisher?: string;
  version?: string;
  installDate?: string;
  installedCount?: number;
  architecture?: string;
}

export interface MaintenanceItem {
  id: string;
  deviceId: string;
  deviceName: string;
  companyName?: string;
  type: 'Preventive' | 'Corrective' | 'Upgrade' | 'Inspection';
  title: string;
  description: string;
  technicianName: string;
  cost?: number | null;
  status: 'Scheduled' | 'InProgress' | 'Completed' | 'Cancelled';
  scheduledForUtc?: string | null;
  completedAtUtc?: string | null;
  createdAtUtc: string;
}

export interface WarrantyItem {
  deviceId: string;
  deviceName: string;
  companyName?: string;
  assetTag?: string;
  manufacturer?: string;
  model?: string;
  serialNumber?: string;
  invoiceNumber?: string;
  supplier?: string;
  warrantyExpiresAtUtc?: string | null;
  daysRemaining?: number | null;
  status: 'Active' | 'ExpiringSoon' | 'Expired' | 'Unknown';
}

export interface WindowsServiceItem {
  id: string;
  deviceId: string;
  deviceName: string;
  serviceName: string;
  displayName: string;
  status: string;
  startType: string;
  isCritical?: boolean;
  roleCategory?: string;
}

export interface BackupJobItem {
  id: string;
  deviceId: string;
  deviceName: string;
  companyName?: string;
  jobName: string;
  provider: string;
  lastRunUtc?: string | null;
  nextRunUtc?: string | null;
  status: 'Success' | 'Warning' | 'Failed' | 'Running' | 'Unknown';
  sizeBytes?: number | null;
  message?: string;
}

export interface AgentItem {
  deviceId: string;
  hostname: string;
  companyName?: string;
  agentVersion: string;
  targetVersion?: string;
  status: DeviceStatus;
  monitoringProfile: MonitoringProfile;
  lastHeartbeatUtc?: string | null;
  updateStatus?: string;
  osVersion?: string;
}

export interface UserItem {
  id: string;
  fullName: string;
  email: string;
  role: string;
  companyId?: string | null;
  companyName?: string | null;
  isActive: boolean;
  lastLoginUtc?: string | null;
  createdAtUtc?: string;
}

export interface AuditLogItem {
  id: string;
  timestampUtc: string;
  actorName: string;
  actorEmail?: string;
  action: string;
  entityType: string;
  entityId?: string;
  companyName?: string;
  ipAddress?: string;
  details?: string;
}

export interface PlatformHealth {
  status: string;
  checkedAtUtc?: string;
  uptimeSeconds?: number;
  databaseStatus?: string;
  signalRConnections?: number;
  activeAgents?: number;
  queueBacklog?: number;
  version?: string;
  checks?: Array<{ name: string; status: string; durationMs?: number; description?: string }>;
}

export interface PlatformSettings {
  retentionTelemetryDays: number;
  retentionEventsDays: number;
  retentionAuditDays: number;
  offlineThresholdSeconds: number;
  defaultMonitoringProfile: MonitoringProfile;
  hardwareChangeConfirmationsRequired: number;
  allowSelfEnrollment: boolean;
}
