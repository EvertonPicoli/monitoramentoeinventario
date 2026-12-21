using System.Collections.Concurrent;
using System.Diagnostics;
using System.Management;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Contracts.Processes;
using Microsoft.Extensions.Logging;

namespace InfraWatch.Agent.Collectors.Processes;

[SupportedOSPlatform("windows")]
public sealed class WindowsProcessCollector : IProcessCollector
{
    private const int MaxProcessesToSend = 120;
    private const int MaxFileMetadataCacheEntries = 1000;
    private const long MaxHashableFileSizeBytes = 100L * 1024L * 1024L;
    private const int MaxCommandLineLength = 500;

    private readonly record struct CpuSample(TimeSpan TotalProcessorTime, DateTimeOffset SampledAtUtc);

    private readonly record struct WmiProcessInfo(
        int? ParentPid,
        string? CommandLine,
        long? IoReadBytes,
        long? IoWriteBytes);

    private sealed record CachedFileMetadata(
        DateTime LastWriteTimeUtc,
        long FileSizeBytes,
        string? Sha256Hex,
        string? CompanyName,
        string? FileDescription,
        string? FileVersion,
        bool? IsSigned,
        string? SignerName);

    private readonly ConcurrentDictionary<(int Pid, long StartTimeTicks), CpuSample> _previousCpuSamples = new();
    private readonly ConcurrentDictionary<string, CachedFileMetadata> _fileMetadataCache = new(StringComparer.OrdinalIgnoreCase);
    private readonly ILogger<WindowsProcessCollector> _logger;

    public WindowsProcessCollector(ILogger<WindowsProcessCollector> logger)
    {
        _logger = logger;
    }

