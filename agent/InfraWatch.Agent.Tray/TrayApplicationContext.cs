using System.Runtime.Versioning;

namespace InfraWatch.Agent.Tray;

[SupportedOSPlatform("windows")]
public sealed class TrayApplicationContext : ApplicationContext
{
    private readonly NotifyIcon _notifyIcon;
    private readonly ContextMenuStrip _contextMenu;
    private readonly ToolStripMenuItem _headerItem;
    private readonly ToolStripMenuItem _openSupportChatItem;
    private readonly ToolStripMenuItem _openPanelItem;
    private readonly ToolStripMenuItem _diagnoseItem;
    private readonly ToolStripMenuItem _restartServiceItem;
    private readonly ToolStripMenuItem _exitItem;
    private readonly System.Windows.Forms.Timer _refreshTimer;

    private MainStatusForm? _mainForm;
    private Icon? _currentIcon;
    private TrayVisualState? _lastVisualState;
    private TrayAgentSnapshot _latestSnapshot;

    public TrayApplicationContext()
    {
        _headerItem = new ToolStripMenuItem("InfraWatch Enterprise Agent")
        {
            Enabled = false,
            Font = new Font("Segoe UI", 9f, FontStyle.Bold)
        };

        _openSupportChatItem = new ToolStripMenuItem("Abrir Chamado (Suporte TI)")
        {
            Font = new Font("Segoe UI", 9f, FontStyle.Bold)
        };
        _openSupportChatItem.Click += (_, _) => Program.LaunchSupportChatWindow();

        _openPanelItem = new ToolStripMenuItem("Abrir Painel / Configurar Conexão...");
        _openPanelItem.Click += (_, _) => ShowMainForm();

        _diagnoseItem = new ToolStripMenuItem("Executar Diagnóstico Local");
        _diagnoseItem.Click += async (_, _) => await RunDiagnosticsFromTrayAsync();

        _restartServiceItem = new ToolStripMenuItem("Iniciar / Reiniciar Serviço");
        _restartServiceItem.Click += async (_, _) => await RestartServiceFromTrayAsync();

        _exitItem = new ToolStripMenuItem("Sair do Ícone");
        _exitItem.Click += (_, _) => ExitTrayApplication();

        _contextMenu = new ContextMenuStrip();
        _contextMenu.Items.Add(_headerItem);
        _contextMenu.Items.Add(new ToolStripSeparator());
        _contextMenu.Items.Add(_openSupportChatItem);
        _contextMenu.Items.Add(_openPanelItem);
        _contextMenu.Items.Add(_diagnoseItem);
        _contextMenu.Items.Add(_restartServiceItem);
        _contextMenu.Items.Add(new ToolStripSeparator());
        _contextMenu.Items.Add(_exitItem);

        _latestSnapshot = AgentStatusInspector.Inspect();
        _currentIcon = TrayIconGenerator.CreateStatusIcon(_latestSnapshot.VisualState);
        _lastVisualState = _latestSnapshot.VisualState;

        _notifyIcon = new NotifyIcon
        {
            Icon = _currentIcon,
            Text = TruncateTooltip(_latestSnapshot.TooltipText),
            ContextMenuStrip = _contextMenu,
            Visible = true
        };
        _notifyIcon.DoubleClick += (_, _) => ShowMainForm();
        _notifyIcon.BalloonTipClicked += (_, _) => ShowMainForm();

        UpdateMenuHeader(_latestSnapshot);

        if (_latestSnapshot.VisualState == TrayVisualState.AwaitingEnrollment)
        {
            _notifyIcon.ShowBalloonTip(
                8000,
                "InfraWatch Enterprise Agent",
                "Agente aguardando cadastro. Clique aqui para informar a URL do servidor e o Token de cadastramento.",
                ToolTipIcon.Info);
        }

        _refreshTimer = new System.Windows.Forms.Timer
        {
            Interval = 5000
        };
        _refreshTimer.Tick += (_, _) => RefreshStatus();
        _refreshTimer.Start();
    }

    private void RefreshStatus()
    {
        var snapshot = AgentStatusInspector.Inspect();
        _latestSnapshot = snapshot;

        if (_lastVisualState != snapshot.VisualState)
        {
            var newIcon = TrayIconGenerator.CreateStatusIcon(snapshot.VisualState);
            var oldIcon = _currentIcon;
            _currentIcon = newIcon;
            _notifyIcon.Icon = newIcon;
            oldIcon?.Dispose();
            _lastVisualState = snapshot.VisualState;
        }

        _notifyIcon.Text = TruncateTooltip(snapshot.TooltipText);
        UpdateMenuHeader(snapshot);

        if (_mainForm is { IsDisposed: false })
        {
            _mainForm.ApplySnapshot(snapshot);
        }
    }

    private void UpdateMenuHeader(TrayAgentSnapshot snapshot)
    {
        _headerItem.Text = $"InfraWatch Agent — {snapshot.ShortStatusText}";
    }

    private void ShowMainForm()
    {
        if (_mainForm is null || _mainForm.IsDisposed)
        {
            _mainForm = new MainStatusForm(RefreshStatus);
        }

        _mainForm.ApplySnapshot(_latestSnapshot);

        if (!_mainForm.Visible)
        {
            _mainForm.Show();
        }

        if (_mainForm.WindowState == FormWindowState.Minimized)
        {
            _mainForm.WindowState = FormWindowState.Normal;
        }

        _mainForm.Activate();
    }

    private async Task RunDiagnosticsFromTrayAsync()
    {
        _diagnoseItem.Enabled = false;
        try
        {
            var result = await AgentActionRunner.RunLocalDiagnosticsAsync();
            using var dialog = new DiagnosticsDialogForm(result.Message);
            dialog.ShowDialog();
        }
        finally
        {
            _diagnoseItem.Enabled = true;
        }
    }

    private async Task RestartServiceFromTrayAsync()
    {
        _restartServiceItem.Enabled = false;
        try
        {
            var result = await AgentActionRunner.RestartOrStartServiceAsync();
            RefreshStatus();

            _notifyIcon.ShowBalloonTip(
                5000,
                "InfraWatch Enterprise Agent",
                result.Message,
                result.Success ? ToolTipIcon.Info : ToolTipIcon.Warning);
        }
        finally
        {
            _restartServiceItem.Enabled = true;
        }
    }

    private void ExitTrayApplication()
    {
        _refreshTimer.Stop();

        if (_mainForm is { IsDisposed: false })
        {
            _mainForm.AllowRealClose();
            _mainForm.Close();
        }

        _notifyIcon.Visible = false;
        ExitThread();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _refreshTimer.Stop();
            _refreshTimer.Dispose();
            _notifyIcon.Visible = false;
            _notifyIcon.Dispose();
            _contextMenu.Dispose();
            _currentIcon?.Dispose();
            if (_mainForm is { IsDisposed: false })
            {
                _mainForm.AllowRealClose();
                _mainForm.Dispose();
            }
        }

        base.Dispose(disposing);
    }

    private static string TruncateTooltip(string text)
    {
        // Limite oficial do Windows NotifyIcon.Text é 63 caracteres
        return text.Length <= 63 ? text : text[..63];
    }
}
