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
  hasAdminUser?: boolean;
  hasAdmin?: boolean;
  mfaSupported?: boolean;
  platformVersion?: string;
  version?: string;
  environment?: string;
}

export interface AuthUser {
  id: string;
  tenantId?: string | null;
  companyId?: string | null;
  scopedCompanyId?: string | null;
  fullName: string;
  email: string;
  isSuperAdmin?: boolean;
  mfaEnabled?: boolean;
  roles?: string[];
  permissions?: string[];
  role?: string;
  companyName?: string | null;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken?: string;
  expiresAtUtc?: string;
  requiresMfa?: boolean;
  user: AuthUser;
}

export interface DashboardSummary {
  generatedAtUtc?: string;
  fleet?: {
    totalDevices?: number;
    online?: number;
    offline?: number;
    warning?: number;
    critical?: number;
    servers?: number;
    workstations?: number;
    pendingReboot?: number;
  };
  scores?: {
    averageOperationalHealth?: number;
    averagePatrimonialCompliance?: number;
  };
  alerts?: {
    totalOpen?: number;
    critical?: number;
    warning?: number;
    attention?: number;
    info?: number;
  };
  inventory?: {
    pendingHardwareChangesCount?: number;
    recentPendingChanges?: Array<{
      id: string;
      deviceId: string;
      summary: string;
      status: HardwareChangeStatus;
      confidenceScore: number;
      detectedAtUtc: string;
    }>;
    expiringWarranties30Days?: number;
    devicesWithoutApprovedInventory?: number;
  };
  diagnostics?: {
    activeHighSeverityFindings?: number;
  };
  topRiskDevices?: Array<{
    id: string;
    hostname: string;
    status: DeviceStatus;
    lastHealthScore?: number | null;
    lastComplianceScore?: number | null;
    lastCpuUsagePercent?: number | null;
    lastMemoryUsagePercent?: number | null;
    lastHighestDiskUsagePercent?: number | null;
  }>;
  osDistribution?: Array<{ name: string; count: number }>;
  healthTrend?: Array<{ timestampUtc: string; averageHealth: number; onlineCount?: number }>;
  recentIncidents?: Array<{
    id: string;
    title: string;
    deviceName?: string;
    deviceHostname?: string;
    deviceId?: string;
    companyName?: string;
    severity: AlertSeverity;
    status: AlertStatus;
    occurredAtUtc?: string;
    openedAtUtc?: string;
  }>;
  storageHealth?: StorageHealthSummary;
  supportTickets?: DashboardSupportTicketsSummary;
}

export interface Company {
  id: string;
  tenantId?: string;
  name: string;
  legalName?: string | null;
  taxId?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  isActive: boolean;
  sitesCount?: number;
  departmentsCount?: number;
  devicesCount?: number;
  createdAtUtc?: string;
  usbStorageBlocked?: boolean;
  usbUnlockDurationMinutes?: number;
  hasUsbPassword?: boolean;
  usbPolicyUpdatedAtUtc?: string | null;
}

export interface EnrollmentTokenResponse {
  id: string;
  companyId: string;
  plainToken: string;
  token?: string;
  tokenPrefix?: string;
  maxUses: number;
  expiresAtUtc: string;
  installCommand?: string;
}

export interface Department {
  id: string;
  companyId: string;
  siteId?: string | null;
  name: string;
  costCenter?: string | null;
  managerName?: string | null;
}

export interface Site {
  id: string;
  companyId: string;
  companyName?: string;
  name: string;
  code?: string | null;
  city?: string | null;
  state?: string | null;
  address?: string | null;
  timeZone?: string;
  deviceCount?: number;
  departments?: Department[];
  sectors?: Sector[];
}

export interface Sector {
  id: string;
  siteId?: string | null;
  name: string;
  costCenter?: string | null;
  managerName?: string | null;
}

