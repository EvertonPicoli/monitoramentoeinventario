using System.Globalization;
using System.Runtime.Versioning;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Agent.Core.Models;
using InfraWatch.Agent.Core.Normalization;
using InfraWatch.Contracts.Agent;
using Microsoft.Extensions.Logging;
using Microsoft.Win32;

namespace InfraWatch.Agent.Collectors.Inventory;

/// <summary>
/// Coleta inventário de softwares instalados exclusivamente via Registro do Windows (HKLM/HKCU Uninstall 64/32-bit).
/// NUNCA utiliza Win32_Product e NUNCA coleta chaves de licença.
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class RegistrySoftwareInventoryCollector : ISoftwareInventoryCollector
{
    private const string UninstallPath = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall";
    private const string Wow64UninstallPath = @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall";

    private readonly ILogger<RegistrySoftwareInventoryCollector> _logger;

    public RegistrySoftwareInventoryCollector(ILogger<RegistrySoftwareInventoryCollector> logger)
    {
        _logger = logger;
    }

    public Task<SoftwareInventoryResult> CollectAsync(CancellationToken cancellationToken = default)
    {
        var collectedAt = DateTimeOffset.UtcNow;
        var dedup = new Dictionary<string, SoftwareItemDto>(StringComparer.OrdinalIgnoreCase);
        var warnings = new List<string>();
        var isPartial = false;

        ReadHive(Registry.LocalMachine, UninstallPath, "x64", dedup, warnings, ref isPartial, cancellationToken);
        ReadHive(Registry.LocalMachine, Wow64UninstallPath, "x86", dedup, warnings, ref isPartial, cancellationToken);
        ReadHive(Registry.CurrentUser, UninstallPath, "User", dedup, warnings, ref isPartial, cancellationToken);

        var items = dedup.Values
            .OrderBy(i => i.Name, StringComparer.OrdinalIgnoreCase)
            .ToList();

        return Task.FromResult(new SoftwareInventoryResult
        {
            CollectedAtUtc = collectedAt,
            Items = items,
            Warnings = warnings,
            IsPartial = isPartial
        });
    }

    private void ReadHive(
        RegistryKey root,
        string subKeyPath,
        string architecture,
        Dictionary<string, SoftwareItemDto> dedup,
        List<string> warnings,
        ref bool isPartial,
        CancellationToken cancellationToken)
    {
        try
        {
            using var uninstallKey = root.OpenSubKey(subKeyPath, writable: false);
            if (uninstallKey is null)
            {
                return;
            }

            foreach (var subKeyName in uninstallKey.GetSubKeyNames())
            {
                cancellationToken.ThrowIfCancellationRequested();
                try
                {
                    using var appKey = uninstallKey.OpenSubKey(subKeyName, writable: false);
                    if (appKey is null) continue;

                    var displayName = SensorNormalization.NormalizeText(appKey.GetValue("DisplayName")?.ToString());
                    if (string.IsNullOrWhiteSpace(displayName))
                    {
                        continue;
                    }

                    // Ignora chaves de atualização/patch sem nome relevante se marcadas como parent
                    var releaseType = appKey.GetValue("ReleaseType")?.ToString();
                    var isSystemComponent = ConvertToInt(appKey.GetValue("SystemComponent")) == 1 ||
                                            string.Equals(releaseType, "Security Update", StringComparison.OrdinalIgnoreCase) ||
                                            string.Equals(releaseType, "Update", StringComparison.OrdinalIgnoreCase);

                    var version = SensorNormalization.NormalizeText(appKey.GetValue("DisplayVersion")?.ToString());
                    var publisher = SensorNormalization.NormalizeText(appKey.GetValue("Publisher")?.ToString());
                    var installLocation = SensorNormalization.NormalizeText(appKey.GetValue("InstallLocation")?.ToString());
                    var installDate = ParseInstallDate(appKey.GetValue("InstallDate")?.ToString());
                    var estimatedSizeKb = ConvertToLong(appKey.GetValue("EstimatedSize"));

                    var key = $"{displayName}|{version ?? string.Empty}|{architecture}";
                    if (!dedup.ContainsKey(key))
                    {
                        dedup[key] = new SoftwareItemDto
                        {
                            Name = displayName,
                            Version = version,
                            Publisher = publisher,
                            InstalledAtUtc = installDate,
                            InstallLocation = installLocation,
                            Architecture = architecture,
                            EstimatedSizeKb = estimatedSizeKb,
                            IsSystemComponent = isSystemComponent
                        };
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogDebug(ex, "Ignorando subchave de software ilegível: {SubKey}", subKeyName);
                }
            }
        }
        catch (Exception ex)
        {
            isPartial = true;
            warnings.Add($"Falha ao ler registro de software '{root.Name}\\{subKeyPath}': {ex.Message}");
            _logger.LogWarning(ex, "Erro ao enumerar registro de software em {Path}", subKeyPath);
        }
    }

    private static DateTimeOffset? ParseInstallDate(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw) || raw.Length != 8)
        {
            return null;
        }

        if (DateTime.TryParseExact(raw, "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var dt))
        {
            return new DateTimeOffset(DateTime.SpecifyKind(dt, DateTimeKind.Utc));
        }

        return null;
    }

    private static int? ConvertToInt(object? value)
    {
        if (value is null) return null;
        try { return Convert.ToInt32(value, CultureInfo.InvariantCulture); }
        catch { return null; }
    }

    private static long? ConvertToLong(object? value)
    {
        if (value is null) return null;
        try { return Convert.ToInt64(value, CultureInfo.InvariantCulture); }
        catch { return null; }
    }
}
