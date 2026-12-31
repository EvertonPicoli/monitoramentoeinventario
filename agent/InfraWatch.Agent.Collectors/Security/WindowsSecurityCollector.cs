using System.Globalization;
using System.Management;
using System.Runtime.Versioning;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Contracts.Agent;
using Microsoft.Extensions.Logging;
using Microsoft.Win32;

namespace InfraWatch.Agent.Collectors.Security;

/// <summary>
/// Consulta postura de segurança do Windows de forma estritamente SOMENTE LEITURA.
/// Nunca modifica políticas, Defender, Firewall, BitLocker, TPM ou Secure Boot.
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class WindowsSecurityCollector : ISecurityCollector
{
    private readonly ILogger<WindowsSecurityCollector> _logger;

    public WindowsSecurityCollector(ILogger<WindowsSecurityCollector> logger)
    {
        _logger = logger;
    }

    public Task<SecurityPostureDto> CollectAsync(CancellationToken cancellationToken = default)
    {
        var additional = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        var (avEnabled, avProduct, avUpToDate) = ReadDefenderOrSecurityCenter(additional);
        var (fwDomain, fwPrivate, fwPublic) = ReadFirewallProfiles();
        var (bitLockerEnabled, bitLockerStatus) = ReadBitLockerStatus(additional);
        var (tpmPresent, tpmVersion) = ReadTpmStatus(additional);
        var secureBoot = ReadSecureBootStatus();
        var uacEnabled = ReadUacStatus();
        var rdpEnabled = ReadRdpStatus();

        var dto = new SecurityPostureDto
        {
            CollectedAtUtc = DateTimeOffset.UtcNow,
            AntivirusEnabled = avEnabled,
            AntivirusProduct = avProduct,
            AntivirusUpToDate = avUpToDate,
            FirewallDomainEnabled = fwDomain,
            FirewallPrivateEnabled = fwPrivate,
            FirewallPublicEnabled = fwPublic,
            BitLockerEnabled = bitLockerEnabled,
            BitLockerProtectionStatus = bitLockerStatus,
            TpmPresent = tpmPresent,
            TpmVersion = tpmVersion,
            SecureBootEnabled = secureBoot,
            UacEnabled = uacEnabled,
            RdpEnabled = rdpEnabled,
            AdditionalChecks = additional.Count > 0 ? additional : null
        };

        return Task.FromResult(dto);
    }

    private (bool? Enabled, string? Product, bool? UpToDate) ReadDefenderOrSecurityCenter(Dictionary<string, string> additional)
    {
        (bool? Enabled, string? Product, bool? UpToDate) defenderFallback = (null, null, null);

        // 1. Tenta consultar Microsoft Defender via WMI (somente leitura)
        try
        {
            var scope = new ManagementScope(@"root\Microsoft\Windows\Defender");
            scope.Connect();
            using var searcher = new ManagementObjectSearcher(
                scope,
                new ObjectQuery("SELECT AntivirusEnabled, RealTimeProtectionEnabled, AntivirusSignatureLastUpdated, AntispywareEnabled FROM MSFT_MpComputerStatus"));
            searcher.Options.Timeout = TimeSpan.FromSeconds(5);

            foreach (var obj in searcher.Get())
            {
                using (obj)
                {
                    var avEnabled = TryGetBool(obj, "AntivirusEnabled");
                    var rtEnabled = TryGetBool(obj, "RealTimeProtectionEnabled");
                    if (rtEnabled.HasValue)
                    {
                        additional["defenderRealTimeProtection"] = rtEnabled.Value ? "true" : "false";
                    }

                    bool? upToDate = null;
                    var sigDateRaw = obj["AntivirusSignatureLastUpdated"]?.ToString();
                    if (!string.IsNullOrWhiteSpace(sigDateRaw))
                    {
                        additional["defenderSignatureUpdated"] = sigDateRaw;
                        try
                        {
                            var dt = ManagementDateTimeConverter.ToDateTime(sigDateRaw);
                            upToDate = (DateTime.UtcNow - dt.ToUniversalTime()).TotalDays <= 7;
                        }
                        catch
                        {
                            // Ignora erro de parse de data WMI
                        }
                    }

                    if (avEnabled == true)
                    {
                        return (true, "Microsoft Defender Antivirus", upToDate);
                    }

                    defenderFallback = (avEnabled, "Microsoft Defender Antivirus", upToDate);
                }
            }
        }
        catch (Exception ex)
        {
            additional["defenderWmiNote"] = "Unavailable";
            _logger.LogDebug(ex, "WMI MSFT_MpComputerStatus indisponível.");
        }

        // 2. SecurityCenter2 (verifica todos os antivírus registrados, ex.: Kaspersky, ESET, Bitdefender, etc.)
        (bool? Enabled, string? Product, bool? UpToDate) firstSecurityCenterAv = (null, null, null);
        try
        {
            var scope = new ManagementScope(@"root\SecurityCenter2");
            scope.Connect();
            using var searcher = new ManagementObjectSearcher(
                scope,
                new ObjectQuery("SELECT displayName, productState FROM AntiVirusProduct"));
            searcher.Options.Timeout = TimeSpan.FromSeconds(5);

            foreach (var obj in searcher.Get())
            {
                using (obj)
                {
                    var name = obj["displayName"]?.ToString();
                    var stateObj = obj["productState"];
                    if (stateObj is not null && uint.TryParse(stateObj.ToString(), out var state))
                    {
                        // Byte 1 (0x00FF00): 0x10 ou 0x11 indica ativo; Byte 2 (0x0000FF): 0x00 indica atualizado
                        var enabled = ((state >> 12) & 0xF) is 1;
                        var upToDate = (state & 0xFF) == 0;
                        if (enabled)
                        {
                            return (true, name ?? "Antivirus", upToDate);
                        }
                        firstSecurityCenterAv = firstSecurityCenterAv.Product is null
                            ? (enabled, name ?? "Antivirus", upToDate)
                            : firstSecurityCenterAv;
                    }
                    else if (firstSecurityCenterAv.Product is null && !string.IsNullOrWhiteSpace(name))
                    {
                        firstSecurityCenterAv = (null, name, null);
                    }
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "WMI SecurityCenter2 indisponível.");
        }

        if (defenderFallback.Product is not null)
            return defenderFallback;

        return firstSecurityCenterAv;
    }

    private static (bool? Domain, bool? Private, bool? Public) ReadFirewallProfiles()
    {
        bool? ReadProfile(string profileName)
        {
            try
            {
                using var key = Registry.LocalMachine.OpenSubKey(
                    $@"SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\{profileName}",
                    writable: false);
                var val = key?.GetValue("EnableFirewall");
                if (val is int intVal)
                {
                    return intVal != 0;
                }
            }
            catch
            {
                // Somente leitura; ignora se indisponível
            }
            return null;
        }

        return (
            ReadProfile("DomainProfile"),
            ReadProfile("StandardProfile"),
            ReadProfile("PublicProfile"));
    }

    private (bool? Enabled, string? Status) ReadBitLockerStatus(Dictionary<string, string> additional)
    {
        try
        {
            var scope = new ManagementScope(@"root\CIMV2\Security\MicrosoftVolumeEncryption");
            scope.Connect();
            using var searcher = new ManagementObjectSearcher(
                scope,
                new ObjectQuery("SELECT DriveLetter, ProtectionStatus, ConversionStatus FROM Win32_EncryptableVolume"));
            searcher.Options.Timeout = TimeSpan.FromSeconds(5);

            var volumes = new List<string>();
            bool? systemDriveProtected = null;

            foreach (var obj in searcher.Get())
            {
                using (obj)
                {
                    var drive = obj["DriveLetter"]?.ToString() ?? "?";
                    var prot = TryGetInt(obj, "ProtectionStatus");
                    var protLabel = prot switch
                    {
                        0 => "Off",
                        1 => "On",
                        2 => "Unknown",
                        _ => "Unknown"
                    };

                    volumes.Add($"{drive}:{protLabel}");
                    if (drive.StartsWith("C", StringComparison.OrdinalIgnoreCase))
                    {
                        systemDriveProtected = prot == 1;
                    }
                    else if (systemDriveProtected is null && prot.HasValue)
                    {
                        systemDriveProtected = prot == 1;
                    }
                }
            }

            if (volumes.Count > 0)
            {
                return (systemDriveProtected, string.Join(", ", volumes));
            }
        }
        catch (Exception ex)
        {
            additional["bitLockerNote"] = "RequiresAdminOrUnsupported";
            _logger.LogDebug(ex, "Consulta WMI BitLocker indisponível.");
        }

        return (null, null);
    }

    private (bool? Present, string? Version) ReadTpmStatus(Dictionary<string, string> additional)
    {
        try
        {
            var scope = new ManagementScope(@"root\CIMV2\Security\MicrosoftTpm");
            scope.Connect();
            using var searcher = new ManagementObjectSearcher(
                scope,
                new ObjectQuery("SELECT SpecVersion, IsEnabled_InitialValue FROM Win32_Tpm"));
            searcher.Options.Timeout = TimeSpan.FromSeconds(5);

            foreach (var obj in searcher.Get())
            {
                using (obj)
                {
                    var spec = obj["SpecVersion"]?.ToString()?.Split(',')[0]?.Trim();
                    var enabled = TryGetBool(obj, "IsEnabled_InitialValue");
                    if (enabled.HasValue)
                    {
                        additional["tpmEnabled"] = enabled.Value ? "true" : "false";
                    }
                    return (true, spec);
                }
            }

            return (false, null);
        }
        catch (Exception ex)
        {
            additional["tpmNote"] = "RequiresAdminOrUnavailable";
            _logger.LogDebug(ex, "Consulta WMI TPM indisponível.");
            return (null, null);
        }
    }

    private static bool? ReadSecureBootStatus()
    {
        try
        {
            using var key = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Control\SecureBoot\State", writable: false);
            var val = key?.GetValue("UEFISecureBootEnabled");
            return val is int i ? i == 1 : null;
        }
        catch
        {
            return null;
        }
    }

    private static bool? ReadUacStatus()
    {
        try
        {
            using var key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System", writable: false);
            var val = key?.GetValue("EnableLUA");
            return val is int i ? i == 1 : null;
        }
        catch
        {
            return null;
        }
    }

    private static bool? ReadRdpStatus()
    {
        try
        {
            using var key = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Control\Terminal Server", writable: false);
            var val = key?.GetValue("fDenyTSConnections");
            return val is int i ? i == 0 : null;
        }
        catch
        {
            return null;
        }
    }

    private static bool? TryGetBool(ManagementBaseObject obj, string prop)
    {
        try
        {
            var val = obj[prop];
            return val is null ? null : Convert.ToBoolean(val, CultureInfo.InvariantCulture);
        }
        catch { return null; }
    }

    private static int? TryGetInt(ManagementBaseObject obj, string prop)
    {
        try
        {
            var val = obj[prop];
            return val is null ? null : Convert.ToInt32(val, CultureInfo.InvariantCulture);
        }
        catch { return null; }
    }
}