export interface DeviceSummary {
  id: string;
  hostname: string;
  fqdn?: string | null;
  displayName?: string | null;
  assetTag?: string | null;
  companyId: string;
  companyName?: string;
  siteId?: string | null;
  siteName?: string | null;
  departmentId?: string | null;
  sectorName?: string | null;
  deviceType?: string;
  isServer?: boolean;
  operatingSystem?: string;
  osVersion?: string;
  manufacturer?: string | null;
  model?: string | null;
  serialNumber?: string | null;
  primaryIpAddress?: string | null;
  ipAddress?: string | null;
  loggedInUser?: string | null;
  assignedUser?: string | null;
  pendingReboot?: boolean;
  status: DeviceStatus;
  lastHealthScore?: number | null;
  lastComplianceScore?: number | null;
  healthScore?: number | null;
  lastCpuUsagePercent?: number | null;
  cpuUsagePercent?: number | null;
  lastMemoryUsagePercent?: number | null;
  memoryUsagePercent?: number | null;
  maxTemperatureC?: number | null;
  lastHighestDiskUsagePercent?: number | null;
  diskUsagePercent?: number | null;
  openAlertsCount?: number;
  pendingChangesCount?: number;
  inventoryApproved?: boolean;
  lastSeenAtUtc?: string | null;
  lastSeenUtc?: string | null;
  agentVersion?: string | null;
  monitoringProfile?: MonitoringProfile;
}

export interface AgentInstallationDto {
  id?: string;
  deviceId?: string;
  agentVersion?: string | null;
  lastHeartbeatAtUtc?: string | null;
  lastSyncAtUtc?: string | null;
  status?: string;
}

export interface SecurityPostureRecordDto {
  id?: string;
  antivirusName?: string | null;
  antivirusEnabled?: boolean | null;
  antivirusUpToDate?: boolean | null;
  firewallEnabled?: boolean | null;
  bitLockerEnabled?: boolean | null;
  bitLockerStatus?: string | null;
  tpmPresent?: boolean | null;
  tpmVersion?: string | null;
  secureBootEnabled?: boolean | null;
  pendingUpdatesCount?: number | null;
  collectedAtUtc?: string | null;
}

export interface HealthScoreRecordDto {
  id?: string;
  operationalScore?: number | null;
  complianceScore?: number | null;
  overallScore?: number | null;
  calculatedAtUtc?: string | null;
}

export interface DeviceDetail extends DeviceSummary {
  company?: { id: string; name: string } | null;
  site?: { id: string; name: string } | null;
  department?: { id: string; name: string } | null;
  domain?: string;
  macAddress?: string;
  uptimeSeconds?: number | null;
  architecture?: string;
  invoiceNumber?: string;
  costCenter?: string;
  warrantyExpiresAtUtc?: string | null;
  notes?: string | null;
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
  requestImmediateInventory?: boolean;
  requestDiagnostics?: boolean;
}

export interface DeviceDetailEnvelope {
  device: DeviceDetail;
  agent?: AgentInstallationDto | null;
  hasOfficialInventory?: boolean;
  openAlertsCount?: number;
  latestSecurityPosture?: SecurityPostureRecordDto | null;
  latestHealth?: HealthScoreRecordDto | null;
}

export interface SensorNode {
  id: string;
  deviceId: string;
  deviceName?: string;
  componentName?: string;
  groupName?: string;
  hardwarePath?: string | null;
  sourceProvider?: string | null;
  name: string;
  sensorKey: string;
  category: SensorCategory | string;
  sensorType: SensorType | string;
  unit?: string | null;
  lastNumericValue?: number | null;
  currentValue?: number | null;
  lastTextValue?: string | null;
  stringValue?: string | null;
  minValue?: number | null;
  maxValue?: number | null;
  warningThreshold?: number | null;
  criticalThreshold?: number | null;
  lastAvailabilityState?: SensorAvailabilityState;
  availability?: SensorAvailabilityState;
  lastQuality?: SensorQuality;
  quality?: SensorQuality;
  lastCollectedAtUtc?: string | null;
  isFavorite?: boolean;
  isEnabled?: boolean;
}

