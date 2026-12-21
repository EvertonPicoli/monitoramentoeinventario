using System.Diagnostics;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using InfraWatch.Contracts.Rmm;

namespace InfraWatch.Agent.Core.Rmm;

[SupportedOSPlatform("windows")]
public static partial class RmmCommandExecutor
{
    private const int MaxOutputBytes = 32 * 1024;
    private const string HostsFilePath = @"C:\Windows\System32\drivers\etc\hosts";
    private const string SiteBlockBeginMarker = "# BEGIN INFRAWATCH SITE BLOCK";
    private const string SiteBlockEndMarker = "# END INFRAWATCH SITE BLOCK";

    private static readonly int[] DiscoveryPorts = [80, 443, 9100, 22, 3389, 554, 445];

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true
    };

    [GeneratedRegex(@"^[a-zA-Z0-9._-]+$")]
    private static partial Regex WingetIdRegex();

    [GeneratedRegex(@"^[a-zA-Z0-9.-]+$")]
    private static partial Regex DomainRegex();

    public static async Task<RemoteCommandResultDto> ExecuteAsync(
        RemoteCommandDispatchDto cmd,
        CancellationToken ct = default,
        string? agentId = null,
        string? agentCredential = null)
    {
        var timeoutSeconds = cmd.TimeoutSeconds > 0 ? Math.Min(cmd.TimeoutSeconds, 1800) : 120;

        try
        {
            return cmd.CommandType switch
            {
                RemoteCommandType.PowerShell => await RunProcessAsync(
                    cmd,
                    "powershell.exe",
                    $"-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command \"{EscapePowerShellDoubleQuotes(cmd.Payload)}\"",
                    timeoutSeconds,
                    ct),

                RemoteCommandType.Cmd => await RunProcessAsync(
                    cmd,
                    "cmd.exe",
                    $"/c {cmd.Payload}",
                    timeoutSeconds,
                    ct),

                RemoteCommandType.PowerRestart => await RunProcessAsync(
                    cmd,
                    "shutdown.exe",
                    "/r /t 10 /c \"Reinicialização solicitada pelo administrador InfraWatch.\"",
                    30,
                    ct),

                RemoteCommandType.PowerShutdown => await RunProcessAsync(
                    cmd,
                    "shutdown.exe",
                    "/s /t 15 /c \"Desligamento solicitado pelo administrador InfraWatch.\"",
                    30,
                    ct),

                RemoteCommandType.PowerLogoff => await RunProcessAsync(
                    cmd,
                    "shutdown.exe",
                    "/l",
                    30,
                    ct),

                RemoteCommandType.WakeOnLan => await ExecuteWakeOnLanAsync(cmd, ct),

                RemoteCommandType.WingetListUpgrades => await RunProcessAsync(
                    cmd,
                    "winget.exe",
                    "upgrade --accept-source-agreements --disable-interactivity",
                    timeoutSeconds,
                    ct),

                RemoteCommandType.WingetUpgrade => await ExecuteWingetPackageActionAsync(cmd, "upgrade", timeoutSeconds, ct),
                RemoteCommandType.WingetInstall => await ExecuteWingetPackageActionAsync(cmd, "install", timeoutSeconds, ct),
                RemoteCommandType.WingetUninstall => await ExecuteWingetPackageActionAsync(cmd, "uninstall", timeoutSeconds, ct),

                RemoteCommandType.WindowsUpdateScan => await ExecuteWindowsUpdateScanAsync(cmd, timeoutSeconds, ct),
                RemoteCommandType.WindowsUpdateInstall => await ExecuteWindowsUpdateInstallAsync(cmd, timeoutSeconds, ct),

                RemoteCommandType.NetworkDiscovery => await ExecuteNetworkDiscoveryAsync(cmd, timeoutSeconds, ct),
                RemoteCommandType.ApplySiteBlockPolicy => await ExecuteApplySiteBlockPolicyAsync(cmd, ct),
                RemoteCommandType.SelfUpdateAgent => await ExecuteSelfUpdateAgentAsync(cmd, agentId, agentCredential, ct),

                _ => CreateResult(cmd, RemoteCommandStatus.Failed, -1, string.Empty, $"Tipo de comando não suportado: {cmd.CommandType}")
            };
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            return CreateResult(cmd, RemoteCommandStatus.TimedOut, -1, string.Empty, "Execução cancelada.");
        }
        catch (Exception ex)
        {
            return CreateResult(cmd, RemoteCommandStatus.Failed, -1, string.Empty, ex.Message);
        }
    }

    private static async Task<RemoteCommandResultDto> ExecuteWingetPackageActionAsync(
        RemoteCommandDispatchDto cmd,
        string action,
        int timeoutSeconds,
        CancellationToken ct)
    {
        var packageId = (cmd.Payload ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(packageId) || !WingetIdRegex().IsMatch(packageId))
        {
            return CreateResult(cmd, RemoteCommandStatus.Failed, -1, string.Empty,
                "PackageId inválido. Apenas caracteres [a-zA-Z0-9._-] são permitidos.");
        }

        var args = action switch
        {
            "upgrade" => $"upgrade --id \"{packageId}\" --silent --accept-package-agreements --accept-source-agreements --disable-interactivity",
            "install" => $"install --id \"{packageId}\" --silent --accept-package-agreements --accept-source-agreements --disable-interactivity",
            "uninstall" => $"uninstall --id \"{packageId}\" --silent --disable-interactivity",
            _ => throw new InvalidOperationException($"Ação winget inválida: {action}")
        };

        return await RunProcessAsync(cmd, "winget.exe", args, timeoutSeconds, ct);
    }

    private static async Task<RemoteCommandResultDto> ExecuteWakeOnLanAsync(
        RemoteCommandDispatchDto cmd,
        CancellationToken ct)
    {
        var rawMac = (cmd.Payload ?? string.Empty).Trim();
        var hex = new string(rawMac.Where(Uri.IsHexDigit).ToArray());
        if (hex.Length != 12)
        {
            return CreateResult(cmd, RemoteCommandStatus.Failed, -1, string.Empty,
                $"Endereço MAC inválido: '{rawMac}'.");
        }

        var macBytes = Convert.FromHexString(hex);
        var packet = new byte[6 + (16 * 6)];
        for (var i = 0; i < 6; i++)
        {
            packet[i] = 0xFF;
        }
        for (var i = 0; i < 16; i++)
        {
            Buffer.BlockCopy(macBytes, 0, packet, 6 + (i * 6), 6);
        }

        using var udp = new UdpClient();
        udp.EnableBroadcast = true;
        var endpoint = new IPEndPoint(IPAddress.Broadcast, 9);
        await udp.SendAsync(packet, packet.Length, endpoint);
        ct.ThrowIfCancellationRequested();

        return CreateResult(cmd, RemoteCommandStatus.Succeeded, 0,
            $"Magic Packet UDP enviado para {string.Join(":", macBytes.Select(b => b.ToString("X2")))} via 255.255.255.255:9.",
            string.Empty);
    }

    private static async Task<RemoteCommandResultDto> ExecuteWindowsUpdateScanAsync(
        RemoteCommandDispatchDto cmd,
        int timeoutSeconds,
        CancellationToken ct)
    {
        const string script =
            "$session = New-Object -ComObject Microsoft.Update.Session; " +
            "$searcher = $session.CreateUpdateSearcher(); " +
            "$result = $searcher.Search('IsInstalled=0 and Type=''Software'' and IsHidden=0'); " +
            "$updates = @($result.Updates | ForEach-Object { [PSCustomObject]@{ " +
            "Id = $_.Identity.UpdateID; Title = $_.Title; MsrcSeverity = $_.MsrcSeverity; " +
            "IsDownloaded = $_.IsDownloaded; RebootRequired = $_.RebootRequired } }); " +
            "$updates | ConvertTo-Json -Compress -Depth 3";

        return await RunProcessAsync(
            cmd,
            "powershell.exe",
            $"-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command \"{script}\"",
            timeoutSeconds,
            ct);
    }

    private static async Task<RemoteCommandResultDto> ExecuteWindowsUpdateInstallAsync(
        RemoteCommandDispatchDto cmd,
        int timeoutSeconds,
        CancellationToken ct)
    {
        const string script =
            "$session = New-Object -ComObject Microsoft.Update.Session; " +
            "$searcher = $session.CreateUpdateSearcher(); " +
            "$result = $searcher.Search('IsInstalled=0 and Type=''Software'' and IsHidden=0'); " +
            "if ($result.Updates.Count -eq 0) { 'Nenhuma atualização pendente.'; exit 0 }; " +
            "$toInstall = New-Object -ComObject Microsoft.Update.UpdateColl; " +
            "foreach ($u in $result.Updates) { if ($u.EulaAccepted -eq $false) { $u.AcceptEula() }; [void]$toInstall.Add($u) }; " +
            "$downloader = $session.CreateUpdateDownloader(); $downloader.Updates = $toInstall; [void]$downloader.Download(); " +
            "$installer = $session.CreateUpdateInstaller(); $installer.Updates = $toInstall; " +
            "$installResult = $installer.Install(); " +
            "\"ResultCode=$($installResult.ResultCode);RebootRequired=$($installResult.RebootRequired);Count=$($toInstall.Count)\"";

        return await RunProcessAsync(
            cmd,
            "powershell.exe",
            $"-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command \"{script}\"",
            timeoutSeconds,
            ct);
    }

    private static async Task<RemoteCommandResultDto> ExecuteNetworkDiscoveryAsync(
        RemoteCommandDispatchDto cmd,
        int timeoutSeconds,
        CancellationToken ct)
    {
        var (subnetPrefix, gatewayIp) = GetLocalIpv4SubnetPrefix();
        if (subnetPrefix is null)
        {
            return CreateResult(cmd, RemoteCommandStatus.Failed, -1, string.Empty,
                "Não foi possível determinar uma interface IPv4 ativa para descoberta de rede.");
        }

        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeoutCts.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));
        var token = timeoutCts.Token;

        var discovered = new List<DiscoveredNetworkAssetDto>();
        var discoveredLock = new object();
        using var semaphore = new SemaphoreSlim(32, 32);

        var tasks = Enumerable.Range(1, 254).Select(async host =>
        {
            await semaphore.WaitAsync(token);
            try
            {
                var ip = $"{subnetPrefix}.{host}";
                using var ping = new Ping();
                var reply = await ping.SendPingAsync(ip, 250);
                if (reply.Status != IPStatus.Success)
                {
                    return;
                }

                var openPorts = new List<int>();
                foreach (var port in DiscoveryPorts)
                {
                    if (await IsTcpPortOpenAsync(ip, port, 180, token))
                    {
                        openPorts.Add(port);
                    }
                }

                string? hostname = null;
                try
                {
                    var dnsTask = Dns.GetHostEntryAsync(ip);
                    var completed = await Task.WhenAny(dnsTask, Task.Delay(250, token));
                    if (completed == dnsTask && dnsTask.Status == TaskStatus.RanToCompletion)
                    {
                        hostname = dnsTask.Result.HostName;
                    }
                }
                catch
                {
                    // Hostname opcional
                }

                var assetType = ClassifyAssetType(ip, gatewayIp, openPorts);
                var dto = new DiscoveredNetworkAssetDto(
                    IpAddress: ip,
                    Hostname: hostname,
                    MacAddress: null,
                    AssetType: assetType,
                    OpenPorts: string.Join(",", openPorts),
                    IsOnline: true,
                    LatencyMs: (int)reply.RoundtripTime);

                lock (discoveredLock)
                {
                    discovered.Add(dto);
                }
            }
            catch
            {
                // Ignora falhas individuais de host
            }
            finally
            {
                semaphore.Release();
            }
        });

        await Task.WhenAll(tasks);

        var ordered = discovered
            .OrderBy(a => IPAddress.TryParse(a.IpAddress, out var parsed) ? parsed.GetAddressBytes()[3] : 999)
            .ToList();

        var json = JsonSerializer.Serialize(ordered, JsonOptions);
        return CreateResult(cmd, RemoteCommandStatus.Succeeded, 0, TruncateUtf8(json, MaxOutputBytes), string.Empty);
    }

    private static async Task<RemoteCommandResultDto> ExecuteApplySiteBlockPolicyAsync(
        RemoteCommandDispatchDto cmd,
        CancellationToken ct)
    {
        SiteBlockPayload? policy;
        try
        {
            policy = JsonSerializer.Deserialize<SiteBlockPayload>(cmd.Payload, JsonOptions);
        }
        catch (Exception ex)
        {
            return CreateResult(cmd, RemoteCommandStatus.Failed, -1, string.Empty, $"Payload inválido para ApplySiteBlockPolicy: {ex.Message}");
        }

        if (policy is null)
        {
            return CreateResult(cmd, RemoteCommandStatus.Failed, -1, string.Empty, "Payload vazio para ApplySiteBlockPolicy.");
        }

        var existingLines = File.Exists(HostsFilePath)
            ? (await File.ReadAllLinesAsync(HostsFilePath, ct)).ToList()
            : [];

        // Remove apenas o bloco gerenciado anteriormente pelo InfraWatch
        var newLines = new List<string>(existingLines.Count);
        var insideBlock = false;
        foreach (var line in existingLines)
        {
            var trimmed = line.Trim();
            if (trimmed.Equals(SiteBlockBeginMarker, StringComparison.OrdinalIgnoreCase))
            {
                insideBlock = true;
                continue;
            }
            if (trimmed.Equals(SiteBlockEndMarker, StringComparison.OrdinalIgnoreCase))
            {
                insideBlock = false;
                continue;
            }
            if (!insideBlock)
            {
                newLines.Add(line);
            }
        }

        var appliedDomains = new List<string>();
        if (policy.Enabled && policy.BlockedDomains is { Count: > 0 })
        {
            foreach (var rawDomain in policy.BlockedDomains)
            {
                var domain = (rawDomain ?? string.Empty).Trim().ToLowerInvariant();
                if (string.IsNullOrWhiteSpace(domain) || !DomainRegex().IsMatch(domain))
                {
                    continue;
                }
                if (!appliedDomains.Contains(domain, StringComparer.OrdinalIgnoreCase))
                {
                    appliedDomains.Add(domain);
                }
            }

            if (appliedDomains.Count > 0)
            {
                if (newLines.Count > 0 && !string.IsNullOrWhiteSpace(newLines[^1]))
                {
                    newLines.Add(string.Empty);
                }
                newLines.Add(SiteBlockBeginMarker);
                foreach (var domain in appliedDomains)
                {
                    newLines.Add($"127.0.0.1 {domain}");
                    if (!domain.StartsWith("www.", StringComparison.OrdinalIgnoreCase))
                    {
                        newLines.Add($"127.0.0.1 www.{domain}");
                    }
                }
                newLines.Add(SiteBlockEndMarker);
            }
        }

        await File.WriteAllLinesAsync(HostsFilePath, newLines, Encoding.UTF8, ct);

        return CreateResult(cmd, RemoteCommandStatus.Succeeded, 0,
            policy.Enabled
                ? $"Política de bloqueio aplicada ({appliedDomains.Count} domínio(s))."
                : "Política de bloqueio desativada; bloco InfraWatch removido do arquivo hosts.",
            string.Empty);
    }

    private static async Task<RemoteCommandResultDto> ExecuteSelfUpdateAgentAsync(
        RemoteCommandDispatchDto cmd,
        string? agentId,
        string? agentCredential,
        CancellationToken ct)
    {
        SelfUpdatePayload? payload;
        try
        {
            payload = JsonSerializer.Deserialize<SelfUpdatePayload>(cmd.Payload, JsonOptions);
        }
        catch (Exception ex)
        {
            return CreateResult(cmd, RemoteCommandStatus.Failed, -1, string.Empty,
                $"Payload inválido para SelfUpdateAgent: {ex.Message}");
        }

        if (payload is null ||
            string.IsNullOrWhiteSpace(payload.Version) ||
            string.IsNullOrWhiteSpace(payload.Sha256) ||
            string.IsNullOrWhiteSpace(payload.DownloadUrl))
        {
            return CreateResult(cmd, RemoteCommandStatus.Failed, -1, string.Empty,
                "Payload de SelfUpdateAgent deve conter version, sha256 e downloadUrl.");
        }

        var downloadUrl = payload.DownloadUrl.Trim();
        if (!downloadUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
            !downloadUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            return CreateResult(cmd, RemoteCommandStatus.Failed, -1, string.Empty,
                "downloadUrl inválida. Apenas http:// ou https:// são permitidos.");
        }

        var version = payload.Version.Trim();
        var expectedSha256 = payload.Sha256.Trim();
        var sanitizedVersion = Regex.Replace(version, @"[^a-zA-Z0-9._-]", "_");

        var updatesDir = @"C:\ProgramData\InfraWatch\Agent\updates";
        try
        {
            Directory.CreateDirectory(updatesDir);
        }
        catch
        {
            updatesDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "InfraWatch",
                "Agent",
                "updates");
            Directory.CreateDirectory(updatesDir);
        }

        var msiPath = Path.Combine(updatesDir, $"InfraWatchAgent-{sanitizedVersion}.msi");

        try
        {
            using var httpClient = new HttpClient { Timeout = TimeSpan.FromSeconds(180) };
            using var req = new HttpRequestMessage(HttpMethod.Get, downloadUrl);
            if (!string.IsNullOrWhiteSpace(agentId))
            {
                req.Headers.Add("X-Agent-Id", agentId);
            }
            if (!string.IsNullOrWhiteSpace(agentCredential))
            {
                req.Headers.Add("X-Agent-Credential", agentCredential);
            }

            using var resp = await httpClient.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
            if (!resp.IsSuccessStatusCode)
            {
                return CreateResult(cmd, RemoteCommandStatus.Failed, (int)resp.StatusCode, string.Empty,
                    $"Falha ao baixar MSI ({(int)resp.StatusCode} {resp.ReasonPhrase}).");
            }

            await using (var remoteStream = await resp.Content.ReadAsStreamAsync(ct))
            await using (var fileStream = new FileStream(msiPath, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                await remoteStream.CopyToAsync(fileStream, ct);
            }

            string actualSha256;
            await using (var readStream = new FileStream(msiPath, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                var hashBytes = await SHA256.HashDataAsync(readStream, ct);
                actualSha256 = Convert.ToHexString(hashBytes);
            }

            if (!string.Equals(actualSha256, expectedSha256, StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    File.Delete(msiPath);
                }
                catch
                {
                    // Melhor esforço ao remover arquivo corrompido/inválido
                }

                return CreateResult(cmd, RemoteCommandStatus.Failed, -1, string.Empty,
                    $"Falha na validação SHA-256. Esperado: {expectedSha256}, obtido: {actualSha256}. Arquivo removido.");
            }

            var logPath = Path.Combine(updatesDir, $"update-{sanitizedVersion}.log");
            var psi = new ProcessStartInfo
            {
                FileName = "cmd.exe",
                Arguments = $"/c ping 127.0.0.1 -n 4 > nul & msiexec.exe /i \"{msiPath}\" /qn /norestart /l*v \"{logPath}\"",
                UseShellExecute = false,
                CreateNoWindow = true
            };

            Process.Start(psi);

            return CreateResult(cmd, RemoteCommandStatus.Succeeded, 0,
                $"Atualização para v{version} validada (SHA-256 OK) e iniciada silenciosamente.",
                string.Empty);
        }
        catch (Exception ex)
        {
            return CreateResult(cmd, RemoteCommandStatus.Failed, -1, string.Empty,
                $"Erro durante SelfUpdateAgent: {ex.Message}");
        }
    }

    private static async Task<RemoteCommandResultDto> RunProcessAsync(
        RemoteCommandDispatchDto cmd,
        string fileName,
        string arguments,
        int timeoutSeconds,
        CancellationToken ct)
    {
        var psi = new ProcessStartInfo
        {
            FileName = fileName,
            Arguments = arguments,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8
        };

        using var process = new Process { StartInfo = psi };
        process.Start();

        var stdOutTask = process.StandardOutput.ReadToEndAsync(ct);
        var stdErrTask = process.StandardError.ReadToEndAsync(ct);

        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeoutCts.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));

        try
        {
            await process.WaitForExitAsync(timeoutCts.Token);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            try
            {
                process.Kill(entireProcessTree: true);
            }
            catch
            {
                // Melhor esforço ao encerrar processo após timeout
            }

            return CreateResult(cmd, RemoteCommandStatus.TimedOut, -1, string.Empty,
                $"Comando excedeu o tempo limite de {timeoutSeconds}s.");
        }

        var stdOut = TruncateUtf8(await stdOutTask, MaxOutputBytes);
        var stdErr = TruncateUtf8(await stdErrTask, MaxOutputBytes);
        var status = process.ExitCode == 0 ? RemoteCommandStatus.Succeeded : RemoteCommandStatus.Failed;

        return CreateResult(cmd, status, process.ExitCode, stdOut, stdErr);
    }

    private static (string? Prefix, string? GatewayIp) GetLocalIpv4SubnetPrefix()
    {
        foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (ni.OperationalStatus != OperationalStatus.Up ||
                ni.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel)
            {
                continue;
            }

            var props = ni.GetIPProperties();
            var unicast = props.UnicastAddresses
                .FirstOrDefault(a => a.Address.AddressFamily == AddressFamily.InterNetwork &&
                                     !IPAddress.IsLoopback(a.Address));
            if (unicast is null)
            {
                continue;
            }

            var bytes = unicast.Address.GetAddressBytes();
            var prefix = $"{bytes[0]}.{bytes[1]}.{bytes[2]}";
            var gw = props.GatewayAddresses
                .FirstOrDefault(g => g.Address.AddressFamily == AddressFamily.InterNetwork)?
                .Address.ToString();

            return (prefix, gw);
        }

        return (null, null);
    }

    private static async Task<bool> IsTcpPortOpenAsync(string ip, int port, int timeoutMs, CancellationToken ct)
    {
        try
        {
            using var client = new TcpClient();
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(timeoutMs);
            await client.ConnectAsync(ip, port, cts.Token);
            return client.Connected;
        }
        catch
        {
            return false;
        }
    }

    private static string ClassifyAssetType(string ip, string? gatewayIp, List<int> openPorts)
    {
        if (openPorts.Contains(9100))
        {
            return "Impressora";
        }
        if ((!string.IsNullOrWhiteSpace(gatewayIp) && ip == gatewayIp) || ip.EndsWith(".1", StringComparison.Ordinal))
        {
            return "Roteador";
        }
        if (openPorts.Contains(554))
        {
            return "Camera";
        }
        if (openPorts.Contains(3389) || openPorts.Contains(445))
        {
            return "Servidor";
        }
        if (openPorts.Contains(22) || openPorts.Contains(80) || openPorts.Contains(443))
        {
            return "DispositivoRede";
        }
        return "Estacao";
    }

    private static string EscapePowerShellDoubleQuotes(string input) =>
        (input ?? string.Empty).Replace("\"", "\\\"");

    private static string TruncateUtf8(string value, int maxBytes)
    {
        if (string.IsNullOrEmpty(value))
        {
            return string.Empty;
        }

        var bytes = Encoding.UTF8.GetBytes(value);
        if (bytes.Length <= maxBytes)
        {
            return value;
        }

        return Encoding.UTF8.GetString(bytes, 0, maxBytes) + "\n...[saída truncada em 32 KB]";
    }

    private static RemoteCommandResultDto CreateResult(
        RemoteCommandDispatchDto cmd,
        RemoteCommandStatus status,
        int exitCode,
        string stdOut,
        string stdErr) =>
        new(
            CommandId: cmd.CommandId,
            DeviceId: cmd.DeviceId,
            Status: status,
            ExitCode: exitCode,
            StdOut: stdOut,
            StdErr: stdErr,
            CompletedAtUtc: DateTimeOffset.UtcNow);

    private sealed record SiteBlockPayload(bool Enabled, List<string>? BlockedDomains);
    private sealed record SelfUpdatePayload(Guid? ReleaseId, string? Version, string? DownloadUrl, string? Sha256);
}
