using System.ComponentModel.DataAnnotations;
using InfraWatch.Contracts.Enums;

namespace InfraWatch.Api.Dtos;

// --- Auth ---
public sealed record AuthStatusResponse(bool HasAdminUser, bool MfaSupported, string PlatformVersion);

public sealed record BootstrapAdminRequest
{
    [Required, MaxLength(160)] public string OrganizationName { get; init; } = string.Empty;
    [Required, MaxLength(160)] public string FullName { get; init; } = string.Empty;
    [Required, EmailAddress, MaxLength(180)] public string Email { get; init; } = string.Empty;
    [Required, MinLength(10), MaxLength(128)] public string Password { get; init; } = string.Empty;
}

public sealed record LoginRequest
{
    [Required, EmailAddress] public string Email { get; init; } = string.Empty;
    [Required] public string Password { get; init; } = string.Empty;
    public string? MfaCode { get; init; }
}

public sealed record AuthTokenResponse
{
    public string AccessToken { get; init; } = string.Empty;
    public string RefreshToken { get; init; } = string.Empty;
    public DateTimeOffset ExpiresAtUtc { get; init; }
    public bool RequiresMfa { get; init; }
    public UserProfileDto? User { get; init; }
}

public sealed record UserProfileDto
{
    public Guid Id { get; init; }
    public Guid TenantId { get; init; }
    public Guid? CompanyId { get; init; }
    public string? CompanyName { get; init; }
    public string FullName { get; init; } = string.Empty;
    public string Email { get; init; } = string.Empty;
    public bool IsSuperAdmin { get; init; }
    public bool MfaEnabled { get; init; }
    public IReadOnlyList<string> Roles { get; init; } = Array.Empty<string>();
    public IReadOnlyList<string> Permissions { get; init; } = Array.Empty<string>();
}

public sealed record MfaSetupRequest(string? CurrentPassword = null, string? CurrentMfaCode = null);
public sealed record MfaSetupResponse(string SecretBase32, string OtpAuthUri);
public sealed record MfaVerifyRequest([Required] string Code);
public sealed record LogoutRequest(string? RefreshToken);

// --- Organization ---
public sealed record CreateCompanyRequest
{
    [Required, MaxLength(180)] public string Name { get; init; } = string.Empty;
    [MaxLength(180)] public string? LegalName { get; init; }
    [MaxLength(32)] public string? TaxId { get; init; }
    [EmailAddress, MaxLength(120)] public string? ContactEmail { get; init; }
    [MaxLength(40)] public string? ContactPhone { get; init; }
}

public sealed record CreateSiteRequest
{
    [Required, MaxLength(160)] public string Name { get; init; } = string.Empty;
    [MaxLength(64)] public string? Code { get; init; }
    [MaxLength(256)] public string? Address { get; init; }
    [MaxLength(80)] public string? City { get; init; }
    [MaxLength(40)] public string? State { get; init; }
    [MaxLength(64)] public string TimeZone { get; init; } = "America/Sao_Paulo";
}

public sealed record CreateGlobalSiteRequest
{
    public Guid? CompanyId { get; init; }
    [Required, MaxLength(160)] public string Name { get; init; } = string.Empty;
    [MaxLength(64)] public string? Code { get; init; }
    [MaxLength(256)] public string? Address { get; init; }
    [MaxLength(80)] public string? City { get; init; }
    [MaxLength(40)] public string? State { get; init; }
    [MaxLength(64)] public string TimeZone { get; init; } = "America/Sao_Paulo";
}

public sealed record CreateDepartmentRequest
{
    public Guid? SiteId { get; init; }
    [Required, MaxLength(160)] public string Name { get; init; } = string.Empty;
    [MaxLength(120)] public string? CostCenter { get; init; }
    [MaxLength(160)] public string? ManagerName { get; init; }
}

public sealed record CreateEnrollmentTokenRequest
{
    public Guid? SiteId { get; init; }
    public Guid? DepartmentId { get; init; }
    [MaxLength(160)] public string? Description { get; init; }
    public MonitoringProfile DefaultProfile { get; init; } = MonitoringProfile.Standard;
    [Range(1, 5000)] public int MaxUses { get; init; } = 1;
    [Range(5, 43200)] public int ExpiresInMinutes { get; init; } = 1440;
}

public sealed record EnrollmentTokenCreatedResponse
{
    public Guid Id { get; init; }
    public Guid CompanyId { get; init; }
    public string PlainToken { get; init; } = string.Empty;
    public string TokenPrefix { get; init; } = string.Empty;
    public int MaxUses { get; init; }
    public DateTimeOffset ExpiresAtUtc { get; init; }
}