export interface SensorTreeCategoryGroup {
  category: string;
  count: number;
  sensors: SensorNode[];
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

export interface SensorReadingDto {
  collectedAtUtc: string;
  numericValue?: number | null;
  textValue?: string | null;
  availabilityState?: SensorAvailabilityState;
  quality?: SensorQuality;
  statusMessage?: string | null;
}

export interface TelemetryPoint {
  timestampUtc: string;
  value: number | null;
  minValue?: number | null;
  maxValue?: number | null;
  sampleCount?: number;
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
  capacityBytes?: number | null;
  speedMhz?: number | null;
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

export interface HardwareChangeLineItem {
  id: string;
  category?: HardwareComponentCategory | string;
  changeType: HardwareChangeType | string;
  componentKey?: string | null;
  componentName?: string | null;
  description?: string | null;
  confidenceScore?: number;
  oldSummary?: string | null;
  newSummary?: string | null;
  previousValueJson?: string | null;
  newValueJson?: string | null;
}

export interface HardwareChangeItem {
  id: string;
  deviceId: string;
  deviceHostname?: string | null;
  deviceName?: string | null;
  companyName?: string | null;
  summary?: string | null;
  componentCategory?: HardwareComponentCategory;
  componentName?: string;
  changeType?: HardwareChangeType;
  status: HardwareChangeStatus;
  confidenceScore: number;
  confirmationCount?: number;
  requiredConfirmations?: number;
  version?: number;
  previousValue?: string | null;
  currentValue?: string | null;
  detectedAtUtc: string;
  lastObservedAtUtc?: string | null;
  reviewedAtUtc?: string | null;
  reviewedByName?: string | null;
  resolvedAtUtc?: string | null;
  reason?: HardwareChangeReason | null;
  justification?: string | null;
  decisionNotes?: string | null;
  responsiblePerson?: string | null;
  responsibleName?: string | null;
  items?: HardwareChangeLineItem[];
}

export interface AlertItem {
  id: string;
  deviceId?: string;
  deviceHostname?: string | null;
  deviceName?: string | null;
  companyName?: string | null;
  sensorId?: string | null;
  ruleId?: string;
  ruleName?: string;
  category?: string;
  title: string;
  message: string;
  severity: AlertSeverity;
  status: AlertStatus;
  currentValue?: number | null;
  metricValue?: number | null;
  thresholdValue?: number | null;
  triggerCount?: number;
  unit?: string;
  openedAtUtc?: string;
  triggeredAtUtc?: string;
  lastTriggeredAtUtc?: string;
  acknowledgedAtUtc?: string | null;
  acknowledgedBy?: string | null;
  resolvedAtUtc?: string | null;
  silencedUntilUtc?: string | null;
  resolutionNotes?: string | null;
}

export interface AlertRuleItem {
  id: string;
  name: string;
  description?: string | null;
  ruleType: string;
  sensorCategory?: SensorCategory | null;
  sensorType?: SensorType | null;
  sensorKeyPattern?: string | null;
  thresholdValue?: number | null;
  hysteresisValue?: number | null;
  cooldownMinutes?: number;
  severity: AlertSeverity;
  isEnabled: boolean;
  companyId?: string | null;
  scopedCompanyId?: string | null;
  deviceId?: string | null;
}

export interface DeviceEventItem {
  id: string;
  deviceId: string;
  deviceHostname?: string | null;
  deviceName?: string | null;
  companyName?: string | null;
  channel?: string | null;
  logName?: string | null;
  source: string;
  eventCode?: number | null;
  severity?: AlertSeverity | string | null;
  level?: string | null;
  category?: string | null;
  title?: string | null;
  message: string;
  occurrenceCount?: number | null;
  occurredAtUtc: string;
  analysisTitle?: string | null;
  analysisExplanation?: string | null;
  recommendedAction?: string | null;
}

export interface EventFailurePattern {
  source: string;
  eventCode?: number | null;
  channel?: string | null;
  category?: string | null;
  maxSeverity?: AlertSeverity | string | null;
  severity?: AlertSeverity | string | null;
  count: number;
  affectedDevicesCount?: number;
  lastOccurredAtUtc?: string | null;
  sampleMessage?: string | null;
  analysisTitle: string;
  analysisExplanation: string;
  recommendedAction: string;
}

export interface EventAnalysisSummary {
  totalEvents: number;
  affectedDevicesCount: number;
  criticalCount: number;
  warningCount?: number;
  attentionCount?: number;
  infoCount?: number;
  crashCount: number;
  hardwareErrorCount?: number;
  storageErrorCount?: number;
  serviceFailureCount?: number;
  appCrashCount?: number;
  hardwareAndDiskCount?: number;
  serviceAndAppCount?: number;
}

export interface EventAnalysisResponse {
  summary: EventAnalysisSummary;
  topFailurePatterns: EventFailurePattern[];
  byCategory?: Array<{ category: string; count: number }>;
  byChannel?: Array<{ channel: string; count: number }>;
  generatedAtUtc?: string;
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
  lastRunAtUtc?: string | null;
  nextRunUtc?: string | null;
  status: 'Success' | 'Warning' | 'Failed' | 'Running' | 'Unknown';
  lastStatus?: string | null;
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

export interface UserRoleRef {
  code: string;
  name: string;
}

export interface UserItem {
  id: string;
  tenantId?: string;
  fullName: string;
  email: string;
  role?: string;
  roles?: Array<UserRoleRef | string>;
  isSuperAdmin?: boolean;
  mfaEnabled?: boolean;
  companyId?: string | null;
  scopedCompanyId?: string | null;
  companyName?: string | null;
  isActive: boolean;
  lastLoginAtUtc?: string | null;
  lastLoginUtc?: string | null;
  createdAtUtc?: string;
}

export interface AuditLogItem {
  id: string;
  occurredAtUtc?: string;
  timestampUtc?: string;
  actorName?: string | null;
  actorEmail?: string | null;
  userName?: string | null;
  userEmail?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  companyName?: string | null;
  ipAddress?: string | null;
  details?: string | null;
  metadataJson?: string | null;
}

export interface PlatformObservability {
  timestampUtc?: string;
  databaseProvider?: string;
  counts?: {
    devices?: number;
    sensors?: number;
    readingsLastHour?: number;
    heartbeatsLastHour?: number;
    pendingNotifications?: number;
    failedNotifications?: number;
  };
}

export interface SystemSettingItem {
  id?: string;
  key: string;
  value: string;
  category: string;
  description?: string | null;
  isSecret?: boolean;
  updatedAtUtc?: string;
}

export interface SettingsListResponse {
  settings: SystemSettingItem[];
  notificationChannels?: Array<{
    id: string;
    name: string;
    channelType: string;
    target?: string | null;
    minimumSeverity: AlertSeverity;
    isEnabled: boolean;
  }>;
}

export interface PlatformSettings {
  retentionTelemetryDays: number;
  retentionHostMetricsDays: number;
  retentionInterfaceMetricsDays: number;
  retentionInventorySnapshotsDays: number;
  retentionAlertsDays: number;
  retentionEventsDays: number;
  retentionAuditDays: number;
  offlineThresholdSeconds: number;
  defaultMonitoringProfile: MonitoringProfile;
  hardwareChangeConfirmationsRequired: number;
  allowSelfEnrollment: boolean;
}

// ============================================================================
// Acesso Remoto Gráfico (alinhado a RemoteAccessContracts.cs)
// ============================================================================

export type RemoteSessionStatus = 'Pending' | 'Active' | 'Ended' | 'Failed' | 'Rejected';

export type RemoteInputType =
  | 'MouseMove'
  | 'MouseDown'
  | 'MouseUp'
  | 'MouseWheel'
  | 'KeyDown'
  | 'KeyUp'
  | 'SpecialKey';

export type RemoteMouseButton = 'Left' | 'Right' | 'Middle';

export interface RemoteStreamSettings {
  quality: number;
  maxFps: number;
  scalePercent: number;
  monitorIndex: number;
}

export interface RemoteMonitorInfo {
  index: number;
  deviceName: string;
  width: number;
  height: number;
  isPrimary: boolean;
}

export interface RemoteFrame {
  sessionId: string;
  width: number;
  height: number;
  monitorIndex: number;
  format: string;
  quality: number;
  imageBase64: string;
  timestampUtc: string;
  sequenceNumber: number;
}

export interface RemoteInputEvent {
  sessionId: string;
  inputType: RemoteInputType;
  normalizedX?: number;
  normalizedY?: number;
  button?: RemoteMouseButton;
  wheelDelta?: number;
  virtualKeyCode?: number;
  key?: string | null;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
  meta?: boolean;
}

export interface RemoteSessionStartResult {
  sessionId: string;
  deviceId: string;
  deviceHostname: string;
  status: RemoteSessionStatus;
  startedAtUtc: string;
  message?: string | null;
}

export interface RemoteSessionSummary {
  id: string;
  deviceId: string;
  deviceHostname: string;
  initiatedByUserId: string;
  initiatedByUserName: string;
  status: RemoteSessionStatus;
  startedAtUtc: string;
  endedAtUtc?: string | null;
  clientIpAddress?: string | null;
  endReason?: string | null;
  framesRelayed: number;
  inputEventsRelayed: number;
}

export interface RemoteDeviceAvailability {
  deviceId: string;
  isRemoteOnline: boolean;
  connectedAtUtc?: string | null;
  activeSessionsCount: number;
}

// ============================================================================
// Saúde de Discos (SMART, Bad Blocks, Leitura/Gravação, Predição e BitLocker)
// ============================================================================

export type DiskHealthRiskLevel = 'Unknown' | 'Healthy' | 'Attention' | 'Warning' | 'Critical';

export interface DiskSmartAttribute {
  id: number;
  hexId?: string;
  name: string;
  currentValue: number;
  worstValue: number;
  threshold: number;
  rawValue: number;
  isCritical: boolean;
}

export interface DiskHealthItem {
  id?: string;
  deviceId: string;
  deviceHostname?: string | null;
  companyName?: string | null;
  diskIndex: number;
  devicePath?: string | null;
  model: string;
  serialNumber?: string | null;
  firmwareVersion?: string | null;
  interfaceType?: string | null;
  mediaType?: string | null;
  capacityBytes?: number | null;