    public Task<ProcessSnapshotBatchRequest> CollectProcessesAsync(CancellationToken cancellationToken = default)
    {
        var nowUtc = DateTimeOffset.UtcNow;
        var processorCount = Math.Max(1, Environment.ProcessorCount);
        var collected = new List<RunningProcessDto>(256);
        var processMap = new Dictionary<int, (string Name, string? ExecutablePath)>(256);
        var activeKeys = new HashSet<(int Pid, long StartTimeTicks)>();
        double totalCpuPercent = 0;
        long totalMemoryBytes = 0;

        var wmiInfoByPid = QueryWmiProcessInfo();

        Process[] rawProcesses;
        try
        {
            rawProcesses = Process.GetProcesses();
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Falha ao enumerar processos do sistema.");
            return Task.FromResult(new ProcessSnapshotBatchRequest
            {
                BatchId = Guid.NewGuid(),
                CollectedAtUtc = nowUtc
            });
        }

        try
        {
            foreach (var proc in rawProcesses)
            {
                using (proc)
                {
                    if (cancellationToken.IsCancellationRequested)
                    {
                        continue;
                    }

                    int pid;
                    string name;
                    try
                    {
                        pid = proc.Id;
                        name = proc.ProcessName;
                    }
                    catch
                    {
                        continue;
                    }

                    long workingSetBytes = 0;
                    try { workingSetBytes = proc.WorkingSet64; } catch { }

                    long privateMemoryBytes = 0;
                    try { privateMemoryBytes = proc.PrivateMemorySize64; } catch { }

                    int threadCount = 0;
                    try { threadCount = proc.Threads.Count; } catch { }

                    int handleCount = 0;
                    try { handleCount = proc.HandleCount; } catch { }

                    bool responding = true;
                    try { responding = proc.Responding; } catch { }

                    string? windowTitle = null;
                    try
                    {
                        var title = proc.MainWindowTitle;
                        if (!string.IsNullOrWhiteSpace(title))
                        {
                            windowTitle = title;
                        }
                    }
                    catch { }

                    string? executablePath = null;
                    try
                    {
                        executablePath = proc.MainModule?.FileName;
                    }
                    catch { }

                    processMap[pid] = (name, executablePath);

                    string? priorityClass = null;
                    try
                    {
                        priorityClass = proc.PriorityClass.ToString();
                    }
                    catch { }

                    DateTimeOffset? startedAtUtc = null;
                    long startTimeTicks = 0;
                    try
                    {
                        var startUtc = proc.StartTime.ToUniversalTime();
                        startedAtUtc = new DateTimeOffset(startUtc, TimeSpan.Zero);
                        startTimeTicks = startUtc.Ticks;
                    }
                    catch { }

                    double cpuPercent = 0;
                    if (pid > 0)
                    {
                        try
                        {
                            var currentCpuTime = proc.TotalProcessorTime;
                            var key = (pid, startTimeTicks);
                            activeKeys.Add(key);

                            if (_previousCpuSamples.TryGetValue(key, out var previous))
                            {
                                var deltaWallMs = (nowUtc - previous.SampledAtUtc).TotalMilliseconds;
                                var deltaCpuMs = (currentCpuTime - previous.TotalProcessorTime).TotalMilliseconds;
                                if (deltaWallMs > 50 && deltaCpuMs >= 0)
                                {
                                    cpuPercent = Math.Clamp(
                                        deltaCpuMs / (deltaWallMs * processorCount) * 100.0,
                                        0.0,
                                        100.0);
                                }
                            }

                            _previousCpuSamples[key] = new CpuSample(currentCpuTime, nowUtc);
                        }
                        catch { }
                    }

                    totalCpuPercent += cpuPercent;
                    totalMemoryBytes += Math.Max(0, workingSetBytes);

                    wmiInfoByPid.TryGetValue(pid, out var wmiInfo);
                    var fileMeta = GetOrComputeCachedFileMetadata(executablePath);

                    collected.Add(new RunningProcessDto
                    {
                        Pid = pid,
                        Name = name,
                        WindowTitle = windowTitle,
                        ExecutablePath = executablePath,
                        ExecutableSha256 = fileMeta?.Sha256Hex,
                        CpuPercent = Math.Round(cpuPercent, 2),
                        WorkingSetBytes = workingSetBytes,
                        PrivateMemoryBytes = privateMemoryBytes,
                        ThreadCount = threadCount,
                        HandleCount = handleCount,
                        PriorityClass = priorityClass,
                        StartedAtUtc = startedAtUtc,
                        Responding = responding,
                        ParentPid = wmiInfo.ParentPid,
                        CommandLine = wmiInfo.CommandLine,
                        CompanyName = fileMeta?.CompanyName,
                        FileDescription = fileMeta?.FileDescription,
                        FileVersion = fileMeta?.FileVersion,
                        IsSigned = fileMeta?.IsSigned,
                        SignerName = fileMeta?.SignerName,
                        IoReadBytes = wmiInfo.IoReadBytes,
                        IoWriteBytes = wmiInfo.IoWriteBytes
                    });
                }
            }
        }
        finally
        {
            foreach (var existingKey in _previousCpuSamples.Keys)
            {
                if (!activeKeys.Contains(existingKey))
                {
                    _previousCpuSamples.TryRemove(existingKey, out _);
                }
            }
        }

        cancellationToken.ThrowIfCancellationRequested();

        var topProcesses = collected
            .OrderByDescending(p => p.CpuPercent)
            .ThenByDescending(p => p.WorkingSetBytes)
            .Take(MaxProcessesToSend)
            .ToList();

        var connections = WindowsNetworkConnectionsCollector.Collect(processMap);

        return Task.FromResult(new ProcessSnapshotBatchRequest
        {
            BatchId = Guid.NewGuid(),
            CollectedAtUtc = nowUtc,
            TotalProcessCount = collected.Count,
            TotalCpuPercent = Math.Round(Math.Clamp(totalCpuPercent, 0.0, 100.0), 2),
            TotalMemoryBytes = totalMemoryBytes,
            Processes = topProcesses,
            Connections = connections
        });
    }