// --- Devices & Sensors ---
public sealed record UpdateDeviceRequest
{
    public Guid? SiteId { get; init; }
    public Guid? DepartmentId { get; init; }
    public Guid? DeviceGroupId { get; init; }
    [MaxLength(160)] public string? DisplayName { get; init; }
    [MaxLength(120)] public string? AssetTag { get; init; }
    [MaxLength(160)] public string? AssignedUser { get; init; }
    public MonitoringProfile? MonitoringProfile { get; init; }
    [MaxLength(2000)] public string? Notes { get; init; }
    public bool? RequestImmediateInventory { get; init; }
    public bool? RequestDiagnostics { get; init; }
}

public sealed record UpdateSensorThresholdsRequest
{
    public double? WarningThreshold { get; init; }
    public double? CriticalThreshold { get; init; }
    public bool? IsFavorite { get; init; }
    public bool? IsEnabled { get; init; }
}

public sealed record TimeSeriesPointDto(DateTimeOffset TimestampUtc, double? Value, double? MinValue, double? MaxValue, int SampleCount);

// --- Inventory & Changes ---
public sealed record ApproveInitialInventoryRequest
{
    [MaxLength(500)] public string? Notes { get; init; }
}

public sealed record CreateManualComponentRequest
{
    public HardwareComponentCategory Category { get; init; }
    [Required, MaxLength(200)] public string Name { get; init; } = string.Empty;
    [MaxLength(160)] public string? Manufacturer { get; init; }
    [MaxLength(200)] public string? Model { get; init; }
    [MaxLength(160)] public string? SerialNumber { get; init; }
    [MaxLength(120)] public string? AssetTag { get; init; }
    [MaxLength(200)] public string? Specifications { get; init; }
    public DateTimeOffset? InstalledAtUtc { get; init; }
    public decimal? PurchaseCost { get; init; }
    [MaxLength(500)] public string? Notes { get; init; }
}

public sealed record ChangeDecisionRequest
{
    [Required] public HardwareChangeReason Reason { get; init; }
    [Required, MinLength(5), MaxLength(1000)] public string Justification { get; init; } = string.Empty;
    [Required, MinLength(2), MaxLength(160)] public string ResponsiblePerson { get; init; } = string.Empty;
    [Range(1, int.MaxValue)] public int ExpectedVersion { get; init; } = 1;
}

public sealed record InvestigateChangeRequest
{
    [MaxLength(1000)] public string? Notes { get; init; }
    [MaxLength(160)] public string? ResponsiblePerson { get; init; }
}

// --- Alerts ---
public sealed record CreateAlertRuleRequest
{
    public Guid? CompanyId { get; init; }
    public Guid? DeviceId { get; init; }
    [Required, MaxLength(180)] public string Name { get; init; } = string.Empty;
    [MaxLength(500)] public string? Description { get; init; }
    [Required, MaxLength(64)] public string RuleType { get; init; } = "ThresholdUpper";
    public SensorCategory? SensorCategory { get; init; }
    public SensorType? SensorType { get; init; }
    [MaxLength(200)] public string? SensorKeyPattern { get; init; }
    public double? ThresholdValue { get; init; }
    public double? HysteresisValue { get; init; }
    [Range(0, 1440)] public int CooldownMinutes { get; init; } = 15;
    public AlertSeverity Severity { get; init; } = AlertSeverity.Warning;
}

public sealed record AlertActionRequest([MaxLength(400)] string? Note);
public sealed record SilenceAlertRequest([Range(5, 43200)] int DurationMinutes = 60, [MaxLength(400)] string? Note = null);

// --- Maintenance & Warranty ---
public sealed record CreateMaintenanceRequest
{
    [Required, MaxLength(80)] public string MaintenanceType { get; init; } = "Preventiva";
    [Required, MaxLength(200)] public string Title { get; init; } = string.Empty;
    [MaxLength(2000)] public string? Description { get; init; }
    [MaxLength(160)] public string? PerformedBy { get; init; }
    public DateTimeOffset? PerformedAtUtc { get; init; }
    public decimal? Cost { get; init; }
    [MaxLength(80)] public string? TicketReference { get; init; }
}

public sealed record CreateGlobalMaintenanceRequest
{
    [Required] public Guid DeviceId { get; init; }
    [Required, MaxLength(80)] public string MaintenanceType { get; init; } = "Preventiva";
    [Required, MaxLength(200)] public string Title { get; init; } = string.Empty;
    [MaxLength(2000)] public string? Description { get; init; }
    [MaxLength(160)] public string? PerformedBy { get; init; }
    public DateTimeOffset? PerformedAtUtc { get; init; }
    public decimal? Cost { get; init; }
    [MaxLength(80)] public string? TicketReference { get; init; }
}

public sealed record CreateWarrantyRequest
{
    [Required, MaxLength(160)] public string Provider { get; init; } = string.Empty;
    [MaxLength(120)] public string? ContractNumber { get; init; }
    [MaxLength(80)] public string? InvoiceNumber { get; init; }
    public DateTimeOffset StartDateUtc { get; init; }
    public DateTimeOffset EndDateUtc { get; init; }
    [MaxLength(400)] public string? CoverageDetails { get; init; }
}