  // Saúde Geral e Predição de Falha
  healthScore: number;
  riskLevel: DiskHealthRiskLevel;
  predictFailure: boolean;
  estimatedRemainingLifePercent?: number | null;
  estimatedFailureSummary?: string | null;

  // Nível de Bad Blocks & Integridade de Setores
  reallocatedSectorCount?: number | null;
  currentPendingSectorCount?: number | null;
  offlineUncorrectableCount?: number | null;
  reallocatedEventCount?: number | null;
  mediaAndDataIntegrityErrors?: number | null;

  // Nível de Leitura, Gravação e Interface
  readErrorRateRaw?: number | null;
  readErrorsTotal?: number | null;
  readErrorsUncorrected?: number | null;
  writeErrorsTotal?: number | null;
  writeErrorsUncorrected?: number | null;
  crcErrorCount?: number | null;
  readLatencyMaxMs?: number | null;
  writeLatencyMaxMs?: number | null;

  // Desgaste, Temperatura e Uso
  temperatureC?: number | null;
  powerOnHours?: number | null;
  powerCycleCount?: number | null;
  wearPercentage?: number | null;
  availableSparePercent?: number | null;
  availableSpareThresholdPercent?: number | null;
  nvmeCriticalWarning?: number | null;
  unsafeShutdowns?: number | null;
  totalBytesRead?: number | null;
  totalBytesWritten?: number | null;

