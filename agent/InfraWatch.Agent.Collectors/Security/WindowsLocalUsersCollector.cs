using System.Diagnostics;
using System.Management;
using System.Runtime.Versioning;
using System.Text.RegularExpressions;

namespace InfraWatch.Agent.Collectors.Security;

public sealed record LocalUserItem(
    string Username,
    string? FullName,
    string? Sid,
    bool IsEnabled,
    bool IsAdmin,
    bool PasswordRequired,
    string? Description);

/// <summary>
/// Coleta usuários locais do Windows e identifica membros do grupo Administradores (S-1-5-32-544).
/// Operação estritamente somente leitura.
/// </summary>
[SupportedOSPlatform("windows")]
public static class WindowsLocalUsersCollector
{
    public static List<LocalUserItem> Collect()
    {
        var adminNames = GetLocalAdminUsernames();
        var users = new List<LocalUserItem>();

        try
        {
            using var searcher = new ManagementObjectSearcher(
                "SELECT Name, FullName, SID, Disabled, PasswordRequired, Description FROM Win32_UserAccount WHERE LocalAccount = True");
            searcher.Options.Timeout = TimeSpan.FromSeconds(10);

            foreach (ManagementObject obj in searcher.Get())
            {
                using (obj)
                {
                    var name = obj["Name"]?.ToString()?.Trim();
                    if (string.IsNullOrWhiteSpace(name))
                    {
                        continue;
                    }

                    var fullName = obj["FullName"]?.ToString()?.Trim();
                    var sid = obj["SID"]?.ToString()?.Trim();
                    var disabled = TryGetBool(obj, "Disabled") ?? false;
                    var passwordRequired = TryGetBool(obj, "PasswordRequired") ?? false;
                    var description = obj["Description"]?.ToString()?.Trim();

                    var isAdmin = adminNames.Contains(name);

                    users.Add(new LocalUserItem(
                        Username: name,
                        FullName: string.IsNullOrWhiteSpace(fullName) ? null : fullName,
                        Sid: string.IsNullOrWhiteSpace(sid) ? null : sid,
                        IsEnabled: !disabled,
                        IsAdmin: isAdmin,
                        PasswordRequired: passwordRequired,
                        Description: string.IsNullOrWhiteSpace(description) ? null : description));
                }
            }
        }
        catch
        {
            // Mantém lista parcial ou vazia sem derrubar o serviço
        }

        return users;
    }

    private static HashSet<string> GetLocalAdminUsernames()
    {
        var admins = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        // 1. Tentativa via WMI (Win32_GroupUser filtrando pelo SID S-1-5-32-544)
        try
        {
            using var groupSearcher = new ManagementObjectSearcher(
                "SELECT PartComponent FROM Win32_GroupUser WHERE GroupComponent LIKE '%S-1-5-32-544%'");
            groupSearcher.Options.Timeout = TimeSpan.FromSeconds(10);

            foreach (ManagementObject obj in groupSearcher.Get())
            {
                using (obj)
                {
                    var part = obj["PartComponent"]?.ToString();
                    if (string.IsNullOrWhiteSpace(part))
                    {
                        continue;
                    }

                    var nameMatch = Regex.Match(part, "Name=\"([^\"]+)\"", RegexOptions.IgnoreCase);
                    if (nameMatch.Success)
                    {
                        admins.Add(nameMatch.Groups[1].Value.Trim());
                    }
                }
            }
        }
        catch
        {
            // Ignora e tenta fallback abaixo
        }

        if (admins.Count > 0)
        {
            return admins;
        }

        // 2. Fallback via 'net localgroup' para Administradores (PT-BR) e Administrators (EN-US)
        foreach (var groupName in new[] { "Administradores", "Administrators" })
        {
            try
            {
                using var process = new Process
                {
                    StartInfo = new ProcessStartInfo
                    {
                        FileName = "net",
                        Arguments = $"localgroup \"{groupName}\"",
                        RedirectStandardOutput = true,
                        RedirectStandardError = true,
                        UseShellExecute = false,
                        CreateNoWindow = true
                    }
                };

                process.Start();
                var output = process.StandardOutput.ReadToEnd();
                process.WaitForExit(5000);

                if (process.ExitCode != 0 || string.IsNullOrWhiteSpace(output))
                {
                    continue;
                }

                var inMembersSection = false;
                foreach (var rawLine in output.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries))
                {
                    var line = rawLine.Trim();
                    if (line.StartsWith("-----"))
                    {
                        inMembersSection = true;
                        continue;
                    }

                    if (!inMembersSection)
                    {
                        continue;
                    }

                    if (line.StartsWith("Comando conclu", StringComparison.OrdinalIgnoreCase) ||
                        line.StartsWith("The command completed", StringComparison.OrdinalIgnoreCase))
                    {
                        break;
                    }

                    var member = line.Contains('\\') ? line.Split('\\').Last().Trim() : line;
                    if (!string.IsNullOrWhiteSpace(member))
                    {
                        admins.Add(member);
                    }
                }

                if (admins.Count > 0)
                {
                    break;
                }
            }
            catch
            {
                // Ignora fallback com erro
            }
        }

        return admins;
    }

    private static bool? TryGetBool(ManagementObject obj, string propertyName)
    {
        try
        {
            var value = obj[propertyName];
            return value is null ? null : Convert.ToBoolean(value);
        }
        catch
        {
            return null;
        }
    }
}