// --- Admin ---
public sealed record CreateUserRequest
{
    public Guid? CompanyId { get; init; }
    [Required, MaxLength(160)] public string FullName { get; init; } = string.Empty;
    [Required, EmailAddress, MaxLength(180)] public string Email { get; init; } = string.Empty;
    [Required, MinLength(10), MaxLength(128)] public string Password { get; init; } = string.Empty;
    [Required] public string RoleCode { get; init; } = "VIEWER";
}

public sealed record CreateAgentVersionRequest
{
    [Required, MaxLength(40)] public string Version { get; init; } = string.Empty;
    [Required, Url, MaxLength(500)] public string DownloadUrl { get; init; } = string.Empty;
    [Required, MaxLength(128)] public string Sha256Checksum { get; init; } = string.Empty;
    public long FileSizeBytes { get; init; }
    public bool IsMandatory { get; init; }
    [MaxLength(2000)] public string? ReleaseNotes { get; init; }
}

public sealed record UpsertSettingRequest
{
    [Required, MaxLength(120)] public string Key { get; init; } = string.Empty;
    [Required, MaxLength(2000)] public string Value { get; init; } = string.Empty;
    [MaxLength(80)] public string Category { get; init; } = "General";
    [MaxLength(400)] public string? Description { get; init; }
    public bool IsSecret { get; init; }
}

public sealed record CreateNotificationChannelRequest
{
    [Required, MaxLength(140)] public string Name { get; init; } = string.Empty;
    [Required, MaxLength(40)] public string ChannelType { get; init; } = "Internal";
    [MaxLength(500)] public string? Target { get; init; }
    public AlertSeverity MinimumSeverity { get; init; } = AlertSeverity.Warning;
}

// --- Agent Interval Configuration ---
public sealed record AgentIntervalConfigDto
{
    public Guid? CompanyId { get; init; }
    public Guid? DeviceId { get; init; }
    public MonitoringProfile Profile { get; init; } = MonitoringProfile.Standard;
    public int CriticalSensorsSeconds { get; init; } = 5;
    public int PerformanceSeconds { get; init; } = 10;
    public int NetworkSeconds { get; init; } = 10;
    public int HeartbeatSeconds { get; init; } = 30;
    public int BatchSendSeconds { get; init; } = 30;
    public int SmartSeconds { get; init; } = 300;
    public int ServicesSeconds { get; init; } = 60;
    public int SecuritySeconds { get; init; } = 300;
    public int HardwareInventoryHours { get; init; } = 6;
    public int SoftwareInventoryHours { get; init; } = 24;
    public int ConfigurationVersion { get; init; } = 1;
    public string Scope { get; init; } = "Global";
    public bool IsInherited { get; init; }
    public DateTimeOffset? UpdatedAtUtc { get; init; }
}

public sealed record UpsertAgentIntervalConfigRequest
{
    public Guid? CompanyId { get; init; }
    public Guid? DeviceId { get; init; }
    public MonitoringProfile Profile { get; init; } = MonitoringProfile.Standard;
    [Range(5, 3600)] public int CriticalSensorsSeconds { get; init; } = 5;
    [Range(5, 3600)] public int PerformanceSeconds { get; init; } = 10;
    [Range(5, 3600)] public int NetworkSeconds { get; init; } = 10;
    [Range(10, 600)] public int HeartbeatSeconds { get; init; } = 30;
    [Range(5, 600)] public int BatchSendSeconds { get; init; } = 30;
    [Range(60, 86400)] public int SmartSeconds { get; init; } = 300;
    [Range(15, 3600)] public int ServicesSeconds { get; init; } = 60;
    [Range(60, 86400)] public int SecuritySeconds { get; init; } = 300;
    [Range(1, 168)] public int HardwareInventoryHours { get; init; } = 6;
    [Range(1, 168)] public int SoftwareInventoryHours { get; init; } = 24;
}

public sealed record AgentIntervalPresetDto
{
    public MonitoringProfile Profile { get; init; }
    public string Name { get; init; } = string.Empty;
    public string Description { get; init; } = string.Empty;
    public AgentIntervalConfigDto Intervals { get; init; } = new();
}

public sealed record AgentIntervalConfigResponse
{
    public AgentIntervalConfigDto Effective { get; init; } = new();
    public bool IsInherited { get; init; }
    public string Scope { get; init; } = "Global";
    public string RequestedScope { get; init; } = "Global";
    public bool HasExplicitOverride { get; init; }
    public IReadOnlyList<AgentIntervalPresetDto> Presets { get; init; } = Array.Empty<AgentIntervalPresetDto>();
}
