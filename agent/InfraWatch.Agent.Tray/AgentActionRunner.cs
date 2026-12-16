using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.Versioning;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;

namespace InfraWatch.Agent.Tray;

public sealed record AgentActionResult(bool Success, string Message);

[SupportedOSPlatform("windows")]
public static class AgentActionRunner
{
    private const int ErrorCancelledByUser = 1223;

    public static bool IsCurrentProcessAdministrator()
    {
        try
        {
            using var identity = WindowsIdentity.GetCurrent();
            var principal = new WindowsPrincipal(identity);
            return principal.IsInRole(WindowsBuiltInRole.Administrator);
        }
        catch
        {
            return false;
        }
    }

    public static string? FindAgentExecutablePath()
    {
        var sameDir = Path.Combine(AppContext.BaseDirectory, "InfraWatch.Agent.exe");
        if (File.Exists(sameDir))
        {
            return sameDir;
        }

        var programFilesPath = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            "InfraWatch",
            "Agent",
            "InfraWatch.Agent.exe");
        if (File.Exists(programFilesPath))
        {
            return programFilesPath;
        }

        return null;
    }

    public static async Task<AgentActionResult> RunLocalDiagnosticsAsync(CancellationToken ct = default)
    {
        if (IsCurrentProcessAdministrator())
        {
            return await ExecuteLocalDiagnosticsDirectAsync(ct);
        }

        return await RunElevatedSelfCommandAsync(new[] { "--run-diagnose" }, ct);
    }

    public static async Task<AgentActionResult> ExecuteLocalDiagnosticsDirectAsync(CancellationToken ct = default)
    {
        var agentExe = FindAgentExecutablePath();
        if (agentExe is null)
        {
            return new AgentActionResult(
                false,
                "Executável 'InfraWatch.Agent.exe' não foi encontrado na pasta de instalação.");
        }

        var psi = new ProcessStartInfo
        {
            FileName = agentExe,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
            WorkingDirectory = Path.GetDirectoryName(agentExe) ?? AppContext.BaseDirectory
        };
        psi.ArgumentList.Add("--diagnose");

        try
        {
            using var proc = Process.Start(psi);
            if (proc is null)
            {
                return new AgentActionResult(false, "Não foi possível iniciar o processo de diagnóstico.");
            }

            var stdoutTask = proc.StandardOutput.ReadToEndAsync(ct);
            var stderrTask = proc.StandardError.ReadToEndAsync(ct);

            await proc.WaitForExitAsync(ct);
            var stdout = await stdoutTask;
            var stderr = await stderrTask;

            var combined = new StringBuilder();
            if (!string.IsNullOrWhiteSpace(stdout))
            {
                combined.AppendLine(stdout.TrimEnd());
            }
            if (!string.IsNullOrWhiteSpace(stderr))
            {
                if (combined.Length > 0)
                {
                    combined.AppendLine();
                }
                combined.AppendLine("--- STDERR ---");
                combined.AppendLine(stderr.TrimEnd());
            }

            if (combined.Length == 0)
            {
                combined.AppendLine($"Processo encerrado com código {proc.ExitCode}.");
            }

            return new AgentActionResult(proc.ExitCode == 0, combined.ToString());
        }
        catch (Exception ex)
        {
            return new AgentActionResult(false, $"Erro ao executar diagnóstico local: {ex.Message}");
        }
    }

    public static async Task<AgentActionResult> EnrollAndRestartServiceAsync(
        string serverUrl,
        string enrollmentToken,
        CancellationToken ct = default)
    {
        var normalizedUrl = (serverUrl ?? string.Empty).Trim().TrimEnd('/');
        var normalizedToken = (enrollmentToken ?? string.Empty).Trim();

        if (!Uri.TryCreate(normalizedUrl, UriKind.Absolute, out var uri) ||
            (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
        {
            return new AgentActionResult(false, "Informe uma URL de servidor válida (ex.: http://127.0.0.1:5050 ou https://infrawatch.empresa.com).");
        }

        if (string.IsNullOrWhiteSpace(normalizedToken) || normalizedToken.Any(char.IsControl))
        {
            return new AgentActionResult(false, "Informe um Token de Cadastramento válido.");
        }

        if (IsCurrentProcessAdministrator())
        {
            return await ExecuteEnrollAndRestartDirectAsync(normalizedUrl, normalizedToken, ct);
        }

        return await RunElevatedSelfCommandAsync(
            new[] { "--enroll-and-restart", "--server", normalizedUrl, "--token", normalizedToken },
            ct);
    }

    public static async Task<AgentActionResult> RestartOrStartServiceAsync(CancellationToken ct = default)
    {
        if (IsCurrentProcessAdministrator())
        {
            return await Task.Run(() => RestartOrStartServiceDirect(), ct);
        }

        return await RunElevatedSelfCommandAsync(new[] { "--restart-service" }, ct);
    }

    public static async Task<AgentActionResult> ExecuteEnrollAndRestartDirectAsync(
        string serverUrl,
        string enrollmentToken,
        CancellationToken ct = default)
    {
        var agentExe = FindAgentExecutablePath();
        if (agentExe is null)
        {
            return new AgentActionResult(
                false,
                "Executável 'InfraWatch.Agent.exe' não foi encontrado na pasta de instalação.");
        }

        var psi = new ProcessStartInfo
        {
            FileName = agentExe,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
            WorkingDirectory = Path.GetDirectoryName(agentExe) ?? AppContext.BaseDirectory
        };
        psi.ArgumentList.Add("--enroll");
        psi.ArgumentList.Add("--server");
        psi.ArgumentList.Add(serverUrl);
        psi.ArgumentList.Add("--token");
        psi.ArgumentList.Add(enrollmentToken);

        string stdout;
        string stderr;
        int exitCode;
        try
        {
            using var proc = Process.Start(psi);
            if (proc is null)
            {
                return new AgentActionResult(false, "Não foi possível iniciar o processo de cadastramento.");
            }

            var stdoutTask = proc.StandardOutput.ReadToEndAsync(ct);
            var stderrTask = proc.StandardError.ReadToEndAsync(ct);

            await proc.WaitForExitAsync(ct);
            stdout = (await stdoutTask).Trim();
            stderr = (await stderrTask).Trim();
            exitCode = proc.ExitCode;
        }
        catch (Exception ex)
        {
            return new AgentActionResult(false, $"Falha ao executar cadastramento: {ex.Message}");
        }

        if (exitCode != 0)
        {
            var errDetail = !string.IsNullOrWhiteSpace(stderr)
                ? stderr
                : (!string.IsNullOrWhiteSpace(stdout) ? stdout : $"Código de saída {exitCode}.");
            return new AgentActionResult(false, $"Falha no cadastramento do agente:\n{errDetail}");
        }

        var restartResult = await Task.Run(RestartOrStartServiceDirect, ct);
        if (!restartResult.Success)
        {
            return new AgentActionResult(
                false,
                $"Agente cadastrado com sucesso, mas houve falha ao reiniciar o serviço Windows:\n{restartResult.Message}");
        }

        var successMsg = !string.IsNullOrWhiteSpace(stdout)
            ? $"{stdout}\nServiço '{AgentStatusInspector.ServiceName}' reiniciado com sucesso."
            : $"Agente cadastrado e serviço '{AgentStatusInspector.ServiceName}' reiniciado com sucesso.";

        return new AgentActionResult(true, successMsg);
    }

    public static AgentActionResult RestartOrStartServiceDirect()
    {
        try
        {
            using var sc = new ServiceController(AgentStatusInspector.ServiceName);
            sc.Refresh();

            if (sc.Status == ServiceControllerStatus.Running ||
                sc.Status == ServiceControllerStatus.StartPending)
            {
                sc.Stop();
                sc.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromSeconds(30));
            }
            else if (sc.Status == ServiceControllerStatus.StopPending)
            {
                sc.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromSeconds(30));
            }

            sc.Start();
            sc.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromSeconds(30));

            return new AgentActionResult(true, $"Serviço '{AgentStatusInspector.ServiceName}' em execução.");
        }
        catch (InvalidOperationException)
        {
            return new AgentActionResult(
                false,
                $"Serviço '{AgentStatusInspector.ServiceName}' não está instalado neste computador.");
        }
        catch (Exception ex)
        {
            return new AgentActionResult(
                false,
                $"Não foi possível reiniciar o serviço '{AgentStatusInspector.ServiceName}': {ex.Message}");
        }
    }

    private static async Task<AgentActionResult> RunElevatedSelfCommandAsync(
        IEnumerable<string> args,
        CancellationToken ct)
    {
        var selfPath = Environment.ProcessPath;
        if (string.IsNullOrWhiteSpace(selfPath) || !File.Exists(selfPath))
        {
            return new AgentActionResult(false, "Não foi possível localizar o executável do painel da bandeja para elevação.");
        }

        var resultFile = Path.Combine(Path.GetTempPath(), $"infrawatch_tray_result_{Guid.NewGuid():N}.txt");
        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = selfPath,
                UseShellExecute = true,
                Verb = "runas",
                WindowStyle = ProcessWindowStyle.Hidden,
                WorkingDirectory = AppContext.BaseDirectory
            };

            foreach (var arg in args)
            {
                psi.ArgumentList.Add(arg);
            }
            psi.ArgumentList.Add("--result-file");
            psi.ArgumentList.Add(resultFile);

            using var proc = Process.Start(psi);
            if (proc is null)
            {
                return new AgentActionResult(false, "Não foi possível iniciar o processo elevado.");
            }

            await proc.WaitForExitAsync(ct);

            var message = File.Exists(resultFile)
                ? (await File.ReadAllTextAsync(resultFile, Encoding.UTF8, ct)).Trim()
                : string.Empty;

            if (string.IsNullOrWhiteSpace(message))
            {
                message = proc.ExitCode == 0
                    ? "Operação concluída com sucesso."
                    : $"A operação elevada falhou com código {proc.ExitCode}.";
            }

            return new AgentActionResult(proc.ExitCode == 0, message);
        }
        catch (Win32Exception ex) when (ex.NativeErrorCode == ErrorCancelledByUser)
        {
            return new AgentActionResult(false, "Operação cancelada pelo usuário na solicitação de permissão (UAC).");
        }
        catch (Exception ex)
        {
            return new AgentActionResult(false, $"Erro ao executar ação elevada: {ex.Message}");
        }
        finally
        {
            try
            {
                if (File.Exists(resultFile))
                {
                    File.Delete(resultFile);
                }
            }
            catch
            {
                // Ignora erro de limpeza de arquivo temporário
            }
        }
    }
}
