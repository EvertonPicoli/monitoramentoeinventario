using System.Runtime.Versioning;

namespace InfraWatch.Agent.Tray;

[SupportedOSPlatform("windows")]
public sealed class DiagnosticsDialogForm : Form
{
    private readonly TextBox _outputTextBox;
    private readonly Button _copyButton;
    private readonly Button _closeButton;

    public DiagnosticsDialogForm(string diagnosticsText)
    {
        Text = "InfraWatch Enterprise Agent — Diagnóstico Local";
        ShowIcon = false;
        Size = new Size(760, 520);
        MinimumSize = new Size(560, 380);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(248, 250, 252);
        Font = new Font("Segoe UI", 9.5f);

        var headerPanel = new Panel
        {
            Dock = DockStyle.Top,
            Height = 52,
            BackColor = Color.FromArgb(15, 23, 42),
            Padding = new Padding(16, 0, 16, 0)
        };

        var titleLabel = new Label
        {
            Text = "Diagnóstico Local do Agente",
            ForeColor = Color.White,
            Font = new Font("Segoe UI", 11.5f, FontStyle.Bold),
            AutoSize = false,
            Dock = DockStyle.Fill,
            TextAlign = ContentAlignment.MiddleLeft
        };
        headerPanel.Controls.Add(titleLabel);

        var contentPanel = new Panel
        {
            Dock = DockStyle.Fill,
            Padding = new Padding(16, 12, 16, 12)
        };

        _outputTextBox = new TextBox
        {
            Multiline = true,
            ReadOnly = true,
            ScrollBars = ScrollBars.Both,
            WordWrap = false,
            Dock = DockStyle.Fill,
            Font = new Font("Consolas", 9.5f),
            BackColor = Color.White,
            ForeColor = Color.FromArgb(15, 23, 42),
            BorderStyle = BorderStyle.FixedSingle,
            Text = diagnosticsText
        };
        contentPanel.Controls.Add(_outputTextBox);

        var footerPanel = new Panel
        {
            Dock = DockStyle.Bottom,
            Height = 54,
            BackColor = Color.FromArgb(241, 245, 249),
            Padding = new Padding(16, 10, 16, 10)
        };

        _closeButton = new Button
        {
            Text = "Fechar",
            Width = 100,
            Height = 32,
            Dock = DockStyle.Right,
            FlatStyle = FlatStyle.Flat,
            BackColor = Color.White,
            ForeColor = Color.FromArgb(30, 41, 59),
            DialogResult = DialogResult.OK
        };
        _closeButton.FlatAppearance.BorderColor = Color.FromArgb(203, 213, 225);

        var spacer = new Panel
        {
            Width = 10,
            Dock = DockStyle.Right
        };

        _copyButton = new Button
        {
            Text = "Copiar Tudo",
            Width = 120,
            Height = 32,
            Dock = DockStyle.Right,
            FlatStyle = FlatStyle.Flat,
            BackColor = Color.FromArgb(37, 99, 235),
            ForeColor = Color.White
        };
        _copyButton.FlatAppearance.BorderSize = 0;
        _copyButton.Click += (_, _) =>
        {
            try
            {
                Clipboard.SetText(_outputTextBox.Text);
                _copyButton.Text = "Copiado!";
            }
            catch
            {
                // Ignora indisponibilidade temporária do clipboard
            }
        };

        footerPanel.Controls.Add(_copyButton);
        footerPanel.Controls.Add(spacer);
        footerPanel.Controls.Add(_closeButton);

        Controls.Add(contentPanel);
        Controls.Add(footerPanel);
        Controls.Add(headerPanel);

        AcceptButton = _closeButton;
        CancelButton = _closeButton;
    }
}
