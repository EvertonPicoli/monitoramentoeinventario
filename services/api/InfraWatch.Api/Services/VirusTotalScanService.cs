using System.Net;
using System.Text.Json;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Contracts.Enums;
using InfraWatch.Contracts.Processes;
using Microsoft.EntityFrameworkCore;

namespace InfraWatch.Api.Services;

public sealed class VirusTotalScanService(
    InfraWatchDbContext db,
    IHttpClientFactory httpClientFactory,
    IConfiguration configuration,
    AuditService auditService,
    ILogger<VirusTotalScanService> logger)
{
    public const string SettingKey = "VirusTotal:ApiKey";
    public const string HttpClientName = "VirusTotalClient";

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    public async Task<(string? ApiKey, string Source)> ResolveApiKeyAsync(CancellationToken ct = default)
    {
        var dbSetting = await db.SystemSettings
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Key == SettingKey, ct);

        if (dbSetting is not null && !string.IsNullOrWhiteSpace(dbSetting.Value))
        {
            return (dbSetting.Value.Trim(), "Database");
        }

        var envKey = configuration[SettingKey];
        if (!string.IsNullOrWhiteSpace(envKey))
        {
            return (envKey.Trim(), "Environment");
        }

        return (null, "None");
    }

    public static string? MaskApiKey(string? apiKey)
    {
        if (string.IsNullOrWhiteSpace(apiKey))
            return null;

        var trimmed = apiKey.Trim();
        if (trimmed.Length <= 8)
            return new string('*', trimmed.Length);

        return $"{trimmed[..4]}{new string('*', Math.Min(16, trimmed.Length - 8))}{trimmed[^4..]}";
    }

    public async Task<DeviceVirusScanResultDto> ScanDeviceProcessesAsync(
        Device device,
        int maxLiveLookups = 20,
        CancellationToken ct = default)
    {
        maxLiveLookups = Math.Clamp(maxLiveLookups, 1, 100);
        var now = DateTimeOffset.UtcNow;

        var (apiKey, _) = await ResolveApiKeyAsync(ct);
        if (string.IsNullOrWhiteSpace(apiKey))
        {
            return new DeviceVirusScanResultDto
            {
                DeviceId = device.Id,
                DeviceHostname = device.Hostname,
                ScannedAtUtc = now,
                ApiConfigured = false,
                Notice = "Chave da API do VirusTotal não configurada. Acesse Configurações → Integração VirusTotal e informe sua API Key gratuita de virustotal.com."
            };
        }

        var snapshot = await db.DeviceProcessSnapshots
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.DeviceId == device.Id, ct);

        if (snapshot is null)
        {
            return new DeviceVirusScanResultDto
            {
                DeviceId = device.Id,
                DeviceHostname = device.Hostname,
                ScannedAtUtc = now,
                ApiConfigured = true,
                Notice = "Nenhum snapshot de processos disponível para este equipamento. Aguarde a próxima coleta do agente."
            };
        }

        List<RunningProcessDto> processes;
        try
        {
            processes = JsonSerializer.Deserialize<List<RunningProcessDto>>(snapshot.ProcessesJson, JsonOptions) ?? [];
        }
        catch (JsonException ex)
        {
            logger.LogWarning(ex, "Falha ao desserializar ProcessesJson do equipamento {DeviceId}.", device.Id);
            processes = [];
        }

        if (processes.Count == 0)
        {
            return new DeviceVirusScanResultDto
            {
                DeviceId = device.Id,
                DeviceHostname = device.Hostname,
                ScannedAtUtc = now,
                ApiConfigured = true,
                Notice = "O snapshot mais recente não contém processos registrados."
            };
        }

        // Deduplica hashes priorizando executáveis fora de C:\Windows\System32 para otimizar a cota gratuita
        var hashGroups = processes
            .Where(p => !string.IsNullOrWhiteSpace(p.ExecutableSha256))
            .GroupBy(p => p.ExecutableSha256!.Trim().ToLowerInvariant())
            .Select(g => new
            {
                Sha256 = g.Key,
                IsSystem32 = g.All(p => IsSystem32Path(p.ExecutablePath))
            })
            .OrderBy(x => x.IsSystem32)
            .ThenBy(x => x.Sha256, StringComparer.Ordinal)
            .ToList();

        var uniqueHashes = hashGroups.Select(x => x.Sha256).ToList();
        var cacheThreshold = now.AddHours(-24);

        var existingCaches = uniqueHashes.Count > 0
            ? await db.VirusTotalHashCaches
                .Where(c => uniqueHashes.Contains(c.Sha256))
                .ToDictionaryAsync(c => c.Sha256, StringComparer.OrdinalIgnoreCase, ct)
            : new Dictionary<string, VirusTotalHashCache>(StringComparer.OrdinalIgnoreCase);

        var lookupResults = new Dictionary<string, HashLookupOutcome>(StringComparer.OrdinalIgnoreCase);
        var client = httpClientFactory.CreateClient(HttpClientName);

        var liveLookupsDone = 0;
        var rateLimited = false;
        var authInvalid = false;
        var cacheDirty = false;

        foreach (var entry in hashGroups)
        {
            if (existingCaches.TryGetValue(entry.Sha256, out var cached) && cached.CheckedAtUtc >= cacheThreshold)
            {
                lookupResults[entry.Sha256] = new HashLookupOutcome
                {
                    Verdict = cached.Verdict,
                    MaliciousCount = cached.MaliciousCount,
                    SuspiciousCount = cached.SuspiciousCount,
                    HarmlessCount = cached.HarmlessCount,
                    UndetectedCount = cached.UndetectedCount,
                    TotalEngines = cached.TotalEngines,
                    ThreatLabel = cached.ThreatLabel,
                    VirusTotalUrl = cached.VirusTotalUrl,
                    FromCache = true,
                    ScannedAtUtc = cached.CheckedAtUtc,
                    Message = cached.Verdict == VirusTotalVerdict.NotFound
                        ? "Hash não encontrado na base do VirusTotal (cache)."
                        : null
                };
                continue;
            }

            if (authInvalid)
            {
                lookupResults[entry.Sha256] = new HashLookupOutcome
                {
                    Verdict = VirusTotalVerdict.Error,
                    ScannedAtUtc = now,
                    Message = "API Key do VirusTotal inválida ou sem permissão."
                };
                continue;
            }

            if (rateLimited)
            {
                lookupResults[entry.Sha256] = new HashLookupOutcome
                {
                    Verdict = VirusTotalVerdict.NotFound,
                    ScannedAtUtc = now,
                    Message = "Na fila: limite de requisições por minuto do VirusTotal atingido."
                };
                continue;
            }

            if (liveLookupsDone >= maxLiveLookups)
            {
                lookupResults[entry.Sha256] = new HashLookupOutcome
                {
                    Verdict = VirusTotalVerdict.NotFound,
                    ScannedAtUtc = now,
                    Message = $"Na fila: aguardando próxima rodada (lote de {maxLiveLookups} consultas)."
                };
                continue;
            }

            liveLookupsDone++;
            try
            {
                using var request = new HttpRequestMessage(HttpMethod.Get, $"files/{entry.Sha256}");
                request.Headers.TryAddWithoutValidation("x-apikey", apiKey);
                request.Headers.TryAddWithoutValidation("Accept", "application/json");

                using var response = await client.SendAsync(request, ct);

                if (response.StatusCode == HttpStatusCode.Unauthorized || response.StatusCode == HttpStatusCode.Forbidden)
                {
                    authInvalid = true;
                    lookupResults[entry.Sha256] = new HashLookupOutcome
                    {
                        Verdict = VirusTotalVerdict.Error,
                        ScannedAtUtc = now,
                        Message = "API Key do VirusTotal inválida ou expirada (HTTP 401/403)."
                    };
                    continue;
                }

                if (response.StatusCode == HttpStatusCode.TooManyRequests)
                {
                    rateLimited = true;
                    lookupResults[entry.Sha256] = new HashLookupOutcome
                    {
                        Verdict = VirusTotalVerdict.NotFound,
                        ScannedAtUtc = now,
                        Message = "Limite de cota do VirusTotal (HTTP 429) atingido. Resultados anteriores foram preservados."
                    };
                    continue;
                }

                if (response.StatusCode == HttpStatusCode.NotFound)
                {
                    var vtUrl = $"https://www.virustotal.com/gui/file/{entry.Sha256}";
                    UpsertCache(existingCaches, entry.Sha256, VirusTotalVerdict.NotFound, 0, 0, 0, 0, 0, null, vtUrl, now);
                    cacheDirty = true;

                    lookupResults[entry.Sha256] = new HashLookupOutcome
                    {
                        Verdict = VirusTotalVerdict.NotFound,
                        VirusTotalUrl = vtUrl,
                        FromCache = false,
                        ScannedAtUtc = now,
                        Message = "Hash não encontrado na base do VirusTotal."
                    };
                    continue;
                }

                if (!response.IsSuccessStatusCode)
                {
                    logger.LogWarning("VirusTotal retornou HTTP {StatusCode} para hash {Sha256}.", (int)response.StatusCode, entry.Sha256);
                    lookupResults[entry.Sha256] = new HashLookupOutcome
                    {
                        Verdict = VirusTotalVerdict.Error,
                        ScannedAtUtc = now,
                        Message = $"Erro na API do VirusTotal (HTTP {(int)response.StatusCode})."
                    };
                    continue;
                }

                await using var stream = await response.Content.ReadAsStreamAsync(ct);
                using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: ct);

                var (malicious, suspicious, harmless, undetected, totalEngines, threatLabel) = ParseVirusTotalResponse(doc.RootElement);
                var verdict = malicious > 0
                    ? VirusTotalVerdict.Malicious
                    : suspicious > 0
                        ? VirusTotalVerdict.Suspicious
                        : VirusTotalVerdict.Clean;

                var guiUrl = $"https://www.virustotal.com/gui/file/{entry.Sha256}";
                UpsertCache(existingCaches, entry.Sha256, verdict, malicious, suspicious, harmless, undetected, totalEngines, threatLabel, guiUrl, now);
                cacheDirty = true;

                lookupResults[entry.Sha256] = new HashLookupOutcome
                {
                    Verdict = verdict,
                    MaliciousCount = malicious,
                    SuspiciousCount = suspicious,
                    HarmlessCount = harmless,
                    UndetectedCount = undetected,
                    TotalEngines = totalEngines,
                    ThreatLabel = threatLabel,
                    VirusTotalUrl = guiUrl,
                    FromCache = false,
                    ScannedAtUtc = now
                };
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Erro ao consultar hash {Sha256} no VirusTotal.", entry.Sha256);
                lookupResults[entry.Sha256] = new HashLookupOutcome
                {
                    Verdict = VirusTotalVerdict.Error,
                    ScannedAtUtc = now,
                    Message = "Falha de comunicação com a API do VirusTotal."
                };
            }
        }

        if (cacheDirty)
        {
            await db.SaveChangesAsync(ct);
        }

        var items = new List<ProcessVirusScanItemDto>(processes.Count);
        var maliciousProcesses = 0;
        var suspiciousProcesses = 0;
        var cleanProcesses = 0;
        var unknownProcesses = 0;
        var skippedNoHash = 0;

        foreach (var proc in processes)
        {
            if (string.IsNullOrWhiteSpace(proc.ExecutableSha256))
            {
                skippedNoHash++;
                var diag = DiagnoseProcessWithoutHash(proc);
                switch (diag.Verdict)
                {
                    case VirusTotalVerdict.Clean:
                        cleanProcesses++;
                        break;
                    case VirusTotalVerdict.Suspicious:
                        suspiciousProcesses++;
                        break;
                    default:
                        unknownProcesses++;
                        break;
                }

                items.Add(new ProcessVirusScanItemDto
                {
                    Pid = proc.Pid,
                    Name = proc.Name,
                    ExecutablePath = proc.ExecutablePath,
                    Sha256 = null,
                    Verdict = diag.Verdict,
                    ThreatLabel = diag.Label,
                    ScannedAtUtc = now,
                    Message = diag.Diagnosis
                });
                continue;
            }

            var normalizedHash = proc.ExecutableSha256.Trim().ToLowerInvariant();
            if (!lookupResults.TryGetValue(normalizedHash, out var outcome))
            {
                unknownProcesses++;
                items.Add(new ProcessVirusScanItemDto
                {
                    Pid = proc.Pid,
                    Name = proc.Name,
                    ExecutablePath = proc.ExecutablePath,
                    Sha256 = normalizedHash,
                    Verdict = VirusTotalVerdict.NotFound,
                    ScannedAtUtc = now,
                    Message = "Hash não analisado nesta execução."
                });
                continue;
            }

            switch (outcome.Verdict)
            {
                case VirusTotalVerdict.Malicious:
                    maliciousProcesses++;
                    break;
                case VirusTotalVerdict.Suspicious:
                    suspiciousProcesses++;
                    break;
                case VirusTotalVerdict.Clean:
                    cleanProcesses++;
                    break;
                default:
                    unknownProcesses++;
                    break;
            }

            items.Add(new ProcessVirusScanItemDto
            {
                Pid = proc.Pid,
                Name = proc.Name,
                ExecutablePath = proc.ExecutablePath,
                Sha256 = normalizedHash,
                Verdict = outcome.Verdict,
                MaliciousCount = outcome.MaliciousCount,
                SuspiciousCount = outcome.SuspiciousCount,
                HarmlessCount = outcome.HarmlessCount,
                UndetectedCount = outcome.UndetectedCount,
                TotalEngines = outcome.TotalEngines,
                ThreatLabel = outcome.ThreatLabel,
                VirusTotalUrl = outcome.VirusTotalUrl,
                FromCache = outcome.FromCache,
                ScannedAtUtc = outcome.ScannedAtUtc,
                Message = outcome.Message
            });
        }

        // Ordena Malicious e Suspicious no topo
        var orderedItems = items
            .OrderBy(i => GetVerdictSortOrder(i.Verdict))
            .ThenByDescending(i => i.MaliciousCount)
            .ThenByDescending(i => i.SuspiciousCount)
            .ThenBy(i => i.Name, StringComparer.OrdinalIgnoreCase)
            .ToList();

        if (maliciousProcesses > 0)
        {
            await CreateMalwareAlertAndAuditAsync(device, orderedItems.Where(i => i.Verdict == VirusTotalVerdict.Malicious).ToList(), now, ct);
        }

        string? notice = null;
        if (authInvalid)
        {
            notice = "A chave da API do VirusTotal configurada é inválida ou foi rejeitada (HTTP 401/403). Verifique em Configurações → Integração VirusTotal.";
        }
        else if (rateLimited)
        {
            notice = "Limite de cota da API gratuita do VirusTotal (4 req/min) atingido. Os resultados já obtidos e o cache de 24h foram preservados.";
        }
        else if (uniqueHashes.Count > liveLookupsDone + existingCaches.Count(kv => kv.Value.CheckedAtUtc >= cacheThreshold))
        {
            notice = $"Varredura parcial concluída ({liveLookupsDone} novas consultas ao vivo). Execute novamente para analisar os hashes restantes aproveitando o cache de 24h.";
        }

        return new DeviceVirusScanResultDto
        {
            DeviceId = device.Id,
            DeviceHostname = device.Hostname,
            ScannedAtUtc = now,
            ApiConfigured = true,
            TotalProcessesAnalyzed = processes.Count,
            TotalUniqueHashes = uniqueHashes.Count,
            MaliciousCount = maliciousProcesses,
            SuspiciousCount = suspiciousProcesses,
            CleanCount = cleanProcesses,
            UnknownCount = unknownProcesses,
            SkippedNoHashCount = skippedNoHash,
            RateLimited = rateLimited,
            Notice = notice,
            Items = orderedItems
        };
    }

    private void UpsertCache(
        Dictionary<string, VirusTotalHashCache> existingCaches,
        string sha256,
        VirusTotalVerdict verdict,
        int malicious,
        int suspicious,
        int harmless,
        int undetected,
        int totalEngines,
        string? threatLabel,
        string vtUrl,
        DateTimeOffset now)
    {
        if (existingCaches.TryGetValue(sha256, out var cache))
        {
            cache.Verdict = verdict;
            cache.MaliciousCount = malicious;
            cache.SuspiciousCount = suspicious;
            cache.HarmlessCount = harmless;
            cache.UndetectedCount = undetected;
            cache.TotalEngines = totalEngines;
            cache.ThreatLabel = threatLabel;
            cache.VirusTotalUrl = vtUrl;
            cache.CheckedAtUtc = now;
        }
        else
        {
            cache = new VirusTotalHashCache
            {
                Sha256 = sha256,
                Verdict = verdict,
                MaliciousCount = malicious,
                SuspiciousCount = suspicious,
                HarmlessCount = harmless,
                UndetectedCount = undetected,
                TotalEngines = totalEngines,
                ThreatLabel = threatLabel,
                VirusTotalUrl = vtUrl,
                CheckedAtUtc = now
            };
            db.VirusTotalHashCaches.Add(cache);
            existingCaches[sha256] = cache;
        }
    }

    private async Task CreateMalwareAlertAndAuditAsync(
        Device device,
        List<ProcessVirusScanItemDto> maliciousItems,
        DateTimeOffset now,
        CancellationToken ct)
    {
        var topNames = string.Join(", ", maliciousItems.Select(m => m.Name).Distinct(StringComparer.OrdinalIgnoreCase).Take(5));
        var dedupKey = $"virustotal:malware:{device.Id:N}";

        var existingAlert = await db.AlertInstances
            .FirstOrDefaultAsync(a =>
                a.DeviceId == device.Id &&
                a.DeduplicationKey == dedupKey &&
                a.Status != AlertStatus.Resolved, ct);

        if (existingAlert is null)
        {
            var alert = new AlertInstance
            {
                TenantId = device.TenantId,
                DeviceId = device.Id,
                DeduplicationKey = dedupKey,
                Title = $"Malware detectado pelo VirusTotal em {device.Hostname}",
                Message = $"{maliciousItems.Count} processo(s) classificado(s) como malicioso(s) pelo VirusTotal: {topNames}.",
                Category = "Security",
                Severity = AlertSeverity.Critical,
                Status = AlertStatus.Open,
                CurrentValue = maliciousItems.Count,
                ThresholdValue = 1,
                OpenedAtUtc = now,
                LastTriggeredAtUtc = now,
                TriggerCount = 1
            };
            db.AlertInstances.Add(alert);
            await db.SaveChangesAsync(ct);
        }
        else
        {
            existingAlert.Message = $"{maliciousItems.Count} processo(s) classificado(s) como malicioso(s) pelo VirusTotal: {topNames}.";
            existingAlert.Severity = AlertSeverity.Critical;
            existingAlert.CurrentValue = maliciousItems.Count;
            existingAlert.LastTriggeredAtUtc = now;
            existingAlert.TriggerCount++;
            await db.SaveChangesAsync(ct);
        }

        await auditService.RecordAsync(
            "VIRUSTOTAL_MALWARE_DETECTED",
            nameof(Device),
            device.Id.ToString(),
            new
            {
                device.Hostname,
                MaliciousCount = maliciousItems.Count,
                Processes = maliciousItems.Select(m => new { m.Pid, m.Name, m.Sha256, m.MaliciousCount, m.ThreatLabel }).Take(10)
            },
            tenantIdOverride: device.TenantId,
            ct: ct);
    }

    private static (int Malicious, int Suspicious, int Harmless, int Undetected, int TotalEngines, string? ThreatLabel) ParseVirusTotalResponse(JsonElement root)
    {
        var malicious = 0;
        var suspicious = 0;
        var harmless = 0;
        var undetected = 0;
        var totalEngines = 0;
        string? threatLabel = null;

        if (!root.TryGetProperty("data", out var data) || !data.TryGetProperty("attributes", out var attributes))
        {
            return (0, 0, 0, 0, 0, null);
        }

        if (attributes.TryGetProperty("last_analysis_stats", out var stats) && stats.ValueKind == JsonValueKind.Object)
        {
            malicious = GetInt(stats, "malicious");
            suspicious = GetInt(stats, "suspicious");
            harmless = GetInt(stats, "harmless");
            undetected = GetInt(stats, "undetected");

            foreach (var prop in stats.EnumerateObject())
            {
                if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetInt32(out var val))
                {
                    totalEngines += val;
                }
            }
        }

        if (attributes.TryGetProperty("popular_threat_classification", out var classification) &&
            classification.ValueKind == JsonValueKind.Object &&
            classification.TryGetProperty("suggested_threat_label", out var labelEl) &&
            labelEl.ValueKind == JsonValueKind.String)
        {
            threatLabel = labelEl.GetString();
        }

        return (malicious, suspicious, harmless, undetected, totalEngines, threatLabel);
    }

    private static int GetInt(JsonElement obj, string propertyName)
    {
        return obj.TryGetProperty(propertyName, out var el) && el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out var v)
            ? v
            : 0;
    }

    private static readonly HashSet<string> KnownProtectedWindowsProcesses = new(StringComparer.OrdinalIgnoreCase)
    {
        "System", "Idle", "Registry", "Memory Compression", "Secure System", "vmmem", "vmmemWSL",
        "smss", "csrss", "wininit", "winlogon", "services", "lsass", "lsaiso", "fontdrvhost",
        "dwm", "audiodg", "MsMpEng", "NisSrv", "MpDefenderCoreService", "SecurityHealthService",
        "SgrmBroker", "svchost", "spoolsv", "WmiPrvSE", "conhost", "sihost", "ctfmon", "taskhostw",
        "explorer", "dllhost", "dasHost", "WUDFHost", "sppsvc", "TrustedInstaller", "TiWorker",
        "RuntimeBroker", "SearchIndexer", "SearchHost", "StartMenuExperienceHost", "ShellExperienceHost",
        "TextInputHost", "LockApp", "ApplicationFrameHost", "AggregatorHost", "SystemSettingsBroker",
        "MoUsoCoreWorker", "UsoCoreWorker", "wuauclt", "sedsvc", "upfc", "CompatTelRunner",
        "NVDisplay.Container", "nvcontainer", "IntelCpHDCPSvc", "igfxCUIService", "RtkAudUService64"
    };

    private static (VirusTotalVerdict Verdict, string Label, string Diagnosis) DiagnoseProcessWithoutHash(RunningProcessDto proc)
    {
        var rawName = (proc.Name ?? string.Empty).Trim();
        var cleanName = rawName.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)
            ? rawName[..^4]
            : rawName;
        var path = (proc.ExecutablePath ?? string.Empty).Trim();

        // 1. Kernel / System PIDs (0, 4) ou processos nativos protegidos pelo Windows (PPL)
        if (proc.Pid <= 4 || KnownProtectedWindowsProcesses.Contains(cleanName))
        {
            if (string.IsNullOrEmpty(path) ||
                path.StartsWith(@"C:\Windows\", StringComparison.OrdinalIgnoreCase) ||
                path.StartsWith(@"C:\ProgramData\Microsoft\Windows Defender\", StringComparison.OrdinalIgnoreCase) ||
                path.StartsWith(@"C:\Program Files\WindowsApps\", StringComparison.OrdinalIgnoreCase))
            {
                return (
                    VirusTotalVerdict.Clean,
                    "Sistema Windows (PPL)",
                    "Processo nativo protegido do Windows (Protected Process Light). O kernel bloqueia a leitura do binário por segurança — comportamento normal."
                );
            }
        }

        // 2. Executável em pasta protegida do Windows
        if (!string.IsNullOrEmpty(path) &&
            (path.StartsWith(@"C:\Windows\System32\", StringComparison.OrdinalIgnoreCase) ||
             path.StartsWith(@"C:\Windows\SysWOW64\", StringComparison.OrdinalIgnoreCase) ||
             path.StartsWith(@"C:\Windows\WinSxS\", StringComparison.OrdinalIgnoreCase)))
        {
            return (
                VirusTotalVerdict.Clean,
                "Binário do Windows",
                "Executável localizado em diretório protegido do Windows sem acesso de leitura de hash pelo agente. Comportamento esperado."
            );
        }

        // 3. Executável em pasta temporária ou de downloads sem acesso ao hash — suspeito!
        if (!string.IsNullOrEmpty(path) &&
            (path.Contains(@"\Temp\", StringComparison.OrdinalIgnoreCase) ||
             path.Contains(@"\Downloads\", StringComparison.OrdinalIgnoreCase) ||
             path.Contains(@"\Users\Public\", StringComparison.OrdinalIgnoreCase)))
        {
            return (
                VirusTotalVerdict.Suspicious,
                "Sem Hash em Pasta Temporária",
                "Processo executando em diretório temporário/público sem permitir leitura do hash SHA-256. Recomenda-se inspeção manual imediata."
            );
        }

        // 4. Executável em Program Files / Program Files (x86) (ex.: antivírus, anti-cheat, DRM ou >100 MB)
        if (!string.IsNullOrEmpty(path) &&
            (path.StartsWith(@"C:\Program Files\", StringComparison.OrdinalIgnoreCase) ||
             path.StartsWith(@"C:\Program Files (x86)\", StringComparison.OrdinalIgnoreCase)))
        {
            return (
                VirusTotalVerdict.NoHash,
                "App Protegido / Grande",
                "Aplicativo instalado em Arquivos de Programas cujo binário está bloqueado (PPL/DRM/Anti-Cheat) ou excede 100 MB. Verifique se é um software autorizado."
            );
        }

        // 5. Outros processos sem caminho/hash (ex.: serviço isolado ou encerrado durante a coleta)
        return (
            VirusTotalVerdict.NoHash,
            "Acesso Restrito (PPL)",
            "O Windows restringiu o acesso ao caminho/binário deste processo (proteção de privilégio ou encerrado durante a coleta). Monitore se o nome for incomum."
        );
    }

    private static bool IsSystem32Path(string? path)
    {
        if (string.IsNullOrWhiteSpace(path))
            return false;

        return path.StartsWith(@"C:\Windows\System32", StringComparison.OrdinalIgnoreCase);
    }

    private static int GetVerdictSortOrder(VirusTotalVerdict verdict) => verdict switch
    {
        VirusTotalVerdict.Malicious => 0,
        VirusTotalVerdict.Suspicious => 1,
        VirusTotalVerdict.Error => 2,
        VirusTotalVerdict.Clean => 3,
        VirusTotalVerdict.NotFound => 4,
        VirusTotalVerdict.NoHash => 5,
        _ => 6
    };

    private sealed class HashLookupOutcome
    {
        public VirusTotalVerdict Verdict { get; init; }
        public int MaliciousCount { get; init; }
        public int SuspiciousCount { get; init; }
        public int HarmlessCount { get; init; }
        public int UndetectedCount { get; init; }
        public int TotalEngines { get; init; }
        public string? ThreatLabel { get; init; }
        public string? VirusTotalUrl { get; init; }
        public bool FromCache { get; init; }
        public DateTimeOffset ScannedAtUtc { get; init; }
        public string? Message { get; init; }
    }
}
