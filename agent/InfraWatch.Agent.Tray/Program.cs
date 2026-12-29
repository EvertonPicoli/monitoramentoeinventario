using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Text;

[assembly: SupportedOSPlatform("windows")]

namespace InfraWatch.Agent.Tray;

internal static class Program
{
    private const string SingleInstanceMutexName = @"Local\InfraWatchAgentTray_SingleInstance";
    private const string SupportChatMutexName = @"Local\InfraWatchSupportChat_SingleInstance";

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindow(string? lpClassName, string lpWindowName);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [STAThread]
    private static int Main(string[] args)
    {
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, e) => LogTrayException("ThreadException", e.Exception);
        AppDomain.CurrentDomain.UnhandledException += (_, e) => LogTrayException("UnhandledException", e.ExceptionObject as Exception);
        TaskScheduler.UnobservedTaskException += (_, e) =>
        {
            LogTrayException("UnobservedTaskException", e.Exception);
            e.SetObserved();
        };

        if (args.Length > 0)
        {
            if (args.Any(a => string.Equals(a, "--open-chat", StringComparison.OrdinalIgnoreCase)))
            {
                string? reqName = null;
                string? reqContact = null;
                string? reqDesc = null;
                ApplicationConfiguration.Initialize();
                if (!args.Any(a => string.Equals(a, "--confirmed", StringComparison.OrdinalIgnoreCase)))
                {
                    using var requestForm = new SupportRequestForm();
                    if (requestForm.ShowDialog() != DialogResult.OK)
                    {
                        return 0;
                    }
                    reqName = requestForm.RequesterName;
                    reqContact = requestForm.ContactInfo;
                    reqDesc = requestForm.ProblemDescription;
                }

                return RunSupportChatWindow(reqName, reqContact, reqDesc);
            }

            var helperExitCode = TryHandleElevatedHelperArgs(args);
            if (helperExitCode.HasValue)
            {
                return helperExitCode.Value;
            }
        }

        using var mutex = new Mutex(initiallyOwned: true, SingleInstanceMutexName, out var createdNew);
        if (!createdNew)
        {
            // Já existe uma instância do ícone na bandeja para esta sessão de usuário
            return 0;
        }

        ApplicationConfiguration.Initialize();
        Application.Run(new TrayApplicationContext());
        return 0;
    }

    private static void LogTrayException(string source, Exception? ex)
    {
        try
        {
            var dir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "InfraWatch");
            Directory.CreateDirectory(dir);
            var logPath = Path.Combine(dir, "tray-error.log");
            var line = $"[{DateTimeOffset.Now:O}] [{source}] {ex}\r\n";
            File.AppendAllText(logPath, line, Encoding.UTF8);
        }
        catch
        {
            // Evita falha secundária ao registrar log
        }
    }

    private static SupportChatForm? _activeSupportChatForm;

    internal static void LaunchSupportChatWindow()
    {
        if (_activeSupportChatForm is { IsDisposed: false })
        {
            const int SW_RESTORE = 9;
            ShowWindow(_activeSupportChatForm.Handle, SW_RESTORE);
            _activeSupportChatForm.BringToFront();
            _activeSupportChatForm.Activate();
            return;
        }

        using var requestForm = new SupportRequestForm();
        if (requestForm.ShowDialog() != DialogResult.OK)
        {
            return;
        }

        try
        {
            var chatForm = new SupportChatForm(
                requestForm.RequesterName,
                requestForm.ContactInfo,
                requestForm.ProblemDescription);
            chatForm.FormClosed += (_, _) => _activeSupportChatForm = null;
            _activeSupportChatForm = chatForm;
            chatForm.TopMost = true;
            chatForm.Show();
            chatForm.BringToFront();
            chatForm.Activate();
            chatForm.TopMost = false;
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                $"Não foi possível abrir a janela de atendimento: {ex.Message}",
                "Abrir Chamado — Suporte TI",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
    }

    private static int RunSupportChatWindow(string? requesterName = null, string? contactInfo = null, string? problemDescription = null)
    {
        using var chatMutex = new Mutex(initiallyOwned: true, SupportChatMutexName, out var createdNew);
        if (!createdNew)
        {
            var existingHwnd = FindWindow(null, SupportChatForm.WindowTitle);
            if (existingHwnd != IntPtr.Zero)
            {
                const int SW_RESTORE = 9;
                ShowWindow(existingHwnd, SW_RESTORE);
                SetForegroundWindow(existingHwnd);
            }
            return 0;
        }

        Application.Run(new SupportChatForm(requesterName, contactInfo, problemDescription));
        return 0;
    }

    private static int? TryHandleElevatedHelperArgs(string[] args)
    {
        var restartService = false;
        var enrollAndRestart = false;
        var runDiagnose = false;
        string? serverUrl = null;
        string? token = null;
        string? resultFile = null;

        for (var i = 0; i < args.Length; i++)
        {
            switch (args[i].ToLowerInvariant())
            {
                case "--restart-service":
                    restartService = true;
                    break;
                case "--enroll-and-restart":
                    enrollAndRestart = true;
                    break;
                case "--run-diagnose":
                    runDiagnose = true;
                    break;
                case "--server" when i + 1 < args.Length:
                    serverUrl = args[++i];
                    break;
                case "--token" when i + 1 < args.Length:
                    token = args[++i];
                    break;
                case "--result-file" when i + 1 < args.Length:
                    resultFile = args[++i];
                    break;
            }
        }

        if (!restartService && !enrollAndRestart && !runDiagnose)
        {
            return null;
        }

        AgentActionResult result;
        if (runDiagnose)
        {
            result = AgentActionRunner.ExecuteLocalDiagnosticsDirectAsync().GetAwaiter().GetResult();
        }
        else if (enrollAndRestart)
        {
            if (string.IsNullOrWhiteSpace(serverUrl) || string.IsNullOrWhiteSpace(token))
            {
                result = new AgentActionResult(false, "Parâmetros --server e --token são obrigatórios.");
            }
            else
            {
                result = AgentActionRunner.ExecuteEnrollAndRestartDirectAsync(serverUrl, token).GetAwaiter().GetResult();
            }
        }
        else
        {
            result = AgentActionRunner.RestartOrStartServiceDirect();
        }

        if (!string.IsNullOrWhiteSpace(resultFile))
        {
            try
            {
                File.WriteAllText(resultFile, result.Message, Encoding.UTF8);
            }
            catch
            {
                // Ignora erro ao gravar arquivo de resultado
            }
        }

        return result.Success ? 0 : 1;
    }
}
