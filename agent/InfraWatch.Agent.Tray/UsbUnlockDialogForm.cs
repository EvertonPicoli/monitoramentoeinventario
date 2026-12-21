using System.Net.Http.Json;
using System.Runtime.Versioning;
using System.Text.Json;
using InfraWatch.Agent.Core.Configuration;
using InfraWatch.Agent.Core.Security;
using InfraWatch.Agent.Storage.Credentials;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace InfraWatch.Agent.Tray;

[SupportedOSPlatform("windows")]
public sealed class UsbUnlockDialogForm : Form
{
    private const string AgentIdHeader = "X-Agent-Id";
    private const string AgentCredentialHeader = "X-Agent-Credential";

    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(15) };

    private readonly TextBox _passwordBox;
    private readonly Button _confirmButton;
    private readonly Button _cancelButton;
    private readonly Label _statusLabel;

    public bool Unlocked { get; private set; }
    public int DurationMinutes { get; private set; } = 30;

    public UsbUnlockDialogForm()
    {
        Text = "Liberar Pendrive (USB)";
        FormBorderStyle = FormBorderStyle.FixedDialog;
        StartPosition = FormStartPosition.CenterScreen;
        MaximizeBox = false;
        MinimizeBox = false;
        Width = 380;
        Height = 200;
        Font = new Font("Segoe UI", 9.5f);

        var promptLabel = new Label
        {
            Text = "Informe a senha da empresa para liberar o acesso a pendrives:",
            Location = new Point(16, 16),
            Size = new Size(332, 36),
            AutoSize = false
        };

        _passwordBox = new TextBox
        {
            Location = new Point(16, 56),
            Size = new Size(332, 26),
            UseSystemPasswordChar = true
        };

        _statusLabel = new Label
        {
            Location = new Point(16, 86),
            Size = new Size(332, 24),
            ForeColor = Color.Firebrick,
            Text = string.Empty
        };

        _confirmButton = new Button
        {
            Text = "Liberar",
            Location = new Point(182, 118),
            Size = new Size(80, 30)
        };
        _confirmButton.Click += async (_, _) => await VerifyAndUnlockAsync();

        _cancelButton = new Button
        {
            Text = "Cancelar",
            Location = new Point(268, 118),
            Size = new Size(80, 30),
            DialogResult = DialogResult.Cancel
        };

        AcceptButton = _confirmButton;
        CancelButton = _cancelButton;

        Controls.Add(promptLabel);
        Controls.Add(_passwordBox);
        Controls.Add(_statusLabel);
        Controls.Add(_confirmButton);
        Controls.Add(_cancelButton);
    }

    private async Task VerifyAndUnlockAsync()
    {
        var password = _passwordBox.Text;
        if (string.IsNullOrWhiteSpace(password))
        {
            _statusLabel.Text = "Digite a senha para continuar.";
            return;
        }

        _confirmButton.Enabled = false;
        _statusLabel.ForeColor = Color.DimGray;
        _statusLabel.Text = "Verificando senha no servidor...";

        try
        {
            var options = new AgentOptions();
            var store = new DpapiCredentialStore(Options.Create(options), NullLogger<DpapiCredentialStore>.Instance);
            var identity = await store.LoadAsync();
            if (identity is null || !identity.IsEnrolled || string.IsNullOrWhiteSpace(identity.ServerUrl))
            {
                _statusLabel.ForeColor = Color.Firebrick;
                _statusLabel.Text = "Agente não está cadastrado no servidor.";
                return;
            }

            var endpoint = $"{identity.ServerUrl.TrimEnd('/')}/api/v1/agents/usb/verify-password";
            using var request = new HttpRequestMessage(HttpMethod.Post, endpoint)
            {
                Content = JsonContent.Create(new { password })
            };
            request.Headers.Add(AgentIdHeader, identity.DeviceId.ToString("D"));
            request.Headers.Add(AgentCredentialHeader, identity.Credential);

            using var response = await Http.SendAsync(request);
            if (!response.IsSuccessStatusCode)
            {
                _statusLabel.ForeColor = Color.Firebrick;
                _statusLabel.Text = $"Falha na verificação ({(int)response.StatusCode}).";
                return;
            }

            using var doc = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync());
            var root = doc.RootElement;
            var valid = root.TryGetProperty("valid", out var validProp) && validProp.GetBoolean();
            if (!valid)
            {
                _statusLabel.ForeColor = Color.Firebrick;
                _statusLabel.Text = "Senha incorreta.";
                return;
            }

            if (root.TryGetProperty("durationMinutes", out var durProp) && durProp.TryGetInt32(out var dur) && dur > 0)
            {
                DurationMinutes = dur;
            }

            var (success, error) = UsbStoragePolicyManager.ApplyUsbStoragePolicy(blocked: false);
            if (!success)
            {
                MessageBox.Show(
                    this,
                    $"Senha válida, mas não foi possível alterar o registro do Windows.\n\nDetalhes: {error}\n\nExecute o aplicativo como Administrador (elevação UAC) e tente novamente.",
                    "Permissão Necessária",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning);
                return;
            }

            Unlocked = true;
            DialogResult = DialogResult.OK;
            Close();
        }
        catch (Exception ex)
        {
            _statusLabel.ForeColor = Color.Firebrick;
            _statusLabel.Text = $"Erro: {ex.Message}";
        }
        finally
        {
            _confirmButton.Enabled = true;
        }
    }
}