    private Dictionary<int, WmiProcessInfo> QueryWmiProcessInfo()
    {
        var result = new Dictionary<int, WmiProcessInfo>(256);

        try
        {
            using var searcher = new ManagementObjectSearcher(
                "SELECT ProcessId, ParentProcessId, CommandLine, ReadTransferCount, WriteTransferCount FROM Win32_Process");
            using var objects = searcher.Get();

            foreach (ManagementBaseObject obj in objects)
            {
                using (obj)
                {
                    try
                    {
                        var pidObj = obj["ProcessId"];
                        if (pidObj is null)
                        {
                            continue;
                        }

                        var pid = Convert.ToInt32(pidObj);

                        int? parentPid = obj["ParentProcessId"] is { } ppidObj
                            ? Convert.ToInt32(ppidObj)
                            : null;

                        string? commandLine = obj["CommandLine"] as string;
                        if (!string.IsNullOrWhiteSpace(commandLine))
                        {
                            commandLine = commandLine.Trim();
                            if (commandLine.Length > MaxCommandLineLength)
                            {
                                commandLine = commandLine[..MaxCommandLineLength];
                            }
                        }
                        else
                        {
                            commandLine = null;
                        }

                        long? ioReadBytes = TryConvertToInt64(obj["ReadTransferCount"]);
                        long? ioWriteBytes = TryConvertToInt64(obj["WriteTransferCount"]);

                        result[pid] = new WmiProcessInfo(parentPid, commandLine, ioReadBytes, ioWriteBytes);
                    }
                    catch
                    {
                        // Ignora entrada individual malformada
                    }
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Consulta WMI Win32_Process indisponível; seguindo sem metadados WMI.");
        }

        return result;
    }

    private static long? TryConvertToInt64(object? value)
    {
        if (value is null)
        {
            return null;
        }

        try
        {
            var raw = Convert.ToUInt64(value);
            return raw > (ulong)long.MaxValue ? long.MaxValue : (long)raw;
        }
        catch
        {
            return null;
        }
    }

    private CachedFileMetadata? GetOrComputeCachedFileMetadata(string? executablePath)
    {
        if (string.IsNullOrWhiteSpace(executablePath))
        {
            return null;
        }

        try
        {
            var fileInfo = new FileInfo(executablePath);
            if (!fileInfo.Exists)
            {
                return null;
            }

            var lastWriteTimeUtc = fileInfo.LastWriteTimeUtc;
            var fileSizeBytes = fileInfo.Length;

            if (_fileMetadataCache.TryGetValue(executablePath, out var cached) &&
                cached.FileSizeBytes == fileSizeBytes &&
                cached.LastWriteTimeUtc == lastWriteTimeUtc)
            {
                return cached;
            }

            string? sha256Hex = null;
            if (fileSizeBytes <= MaxHashableFileSizeBytes)
            {
                try
                {
                    using var stream = new FileStream(
                        executablePath,
                        FileMode.Open,
                        FileAccess.Read,
                        FileShare.ReadWrite | FileShare.Delete);

                    var hashBytes = SHA256.HashData(stream);
                    sha256Hex = Convert.ToHexString(hashBytes).ToLowerInvariant();
                }
                catch { }
            }

            string? companyName = null;
            string? fileDescription = null;
            string? fileVersion = null;
            try
            {
                var versionInfo = FileVersionInfo.GetVersionInfo(executablePath);
                companyName = NormalizeOptionalString(versionInfo.CompanyName);
                fileDescription = NormalizeOptionalString(versionInfo.FileDescription);
                fileVersion = NormalizeOptionalString(versionInfo.FileVersion);
            }
            catch { }

            bool? isSigned = null;
            string? signerName = null;
            try
            {
                using var cert = X509Certificate.CreateFromSignedFile(executablePath);
                isSigned = true;
                signerName = ExtractCommonName(cert.Subject);
            }
            catch (CryptographicException)
            {
                isSigned = false;
                signerName = null;
            }
            catch
            {
                // Mantém null se não foi possível verificar a assinatura por outro motivo
            }

            var metadata = new CachedFileMetadata(
                lastWriteTimeUtc,
                fileSizeBytes,
                sha256Hex,
                companyName,
                fileDescription,
                fileVersion,
                isSigned,
                signerName);

            if (_fileMetadataCache.Count >= MaxFileMetadataCacheEntries && !_fileMetadataCache.ContainsKey(executablePath))
            {
                _fileMetadataCache.Clear();
            }

            _fileMetadataCache[executablePath] = metadata;
            return metadata;
        }
        catch
        {
            return null;
        }
    }

    private static string? NormalizeOptionalString(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        return value.Trim();
    }

    private static string? ExtractCommonName(string? subject)
    {
        if (string.IsNullOrWhiteSpace(subject))
        {
            return null;
        }

        const string prefix = "CN=";
        var idx = subject.IndexOf(prefix, StringComparison.OrdinalIgnoreCase);
        if (idx < 0)
        {
            return subject.Trim();
        }

        var start = idx + prefix.Length;
        if (start >= subject.Length)
        {
            return null;
        }

        if (subject[start] == '"')
        {
            var endQuote = subject.IndexOf('"', start + 1);
            if (endQuote > start + 1)
            {
                return subject[(start + 1)..endQuote].Trim();
            }
        }

        var endComma = subject.IndexOf(',', start);
        var cn = endComma >= 0 ? subject[start..endComma] : subject[start..];
        return NormalizeOptionalString(cn.Trim('"'));
    }
}
