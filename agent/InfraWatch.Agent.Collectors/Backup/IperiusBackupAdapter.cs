using System.Runtime.Versioning;
using System.ServiceProcess;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Contracts.Agent;
using Microsoft.Extensions.Logging;

namespace InfraWatch.Agent.Collectors.Backup;

/// <summary>
/// Adaptador somente leitura para detecção local de Iperius Backup (serviços e diretórios padrão de logs).
/// Não utiliza APIs proprietárias inexistentes nem modifica arquivos.
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class IperiusBackupAdapter : IBackupAdapter
{
    private static readonly string[] CandidateInstallPaths =
    [
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Iperius Backup"),
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Iperius Backup")
    ];

    private static readonly string[] CandidateLogDirectories =
    [
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "IperiusBackup", "Logs"),
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Iperius Backup", "Logs")
    ];

    private readonly ILogger<IperiusBackupAdapter> _logger;

    public string ProviderName => "IperiusBackup";

    public IperiusBackupAdapter(ILogger<IperiusBackupAdapter> logger)
    {
        _logger = logger;
    }

    public Task<IReadOnlyList<BackupJobStatusDto>> CollectAsync(CancellationToken cancellationToken = default)
    {
        var jobs = new List<BackupJobStatusDto>();

        var serviceStatus = DetectIperiusService();
        var installDetected = CandidateInstallPaths.Any(Directory.Exists);

        if (serviceStatus is null && !installDetected)
        {
            return Task.FromResult<IReadOnlyList<BackupJobStatusDto>>(jobs);
        }

        // Reporta status do serviço se detectado
        if (serviceStatus is not null)
        {
            jobs.Add(new BackupJobStatusDto
            {
                Provider = ProviderName,
                JobName = $"Service:{serviceStatus.Value.ServiceName}",
                Status = serviceStatus.Value.Status == "Running" ? "Healthy" : "Warning",
                LastRunUtc = DateTimeOffset.UtcNow,
                Message = $"Serviço '{serviceStatus.Value.ServiceName}' detectado no estado '{serviceStatus.Value.Status}'."
            });
        }

        // Inspeciona logs locais (somente leitura) caso existam
        foreach (var logDir in CandidateLogDirectories)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (!Directory.Exists(logDir))
            {
                continue;
            }

            try
            {
                var recentLogs = new DirectoryInfo(logDir)
                    .EnumerateFiles("*.txt", SearchOption.AllDirectories)
                    .OrderByDescending(f => f.LastWriteTimeUtc)
                    .Take(10)
                    .ToList();

                foreach (var logFile in recentLogs)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    var parsed = ParseLogSummary(logFile);
                    if (parsed is not null)
                    {
                        jobs.Add(parsed);
                    }
                }
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "Falha ao ler diretório de logs do Iperius Backup em {LogDir}", logDir);
            }
        }

        return Task.FromResult<IReadOnlyList<BackupJobStatusDto>>(jobs);
    }

    private (string ServiceName, string Status)? DetectIperiusService()
    {
        ServiceController[]? services = null;
        try
        {
            services = ServiceController.GetServices();
            var match = services.FirstOrDefault(s =>
                s.ServiceName.Contains("Iperius", StringComparison.OrdinalIgnoreCase) ||
                s.DisplayName.Contains("Iperius", StringComparison.OrdinalIgnoreCase));

            if (match is not null)
            {
                return (match.ServiceName, match.Status.ToString());
            }
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Erro ao verificar serviço Iperius Backup.");
        }
        finally
        {
            if (services is not null)
            {
                foreach (var s in services) s.Dispose();
            }
        }

        return null;
    }

    private static BackupJobStatusDto? ParseLogSummary(FileInfo logFile)
    {
        try
        {
            using var stream = new FileStream(logFile.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            using var reader = new StreamReader(stream);

            var tailLines = new Queue<string>(40);
            while (reader.ReadLine() is { } line)
            {
                if (tailLines.Count == 40)
                {
                    tailLines.Dequeue();
                }
                tailLines.Enqueue(line);
            }

            var joined = string.Join("\n", tailLines);
            var status = "Unknown";
            if (joined.Contains("Backup completed successfully", StringComparison.OrdinalIgnoreCase) ||
                joined.Contains("Completed successfully", StringComparison.OrdinalIgnoreCase) ||
                joined.Contains("Concluído com sucesso", StringComparison.OrdinalIgnoreCase))
            {
                status = "Success";
            }
            else if (joined.Contains("error", StringComparison.OrdinalIgnoreCase) ||
                     joined.Contains("failed", StringComparison.OrdinalIgnoreCase) ||
                     joined.Contains("erro", StringComparison.OrdinalIgnoreCase))
            {
                status = "Failed";
            }
            else if (joined.Contains("warning", StringComparison.OrdinalIgnoreCase) ||
                     joined.Contains("aviso", StringComparison.OrdinalIgnoreCase))
            {
                status = "Warning";
            }

            var lastWriteUtc = new DateTimeOffset(logFile.LastWriteTimeUtc, TimeSpan.Zero);
            return new BackupJobStatusDto
            {
                Provider = "IperiusBackup",
                JobName = Path.GetFileNameWithoutExtension(logFile.Name),
                Status = status,
                LastRunUtc = lastWriteUtc,
                LastSuccessUtc = status == "Success" ? lastWriteUtc : null,
                Message = $"Log local analisado: {logFile.Name}"
            };
        }
        catch
        {
            return null;
        }
    }
}