  // Nível de Segurança do Disco
  bitLockerStatus?: string | null;
  encryptionMethod?: string | null;
  smartSupported?: boolean;
  smartAccessLimitation?: string | null;
  dataSource?: string | null;

  rawSmartAttributes?: DiskSmartAttribute[] | null;
  collectedAtUtc?: string | null;
  updatedAtUtc?: string | null;
}

export interface StorageHealthSummary {
  totalDisks: number;
  healthyDisks: number;
  attentionDisks: number;
  warningDisks: number;
  criticalDisks: number;
  unknownDisks?: number;
  disksAtRisk?: number;
  disksWithBadBlocks?: number;
  totalBadBlocks?: number;
  totalReallocatedSectors?: number;
  totalPendingSectors?: number;
  totalUncorrectableSectors?: number;
  disksWithReadWriteErrors?: number;
  totalReadWriteErrors?: number;
  totalReadErrorsUncorrected?: number;
  totalWriteErrorsUncorrected?: number;
  encryptedDisks?: number;
  unencryptedDisks?: number;
  averageHealthScore?: number | null;
  worstDisks?: DiskHealthItem[];
}

// ============================================================================
// Configuração de Intervalos de Coleta e Envio dos Agentes
// ============================================================================

export type AgentConfigScope = 'Global' | 'Company' | 'Device';

export interface AgentIntervalConfig {
  id?: string | null;
  companyId?: string | null;
  scopedCompanyId?: string | null;
  deviceId?: string | null;
  scope: AgentConfigScope;
  isInherited: boolean;
  profile: MonitoringProfile;
  criticalSensorsSeconds: number;
  performanceSeconds: number;
  networkSeconds: number;
  heartbeatSeconds: number;
  batchSendSeconds: number;
  smartSeconds: number;
  servicesSeconds: number;
  securitySeconds: number;
  hardwareInventoryHours: number;
  softwareInventoryHours: number;
  configurationVersion: number;
  updatedAtUtc?: string | null;
}

export interface UpsertAgentIntervalConfigRequest {
  companyId?: string | null;
  scopedCompanyId?: string | null;
  deviceId?: string | null;
  profile: MonitoringProfile;
  criticalSensorsSeconds: number;
  performanceSeconds: number;
  networkSeconds: number;
  heartbeatSeconds: number;
  batchSendSeconds: number;
  smartSeconds: number;
  servicesSeconds: number;
  securitySeconds: number;
  hardwareInventoryHours: number;
  softwareInventoryHours: number;
}

// ============================================================================
// Chamados de Suporte & Chat ao Vivo (alinhado a SupportTicketContracts.cs)
// ============================================================================

export type SupportTicketStatus = 'Open' | 'InProgress' | 'WaitingUser' | 'Resolved' | 'Closed';

export type SupportTicketPriority = 'Low' | 'Normal' | 'High' | 'Urgent';

export type TicketMessageSenderType = 'EndUser' | 'Technician' | 'System';

export interface SupportTicketMessage {
  id: string;
  ticketId: string;
  senderType: TicketMessageSenderType;
  senderName: string;
  body: string;
  sentAtUtc: string;
}

export interface SupportTicketSummary {
  id: string;
  ticketNumber: string;
  deviceId: string;
  deviceHostname: string;
  companyId: string;
  companyName?: string | null;
  requesterName: string;
  subject: string;
  status: SupportTicketStatus;
  priority: SupportTicketPriority;
  assignedToUserName?: string | null;
  unreadForTechCount: number;
  unreadForUserCount: number;
  openedAtUtc: string;
  lastMessageAtUtc: string;
  closedAtUtc?: string | null;
  lastMessagePreview?: string | null;
}

export interface SupportTicketDetail {
  ticket: SupportTicketSummary;
  messages: SupportTicketMessage[];
}

export interface DashboardSupportTicketsSummary {
  openCount: number;
  inProgressCount?: number;
  waitingUserCount?: number;
  unreadMessagesCount: number;
  recentOpenTickets?: SupportTicketSummary[];
}

export interface SupportTicketRealtimeAlert {
  id: string;
  eventType: 'opened' | 'message';
  ticketId: string;
  ticketNumber?: string;
  requesterName: string;
  deviceHostname: string;
  subject?: string;
  messagePreview?: string;
  receivedAt: string;
}

// ============================================================================
// IA & Aprendizado Próprio (alinhado a AiKnowledgeDtos.cs)
// ============================================================================

export type AiKnowledgeSourceType = 'Event' | 'Diagnostic' | 'Ticket' | 'DiskHealth' | 'Manual';

export type AiFeedbackType = 'ConfirmedSolution' | 'FalsePositive' | 'Helpful' | 'NotHelpful';

export type AiProviderType = 'None' | 'Ollama' | 'Gemini' | 'OpenAI' | 'Grok';

export interface AiOverview {
  totalCases: number;
  confirmedSolutions: number;
  falsePositivesLearned: number;
  totalFeedbacks: number;
  averageConfidence: number;
  baselinesTracked: number;
  provider: AiProviderType | string;
  endpoint?: string | null;
  model?: string | null;
  hasApiKey: boolean;
}

export interface KnowledgeCaseItem {
  id: string;
  patternKey: string;
  sourceType: AiKnowledgeSourceType | string;
  title: string;
  symptomsSummary: string;
  rootCause?: string | null;
  resolutionSteps?: string | null;
  keywords?: string | null;
  isFalsePositive: boolean;
  confirmedCount: number;
  rejectedCount: number;
  confidenceScore: number;
  timesSuggested?: number;
  matchScore?: number;
  createdByUserName?: string | null;
  lastAppliedAtUtc?: string | null;
  createdAtUtc?: string | null;
  updatedAtUtc?: string | null;
}

export interface RecordAiFeedbackRequest {
  knowledgeCaseId?: string | null;
  patternKey?: string | null;
  sourceType: AiKnowledgeSourceType | string;
  entityType?: string | null;
  entityId?: string | null;
  deviceId?: string | null;
  feedbackType: AiFeedbackType | string;
  title?: string | null;
  symptomsSummary?: string | null;
  rootCause?: string | null;
  resolutionSteps?: string | null;
  keywords?: string | null;
  notes?: string | null;
}

export interface BaselineAnomalyItem {
  metricKey: string;
  sensorName: string;
  unit?: string | null;
  currentValue: number;
  meanValue: number;
  stdDevValue: number;
  upperThreshold: number;
  deviationUnits: number;
  sampleCount: number;
  severity: AlertSeverity | string;
  summary: string;
}

export interface AiDeviceContextSnapshot {
  deviceId: string;
  hostname: string;
  operatingSystem: string;
  status: string;
  healthScore?: number | null;
  cpuUsagePercent?: number | null;
  memoryUsagePercent?: number | null;
  highestDiskUsagePercent?: number | null;
  pendingReboot: boolean;
  validSensorsCount: number;
  disksMonitoredCount: number;
  recentEventsCount: number;
  openAlertsCount: number;
}

export interface AiAnalyzeResponse {
  deviceId: string;
  hostname: string;
  summary: string;
  usedLlm: boolean;
  provider: AiProviderType | string;
  model?: string | null;
  llmNote?: string | null;
  context?: AiDeviceContextSnapshot;
  anomalies: BaselineAnomalyItem[];
  similarCases: KnowledgeCaseItem[];
  recommendations?: string[];
  generatedAtUtc: string;
}

export interface AiProviderConfigRequest {
  provider: AiProviderType;
  endpoint?: string | null;
  model?: string | null;
  apiKey?: string | null;
}

// ============================================================================
// Processos em Execução (Gerenciador de Tarefas Corporativo)
// ============================================================================

export interface RunningProcessItem {
  pid: number;
  name: string;
  windowTitle?: string | null;
  executablePath?: string | null;
  executableSha256?: string | null;
  cpuPercent: number;
  workingSetBytes: number;
  privateMemoryBytes: number;
  threadCount: number;
  handleCount: number;
  priorityClass?: string | null;
  startedAtUtc?: string | null;
  responding: boolean;
  parentPid?: number | null;
  commandLine?: string | null;
  userName?: string | null;
  companyName?: string | null;
  fileDescription?: string | null;
  fileVersion?: string | null;
  isSigned?: boolean | null;
  signerName?: string | null;
  ioReadBytes?: number | null;
  ioWriteBytes?: number | null;
}

export interface NetworkConnectionItem {
  protocol: string;
  localAddress: string;
  localPort: number;
  remoteAddress?: string | null;
  remotePort?: number | null;
  state: string;
  pid: number;
  processName: string;
  executablePath?: string | null;
}

export type VirusTotalVerdict =
  | 'Clean'
  | 'Suspicious'
  | 'Malicious'
  | 'NotFound'
  | 'NoHash'
  | 'Error';

export interface ProcessVirusScanItem {
  pid: number;
  processName: string;
  executablePath?: string | null;
  sha256?: string | null;
  verdict: VirusTotalVerdict;
  maliciousCount: number;
  suspiciousCount: number;
  harmlessCount: number;
  undetectedCount: number;
  totalEngines: number;
  threatLabel?: string | null;
  virusTotalUrl?: string | null;
  fromCache?: boolean;
  scannedAtUtc?: string;
  message?: string | null;
  name?: string;
}

export interface DeviceVirusScanResult {
  deviceId: string;
  deviceHostname?: string | null;
  scannedAtUtc: string;
  apiConfigured: boolean;
  totalProcessesAnalyzed: number;
  totalUniqueHashes: number;
  maliciousCount: number;
  suspiciousCount: number;
  cleanCount: number;
  unknownCount: number;
  skippedNoHashCount: number;
  rateLimited: boolean;
  notice?: string | null;
  items: ProcessVirusScanItem[];
}

export interface VirusTotalConfigStatus {
  configured: boolean;
  maskedKey?: string | null;
  source?: string | null;
}

export interface DeviceProcessSnapshot {
  deviceId: string;
  deviceHostname: string;
  deviceDisplayName?: string | null;
  collectedAtUtc: string;
  totalProcessCount: number;
  totalCpuPercent: number;
  totalMemoryBytes: number;
  processes: RunningProcessItem[];
  connections?: NetworkConnectionItem[];
}

export interface ProcessDeviceSummary {
  deviceId: string;
  companyId: string;
  deviceHostname: string;
  deviceDisplayName?: string | null;
  totalProcessCount: number;
  totalCpuPercent: number;
  totalMemoryBytes: number;
  collectedAtUtc: string;
}

export interface EventAiAnalysisResult {
  eventId: string;
  usedExternalAi: boolean;
  provider: string;
  summary: string;
  probableRootCause: string;
  impactAssessment: string;
  resolutionSteps: string[];
  preventionTips: string[];
  notice?: string | null;
  analyzedAtUtc: string;
}

export interface AiConfigStatus {
  configured: boolean;
  provider: string;
  model?: string | null;
  maskedKey?: string | null;
  source?: string;
}
