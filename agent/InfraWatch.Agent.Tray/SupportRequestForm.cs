using System.Drawing;
using System.Runtime.Versioning;
using System.Windows.Forms;

namespace InfraWatch.Agent.Tray;

[SupportedOSPlatform("windows")]
public sealed class SupportRequestForm : Form
{
    private readonly TextBox _nameInput;
    private readonly TextBox _contactInput;
    private readonly TextBox _descriptionInput;
    private readonly Label _errorLabel;

    public string RequesterName => _nameInput.Text.Trim();
    public string ContactInfo => _contactInput.Text.Trim();
    public string ProblemDescription => _descriptionInput.Text.Trim();

    public string FormattedInitialMessage =>
        $"Solicitação de Atendimento\r\n" +
        $"Nome: {RequesterName}\r\n" +
        $"Contato: {ContactInfo}\r\n" +
        $"Descrição: {ProblemDescription}";

    public SupportRequestForm()
    {
        Text = "Abrir Chamado — Suporte TI";
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        MinimizeBox = false;
        ClientSize = new Size(460, 360);
        BackColor = Color.FromArgb(248, 250, 252);
        Font = new Font("Segoe UI", 9.5f, FontStyle.Regular);
        TopMost = true;

        var titleLabel = new Label
        {
            Text = "Solicitar Atendimento Técnico",
            Font = new Font("Segoe UI", 12.5f, FontStyle.Bold),
            ForeColor = Color.FromArgb(15, 23, 42),
            AutoSize = true,
            Location = new Point(20, 16)
        };

        var subtitleLabel = new Label
        {
            Text = "Preencha seus dados abaixo para iniciar o atendimento com a equipe de TI.",
            ForeColor = Color.FromArgb(100, 116, 139),
            AutoSize = true,
            Location = new Point(20, 44)
        };

        var nameLabel = new Label
        {
            Text = "Seu nome *",
            Font = new Font("Segoe UI", 9f, FontStyle.Bold),
            ForeColor = Color.FromArgb(51, 65, 85),
            AutoSize = true,
            Location = new Point(20, 76)
        };

        _nameInput = new TextBox
        {
            Location = new Point(20, 98),
            Size = new Size(420, 26),
            PlaceholderText = "Ex.: João Silva"
        };

        var contactLabel = new Label
        {
            Text = "Contato (telefone, WhatsApp ou e-mail) *",
            Font = new Font("Segoe UI", 9f, FontStyle.Bold),
            ForeColor = Color.FromArgb(51, 65, 85),
            AutoSize = true,
            Location = new Point(20, 132)
        };

        _contactInput = new TextBox
        {
            Location = new Point(20, 154),
            Size = new Size(420, 26),
            PlaceholderText = "Ex.: (11) 99999-9999 ou joao@empresa.com"
        };

        var descLabel = new Label
        {
            Text = "Descrição do problema *",
            Font = new Font("Segoe UI", 9f, FontStyle.Bold),
            ForeColor = Color.FromArgb(51, 65, 85),
            AutoSize = true,
            Location = new Point(20, 188)
        };

        _descriptionInput = new TextBox
        {
            Location = new Point(20, 210),
            Size = new Size(420, 76),
            Multiline = true,
            ScrollBars = ScrollBars.Vertical,
            PlaceholderText = "Descreva brevemente o que está acontecendo..."
        };

        _errorLabel = new Label
        {
            Text = string.Empty,
            ForeColor = Color.FromArgb(220, 38, 38),
            AutoSize = true,
            Location = new Point(20, 292)
        };

        var cancelButton = new Button
        {
            Text = "Cancelar",
            Location = new Point(196, 314),
            Size = new Size(92, 32),
            DialogResult = DialogResult.Cancel,
            BackColor = Color.White,
            ForeColor = Color.FromArgb(51, 65, 85),
            FlatStyle = FlatStyle.Flat
        };
        cancelButton.FlatAppearance.BorderColor = Color.FromArgb(203, 213, 225);

        var submitButton = new Button
        {
            Text = "Solicitar Atendimento",
            Location = new Point(296, 314),
            Size = new Size(144, 32),
            BackColor = Color.FromArgb(37, 99, 235),
            ForeColor = Color.White,
            Font = new Font("Segoe UI", 9f, FontStyle.Bold),
            FlatStyle = FlatStyle.Flat
        };
        submitButton.FlatAppearance.BorderSize = 0;
        submitButton.Click += (_, _) => HandleSubmit();

        Controls.AddRange(new Control[]
        {
            titleLabel,
            subtitleLabel,
            nameLabel,
            _nameInput,
            contactLabel,
            _contactInput,
            descLabel,
            _descriptionInput,
            _errorLabel,
            cancelButton,
            submitButton
        });

        AcceptButton = submitButton;
        CancelButton = cancelButton;
    }

    private void HandleSubmit()
    {
        if (string.IsNullOrWhiteSpace(RequesterName))
        {
            _errorLabel.Text = "Informe seu nome para continuar.";
            _nameInput.Focus();
            return;
        }

        if (string.IsNullOrWhiteSpace(ContactInfo))
        {
            _errorLabel.Text = "Informe um telefone, WhatsApp ou e-mail de contato.";
            _contactInput.Focus();
            return;
        }

        if (string.IsNullOrWhiteSpace(ProblemDescription))
        {
            _errorLabel.Text = "Descreva brevemente o problema.";
            _descriptionInput.Focus();
            return;
        }

        _errorLabel.Text = string.Empty;
        DialogResult = DialogResult.OK;
        Close();
    }
}
