using System.Globalization;
using System.Runtime.Versioning;

namespace InfraWatch.Agent.Tray;

[SupportedOSPlatform("windows")]
public sealed class MainStatusForm : Form
{
    private const string DefaultServerUrl = "http://127.0.0.1:5050";

    private readonly Action _requestImmediateRefresh;

    private readonly Label _statusBadgeLabel;
    private readonly Label _machineNameValue;
    private readonly Label _serviceStatusValue;
    private readonly Label _enrollmentStatusValue;
    private readonly Label _serverUrlValue;
    private readonly Label _deviceIdValue;
    private readonly Label _lastHeartbeatValue;

    private readonly TextBox _serverUrlTextBox;
    private readonly TextBox _tokenTextBox;
    private readonly Button _enrollButton;
    private readonly Button _openSupportButton;
    private readonly Button _diagnoseButton;
    private readonly Button _minimizeButton;
    private readonly Label _feedbackLabel;

    private bool _allowClose;
    private bool _isBusy;
    private bool _serverUrlEditedByUser;
    private Icon? _ownedIcon;
    private TrayVisualState? _lastIconState;

    public MainStatusForm(Action requestImmediateRefresh)
    {
        _requestImmediateRefresh = requestImmediateRefresh;

        Text = "InfraWatch Enterprise Agent";
        Size = new Size(560, 565);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        MinimizeBox = true;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(248, 250, 252);
        Font = new Font("Segoe UI", 9.5f);

        // Cabeçalho corporativo
        var headerPanel = new Panel
        {
            Dock = DockStyle.Top,
            Height = 68,
            BackColor = Color.FromArgb(15, 23, 42),
            Padding = new Padding(20, 12, 20, 12)
        };

        var titleLabel = new Label
        {
            Text = "InfraWatch Enterprise Agent",
            ForeColor = Color.White,
            Font = new Font("Segoe UI", 13f, FontStyle.Bold),
            AutoSize = true,
            Location = new Point(20, 12)
        };

        var subtitleLabel = new Label
        {
            Text = $"Monitoramento de Hardware, Inventário e Acesso Remoto · v{new InfraWatch.Agent.Core.Configuration.AgentOptions().AgentVersion}",
            ForeColor = Color.FromArgb(148, 163, 184),
            Font = new Font("Segoe UI", 8.5f),
            AutoSize = true,
            Location = new Point(20, 38)
        };

        _statusBadgeLabel = new Label
        {
            Text = "Verificando...",
            ForeColor = Color.White,
            BackColor = Color.FromArgb(71, 85, 105),
            Font = new Font("Segoe UI", 8.5f, FontStyle.Bold),
            AutoSize = false,
            Size = new Size(165, 26),
            Location = new Point(360, 20),
            TextAlign = ContentAlignment.MiddleCenter
        };

        headerPanel.Controls.Add(titleLabel);
        headerPanel.Controls.Add(subtitleLabel);
        headerPanel.Controls.Add(_statusBadgeLabel);

        // Card de Status Atual
        var statusGroup = new GroupBox
        {
            Text = "Status Atual do Agente",
            Font = new Font("Segoe UI", 9.5f, FontStyle.Bold),
            ForeColor = Color.FromArgb(30, 41, 59),
            BackColor = Color.White,
            Location = new Point(18, 84),
            Size = new Size(508, 192)
        };

        var table = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            ColumnCount = 2,
            RowCount = 6,
            Padding = new Padding(12, 8, 12, 8)
        };
        table.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 155));
        table.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));

        _machineNameValue = CreateValueLabel(Environment.MachineName);
        _serviceStatusValue = CreateValueLabel("Verificando...");
        _enrollmentStatusValue = CreateValueLabel("Verificando...");
        _serverUrlValue = CreateValueLabel("Não configurado");
        _deviceIdValue = CreateValueLabel("—");
        _lastHeartbeatValue = CreateValueLabel("—");

        AddStatusRow(table, 0, "Computador:", _machineNameValue);
        AddStatusRow(table, 1, "Serviço Windows:", _serviceStatusValue);
        AddStatusRow(table, 2, "Status do Cadastro:", _enrollmentStatusValue);
        AddStatusRow(table, 3, "Servidor Atual:", _serverUrlValue);
        AddStatusRow(table, 4, "DeviceId:", _deviceIdValue);
        AddStatusRow(table, 5, "Último Heartbeat:", _lastHeartbeatValue);

        statusGroup.Controls.Add(table);

        // Card Conectar ao Servidor InfraWatch
        var connectGroup = new GroupBox
        {
            Text = "Conectar ao Servidor InfraWatch",
            Font = new Font("Segoe UI", 9.5f, FontStyle.Bold),
            ForeColor = Color.FromArgb(30, 41, 59),
            BackColor = Color.White,
            Location = new Point(18, 288),
            Size = new Size(508, 178)
        };

        var urlLabel = new Label
        {
            Text = "URL do Servidor:",
            Font = new Font("Segoe UI", 9f, FontStyle.Regular),
            ForeColor = Color.FromArgb(51, 65, 85),
            Location = new Point(16, 28),
            AutoSize = true
        };

        _serverUrlTextBox = new TextBox
        {
            Text = DefaultServerUrl,
            Font = new Font("Segoe UI", 9.5f, FontStyle.Regular),
            Location = new Point(16, 48),
            Size = new Size(474, 26),
            PlaceholderText = "Ex.: http://127.0.0.1:5050 ou https://infrawatch.empresa.com"
        };
        _serverUrlTextBox.TextChanged += (_, _) =>
        {
            if (_serverUrlTextBox.Focused)
            {
                _serverUrlEditedByUser = true;
            }
        };

        var tokenLabel = new Label
        {
            Text = "Token de Cadastramento:",
            Font = new Font("Segoe UI", 9f, FontStyle.Regular),
            ForeColor = Color.FromArgb(51, 65, 85),
            Location = new Point(16, 82),
            AutoSize = true
        };

        _tokenTextBox = new TextBox
        {
            Font = new Font("Consolas", 9.5f, FontStyle.Regular),
            Location = new Point(16, 102),
            Size = new Size(474, 26),
            PlaceholderText = "iw_enr_..."
        };

        _enrollButton = new Button
        {
            Text = "Cadastrar e Conectar",
            Font = new Font("Segoe UI", 9.5f, FontStyle.Bold),
            BackColor = Color.FromArgb(22, 163, 74),
            ForeColor = Color.White,
            FlatStyle = FlatStyle.Flat,
            Location = new Point(16, 136),
            Size = new Size(205, 32),
            Cursor = Cursors.Hand
        };
        _enrollButton.FlatAppearance.BorderSize = 0;
        _enrollButton.Click += async (_, _) => await HandleEnrollAsync();

        _feedbackLabel = new Label
        {
            Text = string.Empty,
            Font = new Font("Segoe UI", 8.5f, FontStyle.Regular),
            ForeColor = Color.FromArgb(71, 85, 105),
            Location = new Point(230, 138),
            Size = new Size(262, 32),
            TextAlign = ContentAlignment.MiddleLeft
        };

        connectGroup.Controls.Add(urlLabel);
        connectGroup.Controls.Add(_serverUrlTextBox);
        connectGroup.Controls.Add(tokenLabel);
        connectGroup.Controls.Add(_tokenTextBox);
        connectGroup.Controls.Add(_enrollButton);
        connectGroup.Controls.Add(_feedbackLabel);

        // Rodapé com botões de ação
        _openSupportButton = new Button
        {
            Text = "Abrir Chamado",
            Font = new Font("Segoe UI", 9f, FontStyle.Bold),
            BackColor = Color.FromArgb(37, 99, 235),
            ForeColor = Color.White,
            FlatStyle = FlatStyle.Flat,
            Location = new Point(18, 478),
            Size = new Size(140, 34),
            Cursor = Cursors.Hand
        };
        _openSupportButton.FlatAppearance.BorderSize = 0;
        _openSupportButton.Click += (_, _) => Program.LaunchSupportChatWindow();

        _diagnoseButton = new Button
        {
            Text = "Diagnóstico Local",
            Font = new Font("Segoe UI", 9f, FontStyle.Regular),
            BackColor = Color.White,
            ForeColor = Color.FromArgb(30, 41, 59),
            FlatStyle = FlatStyle.Flat,
            Location = new Point(168, 478),
            Size = new Size(145, 34),
            Cursor = Cursors.Hand
        };
        _diagnoseButton.FlatAppearance.BorderColor = Color.FromArgb(203, 213, 225);
        _diagnoseButton.Click += async (_, _) => await HandleDiagnoseAsync();

        _minimizeButton = new Button
        {
            Text = "Minimizar para Bandeja",
            Font = new Font("Segoe UI", 9f, FontStyle.Regular),
            BackColor = Color.FromArgb(30, 41, 59),
            ForeColor = Color.White,
            FlatStyle = FlatStyle.Flat,
            Location = new Point(323, 478),
            Size = new Size(203, 34),
            Cursor = Cursors.Hand
        };
        _minimizeButton.FlatAppearance.BorderSize = 0;
        _minimizeButton.Click += (_, _) => Hide();

        Controls.Add(headerPanel);
        Controls.Add(statusGroup);
        Controls.Add(connectGroup);
        Controls.Add(_openSupportButton);
        Controls.Add(_diagnoseButton);
        Controls.Add(_minimizeButton);

        FormClosing += OnFormClosing;
    }

    public void AllowRealClose()
    {
        _allowClose = true;
    }

    public void ApplySnapshot(TrayAgentSnapshot snapshot)
    {
        if (InvokeRequired)
        {
            BeginInvoke(() => ApplySnapshot(snapshot));
            return;
        }

        _machineNameValue.Text = snapshot.MachineName;
        _serviceStatusValue.Text = $"{AgentStatusInspector.ServiceName} ({snapshot.ServiceStatusText})";

        _enrollmentStatusValue.Text = snapshot.IsEnrolled
            ? (snapshot.RemoteConnected ? "Cadastrado • Acesso Remoto Ativo" : "Cadastrado")
            : "Aguardando cadastro";
        _enrollmentStatusValue.ForeColor = snapshot.IsEnrolled
            ? Color.FromArgb(21, 128, 61)
            : Color.FromArgb(180, 83, 9);

        _serverUrlValue.Text = string.IsNullOrWhiteSpace(snapshot.ServerUrl)
            ? "Não configurado"
            : snapshot.ServerUrl;

        _deviceIdValue.Text = snapshot.DeviceId.HasValue
            ? snapshot.DeviceId.Value.ToString("D")
            : "—";

        _lastHeartbeatValue.Text = snapshot.LastHeartbeatUtc.HasValue
            ? snapshot.LastHeartbeatUtc.Value.ToLocalTime().ToString("dd/MM/yyyy HH:mm:ss", CultureInfo.InvariantCulture)
            : "Ainda não registrado";

        _statusBadgeLabel.Text = snapshot.ShortStatusText;
        _statusBadgeLabel.BackColor = snapshot.VisualState switch
        {
            TrayVisualState.Connected => Color.FromArgb(22, 163, 74),
            TrayVisualState.AwaitingEnrollment => Color.FromArgb(217, 119, 6),
            _ => Color.FromArgb(220, 38, 38)
        };

        if (!_serverUrlEditedByUser && !string.IsNullOrWhiteSpace(snapshot.ServerUrl))
        {
            _serverUrlTextBox.Text = snapshot.ServerUrl;
        }

        if (_lastIconState != snapshot.VisualState)
        {
            try
            {
                var nextIcon = TrayIconGenerator.CreateStatusIcon(snapshot.VisualState);
                var previousOwned = _ownedIcon;
                _ownedIcon = nextIcon;
                _lastIconState = snapshot.VisualState;
                Icon = nextIcon;
                previousOwned?.Dispose();
            }
            catch
            {
                // Mantém ícone anterior em caso de falha transitória
            }
        }
    }

    private async Task HandleEnrollAsync()
    {
        if (_isBusy)
        {
            return;
        }

        var serverUrl = _serverUrlTextBox.Text.Trim();
        var token = _tokenTextBox.Text.Trim();

        SetBusy(true, "Cadastrando agente e reiniciando serviço...");
        try
        {
            var result = await AgentActionRunner.EnrollAndRestartServiceAsync(serverUrl, token);
            _requestImmediateRefresh();

            if (result.Success)
            {
                _tokenTextBox.Clear();
                _serverUrlEditedByUser = false;
                _feedbackLabel.ForeColor = Color.FromArgb(21, 128, 61);
                _feedbackLabel.Text = "Conectado com sucesso!";
                MessageBox.Show(
                    this,
                    result.Message,
                    "InfraWatch Enterprise Agent",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information);
            }
            else
            {
                _feedbackLabel.ForeColor = Color.FromArgb(185, 28, 28);
                _feedbackLabel.Text = "Falha ao cadastrar. Veja detalhes.";
                MessageBox.Show(
                    this,
                    result.Message,
                    "InfraWatch Enterprise Agent — Erro no Cadastro",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning);
            }
        }
        finally
        {
            SetBusy(false, null);
        }
    }

    private async Task HandleDiagnoseAsync()
    {
        if (_isBusy)
        {
            return;
        }

        SetBusy(true, "Executando diagnóstico local...");
        try
        {
            var result = await AgentActionRunner.RunLocalDiagnosticsAsync();
            using var dialog = new DiagnosticsDialogForm(result.Message);
            dialog.ShowDialog(this);
        }
        finally
        {
            SetBusy(false, null);
        }
    }

    private void SetBusy(bool busy, string? statusMessage)
    {
        _isBusy = busy;
        _enrollButton.Enabled = !busy;
        _diagnoseButton.Enabled = !busy;
        _serverUrlTextBox.Enabled = !busy;
        _tokenTextBox.Enabled = !busy;
        UseWaitCursor = busy;

        if (statusMessage is not null)
        {
            _feedbackLabel.ForeColor = Color.FromArgb(37, 99, 235);
            _feedbackLabel.Text = statusMessage;
        }
    }

    private void OnFormClosing(object? sender, FormClosingEventArgs e)
    {
        if (!_allowClose && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            Hide();
        }
    }

    private static Label CreateValueLabel(string text) => new()
    {
        Text = text,
        Font = new Font("Segoe UI", 9.2f, FontStyle.Regular),
        ForeColor = Color.FromArgb(15, 23, 42),
        AutoSize = false,
        Dock = DockStyle.Fill,
        TextAlign = ContentAlignment.MiddleLeft,
        AutoEllipsis = true
    };

    private static void AddStatusRow(TableLayoutPanel table, int rowIndex, string labelText, Label valueLabel)
    {
        table.RowStyles.Add(new RowStyle(SizeType.Percent, 100f / 6f));

        var keyLabel = new Label
        {
            Text = labelText,
            Font = new Font("Segoe UI", 9.2f, FontStyle.Bold),
            ForeColor = Color.FromArgb(71, 85, 105),
            AutoSize = false,
            Dock = DockStyle.Fill,
            TextAlign = ContentAlignment.MiddleLeft
        };

        table.Controls.Add(keyLabel, 0, rowIndex);
        table.Controls.Add(valueLabel, 1, rowIndex);
    }
}
