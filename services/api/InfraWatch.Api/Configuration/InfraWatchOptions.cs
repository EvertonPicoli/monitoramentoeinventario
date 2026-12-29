namespace InfraWatch.Api.Configuration;

public sealed class DatabaseOptions
{
    public const string SectionName = "Database";
    public string Provider { get; set; } = "Sqlite";
    public bool AutoInitialize { get; set; } = true;
}

public sealed class JwtOptions
{
    public const string SectionName = "Jwt";
    public string Secret { get; set; } = string.Empty;
    public string Issuer { get; set; } = "InfraWatch.Enterprise";
    public string Audience { get; set; } = "InfraWatch.Clients";
    public int AccessTokenMinutes { get; set; } = 30;
    public int RefreshTokenDays { get; set; } = 7;
}

public sealed class RateLimitingOptions
{
    public const string SectionName = "RateLimiting";
    public int PermitLimitPerMinute { get; set; } = 180;
    public int AuthPermitLimitPerMinute { get; set; } = 20;
    public int AgentPermitLimitPerMinute { get; set; } = 600;
}

public sealed class SmtpOptions
{
    public const string SectionName = "Smtp";
    public bool Enabled { get; set; }
    public string Host { get; set; } = string.Empty;
    public int Port { get; set; } = 587;
    public bool UseTls { get; set; } = true;
    public string User { get; set; } = string.Empty;
    public string Password { get; set; } = string.Empty;
    public string FromAddress { get; set; } = "noreply@infrawatch.local";
    public string FromName { get; set; } = "InfraWatch Enterprise";
}

public sealed class WebhookOptions
{
    public const string SectionName = "Webhook";
    public int TimeoutSeconds { get; set; } = 10;
    public bool AllowPrivateNetworks { get; set; } = false;
}

public sealed class AiOptions
{
    public const string SectionName = "Ai";
    public bool Enabled { get; set; }
    public string Provider { get; set; } = "none"; // none | openai | gemini | grok | anthropic | ollama
    public string OpenAiApiKey { get; set; } = string.Empty;
    public string OpenAiModel { get; set; } = "gpt-4o-mini";
    public string GeminiApiKey { get; set; } = string.Empty;
    public string GeminiModel { get; set; } = "gemini-3.5-flash-lite";
    public string GrokApiKey { get; set; } = string.Empty;
    public string GrokModel { get; set; } = "grok-2-latest";
    public string AnthropicApiKey { get; set; } = string.Empty;
    public string AnthropicModel { get; set; } = "claude-3-5-sonnet-latest";
    public string OllamaBaseUrl { get; set; } = "http://localhost:11434";
    public string OllamaModel { get; set; } = "llama3.1";
}

public sealed class ChangeDetectionOptions
{
    public const string SectionName = "ChangeDetection";
    public int RequiredConfirmations { get; set; } = 1;
    public bool IgnoreRemovableUsb { get; set; } = true;
    public bool IgnoreVirtualAdapters { get; set; } = true;
}

public sealed class RetentionOptions
{
    public const string SectionName = "Retention";
    public int RawDays { get; set; } = 30;
    public int FiveMinDays { get; set; } = 180;
    public int HourlyDays { get; set; } = 1825;
}

public sealed class WorkerOptions
{
    public const string SectionName = "Worker";
    public int AlertEvalIntervalSeconds { get; set; } = 30;
    public int AggregationIntervalMinutes { get; set; } = 5;
    public int RetentionCronHour { get; set; } = 3;
    public int OfflineThresholdSeconds { get; set; } = 120;
    public int DiagnosticIntervalMinutes { get; set; } = 15;
    public int NotificationIntervalSeconds { get; set; } = 15;
}
