using System.Globalization;
using System.Media;
using System.Runtime.Versioning;
using InfraWatch.Contracts.Tickets;

namespace InfraWatch.Agent.Tray;

[SupportedOSPlatform("windows")]
public sealed class SupportChatForm : Form
{
    public const string WindowTitle = "Suporte Técnico — InfraWatch";

    private readonly SupportTicketPipeClient _pipeClient = new();
    private readonly System.Windows.Forms.Timer _pollTimer;

    private readonly Label _ticketNumberLabel;
    private readonly Label _technicianLabel;
    private readonly Label _statusBadgeLabel;
    private readonly RichTextBox _messagesBox;
    private readonly TextBox _inputTextBox;
    private readonly Button _sendButton;
    private readonly Button _newTicketButton;
    private readonly Label _footerStatusLabel;

    private Guid? _currentTicketId;
    private SupportTicketDetailDto? _currentDetail;
    private readonly HashSet<Guid> _seenMessageIds = [];
    private bool _initialLoadCompleted;
    private bool _isBusy;
    private bool _isPolling;
    private string _lastRenderSignature = string.Empty;
    private readonly string? _requesterName;
    private readonly string? _contactInfo;
    private readonly string? _problemDescription;
    private bool _initialMessageSent;

    public SupportChatForm(
        string? requesterName = null,
        string? contactInfo = null,
        string? problemDescription = null)
    {
        _requesterName = string.IsNullOrWhiteSpace(requesterName) ? null : requesterName.Trim();
        _contactInfo = string.IsNullOrWhiteSpace(contactInfo) ? null : contactInfo.Trim();
        _problemDescription = string.IsNullOrWhiteSpace(problemDescription) ? null : problemDescription.Trim();
        Text = WindowTitle;
        ShowIcon = false;
        Size = new Size(560, 640);
        MinimumSize = new Size(480, 520);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(248, 250, 252);
        Font = new Font("Segoe UI", 9.5f);

        // Cabeçalho corporativo azul-marinho (responsivo via TableLayoutPanel)
        var headerPanel = new Panel
        {
            Dock = DockStyle.Top,
            Height = 88,
            BackColor = Color.FromArgb(15, 23, 42),
            Padding = new Padding(18, 12, 18, 12)
        };

        var headerGrid = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            ColumnCount = 2,
            RowCount = 1,
            BackColor = Color.Transparent
        };
        headerGrid.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100f));
        headerGrid.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));

        var headerTextStack = new FlowLayoutPanel
        {
            Dock = DockStyle.Fill,
            FlowDirection = FlowDirection.TopDown,
            WrapContents = false,
            BackColor = Color.Transparent,
            Margin = new Padding(0)
        };

        var titleLabel = new Label
        {
            Text = WindowTitle,
            ForeColor = Color.White,
            Font = new Font("Segoe UI", 12.5f, FontStyle.Bold),
            AutoSize = true,
            Margin = new Padding(0, 0, 0, 2)
        };

        _ticketNumberLabel = new Label
        {
            Text = "Atendimento Online",
            ForeColor = Color.FromArgb(148, 163, 184),
            Font = new Font("Segoe UI", 8.8f, FontStyle.Bold),
            AutoSize = true,
            Margin = new Padding(0, 0, 0, 2)
        };

        _technicianLabel = new Label
        {
            Text = "Conectando ao suporte técnico...",
            ForeColor = Color.FromArgb(203, 213, 225),
            Font = new Font("Segoe UI", 8.3f),
            AutoSize = true,
            Margin = new Padding(0)
        };

        headerTextStack.Controls.Add(titleLabel);
        headerTextStack.Controls.Add(_ticketNumberLabel);
        headerTextStack.Controls.Add(_technicianLabel);

        _statusBadgeLabel = new Label
        {
            Text = "Conectando...",
            ForeColor = Color.White,
            BackColor = Color.FromArgb(71, 85, 105),
            Font = new Font("Segoe UI", 8.2f, FontStyle.Bold),
            AutoSize = false,
            Size = new Size(146, 28),
            Anchor = AnchorStyles.Right,
            Margin = new Padding(10, 0, 0, 0),
            TextAlign = ContentAlignment.MiddleCenter
        };

        headerGrid.Controls.Add(headerTextStack, 0, 0);
        headerGrid.Controls.Add(_statusBadgeLabel, 1, 0);
        headerPanel.Controls.Add(headerGrid);

        // Painel inferior (entrada de texto + botões responsivos)
        var bottomPanel = new Panel
        {
            Dock = DockStyle.Bottom,
            Height = 132,
            BackColor = Color.White,
            Padding = new Padding(14, 10, 14, 8)
        };

        var topSeparator = new Panel
        {
            Dock = DockStyle.Top,
            Height = 1,
            BackColor = Color.FromArgb(226, 232, 240)
        };

        var composerGrid = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            ColumnCount = 2,
            RowCount = 2,
            BackColor = Color.White,
            Padding = new Padding(0, 8, 0, 0)
        };
        composerGrid.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100f));
        composerGrid.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 128f));
        composerGrid.RowStyles.Add(new RowStyle(SizeType.Percent, 100f));
        composerGrid.RowStyles.Add(new RowStyle(SizeType.Absolute, 24f));

        _inputTextBox = new TextBox
        {
            Multiline = true,
            ScrollBars = ScrollBars.Vertical,
            AcceptsReturn = false,
            Font = new Font("Segoe UI", 9.5f),
            PlaceholderText = "Digite sua mensagem... (Enter envia)",
            Dock = DockStyle.Fill,
            Margin = new Padding(0, 0, 10, 2),
            Enabled = false
        };
        _inputTextBox.KeyDown += OnInputKeyDown;

        var buttonsStack = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            ColumnCount = 1,
            RowCount = 2,
            Margin = new Padding(0, 0, 0, 2)
        };
        buttonsStack.RowStyles.Add(new RowStyle(SizeType.Percent, 50f));
        buttonsStack.RowStyles.Add(new RowStyle(SizeType.Percent, 50f));

        _sendButton = new Button
        {
            Text = "Enviar",
            Font = new Font("Segoe UI", 9.5f, FontStyle.Bold),
            BackColor = Color.FromArgb(37, 99, 235),
            ForeColor = Color.White,
            FlatStyle = FlatStyle.Flat,
            Dock = DockStyle.Fill,
            Margin = new Padding(0, 0, 0, 3),
            Cursor = Cursors.Hand,
            Enabled = false
        };
        _sendButton.FlatAppearance.BorderSize = 0;
        _sendButton.Click += async (_, _) => await SendCurrentMessageAsync();

        _newTicketButton = new Button
        {
            Text = "Novo Atendimento",
            Font = new Font("Segoe UI", 8.2f, FontStyle.Bold),
            BackColor = Color.FromArgb(22, 163, 74),
            ForeColor = Color.White,
            FlatStyle = FlatStyle.Flat,
            Dock = DockStyle.Fill,
            Margin = new Padding(0, 3, 0, 0),
            Cursor = Cursors.Hand,
            Enabled = false
        };
        _newTicketButton.FlatAppearance.BorderSize = 0;
        _newTicketButton.Click += async (_, _) => await OpenTicketAsync(forceNew: true);

        buttonsStack.Controls.Add(_sendButton, 0, 0);
        buttonsStack.Controls.Add(_newTicketButton, 0, 1);

        _footerStatusLabel = new Label
        {
            Text = "Iniciando atendimento...",
            ForeColor = Color.FromArgb(100, 116, 139),
            Font = new Font("Segoe UI", 8.2f),
            Dock = DockStyle.Fill,
            TextAlign = ContentAlignment.MiddleLeft,
            AutoEllipsis = true
        };

        composerGrid.Controls.Add(_inputTextBox, 0, 0);
        composerGrid.Controls.Add(buttonsStack, 1, 0);
        composerGrid.Controls.Add(_footerStatusLabel, 0, 1);
        composerGrid.SetColumnSpan(_footerStatusLabel, 2);

        bottomPanel.Controls.Add(composerGrid);
        bottomPanel.Controls.Add(topSeparator);

        // Área central de mensagens
        var chatContainer = new Panel
        {
            Dock = DockStyle.Fill,
            Padding = new Padding(14, 12, 14, 12),
            BackColor = Color.FromArgb(248, 250, 252)
        };

        _messagesBox = new RichTextBox
        {
            Dock = DockStyle.Fill,
            ReadOnly = true,
            BorderStyle = BorderStyle.FixedSingle,
            BackColor = Color.White,
            Font = new Font("Segoe UI", 9.5f),
            DetectUrls = true,
            WordWrap = true,
            ScrollBars = RichTextBoxScrollBars.Vertical,
            TabStop = false
        };

        chatContainer.Controls.Add(_messagesBox);

        Controls.Add(chatContainer);
        Controls.Add(bottomPanel);
        Controls.Add(headerPanel);

        _pollTimer = new System.Windows.Forms.Timer
        {
            Interval = 2500
        };
        _pollTimer.Tick += async (_, _) => await PollUpdatesAsync();

        Shown += async (_, _) => await OpenTicketAsync(forceNew: false);
        FormClosing += (_, _) => _pollTimer.Stop();
    }

    private async Task OpenTicketAsync(bool forceNew)
    {
        if (_isBusy)
        {
            return;
        }

        _isBusy = true;
        _pollTimer.Stop();
        SetControlsState();
        SetFooterStatus(forceNew ? "Abrindo novo chamado..." : "Conectando ao suporte técnico...", isError: false);

        try
        {
            var effectiveName = _requesterName ?? Environment.UserName;
            var subject = !string.IsNullOrWhiteSpace(_problemDescription)
                ? (_problemDescription.Length > 80 ? _problemDescription[..80] + "..." : _problemDescription)
                : "Atendimento via Área de Trabalho";

            var request = new OpenSupportTicketRequest
            {
                RequesterName = effectiveName,
                Subject = subject,
                Priority = SupportTicketPriority.Normal,
                ForceNew = forceNew
            };

            var response = await _pipeClient.OpenTicketAsync(request);
            if (!response.Success || response.Detail is null)
            {
                _statusBadgeLabel.Text = "Sem Conexão";
                _statusBadgeLabel.BackColor = Color.FromArgb(220, 38, 38);
                _ticketNumberLabel.Text = "Não foi possível abrir o chamado";
                _technicianLabel.Text = "Verifique a conexão com o serviço InfraWatch Agent";
                SetFooterStatus(response.Error ?? "Erro desconhecido ao abrir chamado.", isError: true);
                RenderInfoMessage(response.Error ?? "Não foi possível conectar ao servidor de suporte.");
                return;
            }

            if (forceNew)
            {
                _seenMessageIds.Clear();
                _initialLoadCompleted = false;
                _lastRenderSignature = string.Empty;
            }

            ApplyTicketDetail(response.Detail, playSoundOnNewTechMessage: false);

            if (!_initialMessageSent && _currentTicketId.HasValue && !string.IsNullOrWhiteSpace(_problemDescription))
            {
                _initialMessageSent = true;
                var initialBody =
                    $"Solicitação de Atendimento\r\n" +
                    $"Nome: {effectiveName}\r\n" +
                    $"Contato: {_contactInfo ?? "Não informado"}\r\n" +
                    $"Descrição: {_problemDescription}";
                var sendRes = await _pipeClient.SendMessageAsync(
                    _currentTicketId.Value,
                    new SendTicketMessageRequest
                    {
                        Body = initialBody,
                        SenderName = effectiveName
                    });
                if (sendRes.Success && sendRes.Detail is not null)
                {
                    ApplyTicketDetail(sendRes.Detail, playSoundOnNewTechMessage: false);
                }
            }

            _initialLoadCompleted = true;
            SetFooterStatus("Conectado • Atualização automática a cada 2,5 segundos", isError: false);
            _pollTimer.Start();
            _inputTextBox.Focus();
        }
        finally
        {
            _isBusy = false;
            SetControlsState();
        }
    }

    private async Task PollUpdatesAsync()
    {
        if (_isPolling || _isBusy || !_currentTicketId.HasValue || IsDisposed)
        {
            return;
        }

        _isPolling = true;
        try
        {
            var response = await _pipeClient.GetTicketDetailAsync(_currentTicketId.Value);
            if (IsDisposed)
            {
                return;
            }

            if (response.Success && response.Detail is not null)
            {
                ApplyTicketDetail(response.Detail, playSoundOnNewTechMessage: _initialLoadCompleted);
                SetFooterStatus(
                    $"Atualizado às {DateTime.Now.ToString("HH:mm:ss", CultureInfo.InvariantCulture)}",
                    isError: false);
            }
            else if (!string.IsNullOrWhiteSpace(response.Error))
            {
                SetFooterStatus(response.Error, isError: true);
            }
        }
        finally
        {
            _isPolling = false;
        }
    }

    private async Task SendCurrentMessageAsync()
    {
        if (_isBusy || !_currentTicketId.HasValue)
        {
            return;
        }

        var body = _inputTextBox.Text.Trim();
        if (string.IsNullOrWhiteSpace(body))
        {
            return;
        }

        _isBusy = true;
        SetControlsState();
        SetFooterStatus("Enviando mensagem...", isError: false);

        try
        {
            var response = await _pipeClient.SendMessageAsync(
                _currentTicketId.Value,
                new SendTicketMessageRequest
                {
                    Body = body,
                    SenderName = Environment.UserName
                });

            if (!response.Success)
            {
                SetFooterStatus(response.Error ?? "Falha ao enviar mensagem.", isError: true);
                return;
            }

            _inputTextBox.Clear();

            var detailResp = await _pipeClient.GetTicketDetailAsync(_currentTicketId.Value);
            if (detailResp.Success && detailResp.Detail is not null)
            {
                ApplyTicketDetail(detailResp.Detail, playSoundOnNewTechMessage: false);
            }

            SetFooterStatus("Mensagem enviada.", isError: false);
            _inputTextBox.Focus();
        }
        finally
        {
            _isBusy = false;
            SetControlsState();
        }
    }

    private void ApplyTicketDetail(SupportTicketDetailDto detail, bool playSoundOnNewTechMessage)
    {
        _currentDetail = detail;
        _currentTicketId = detail.Ticket.Id;

        var ticket = detail.Ticket;
        _ticketNumberLabel.Text = "Atendimento Online — Suporte Técnico";

        _technicianLabel.Text = string.IsNullOrWhiteSpace(ticket.AssignedToUserName)
            ? "Aguardando atribuição de técnico"
            : $"Técnico responsável: {ticket.AssignedToUserName}";

        var (badgeText, badgeColor) = FormatStatusBadge(ticket.Status);
        _statusBadgeLabel.Text = badgeText;
        _statusBadgeLabel.BackColor = badgeColor;

        var hasNewTechMessage = false;
        foreach (var msg in detail.Messages)
        {
            if (_seenMessageIds.Add(msg.Id) &&
                playSoundOnNewTechMessage &&
                msg.SenderType == TicketMessageSenderType.Technician)
            {
                hasNewTechMessage = true;
            }
        }

        var signature = $"{ticket.Id:D}|{ticket.Status}|{detail.Messages.Count}|{(detail.Messages.Count > 0 ? detail.Messages[^1].Id : Guid.Empty):D}";
        if (!string.Equals(signature, _lastRenderSignature, StringComparison.Ordinal))
        {
            _lastRenderSignature = signature;
            RenderMessages(detail);
        }

        if (hasNewTechMessage)
        {
            try
            {
                SystemSounds.Asterisk.Play();
            }
            catch
            {
                // Ignora ausência de dispositivo de áudio
            }
        }

        SetControlsState();
    }

    private void RenderMessages(SupportTicketDetailDto detail)
    {
        _messagesBox.SuspendLayout();
        try
        {
            _messagesBox.Clear();

            if (detail.Messages.Count == 0)
            {
                AppendStyledText(
                    "Chamado aberto com sucesso! Nossa equipe de suporte já foi notificada no painel.\r\n" +
                    "Descreva abaixo como podemos ajudar.\r\n",
                    Color.FromArgb(100, 116, 139),
                    FontStyle.Italic);
            }
            else
            {
                foreach (var msg in detail.Messages)
                {
                    var localTime = msg.SentAtUtc.ToLocalTime().ToString("dd/MM HH:mm", CultureInfo.InvariantCulture);

                    switch (msg.SenderType)
                    {
                        case TicketMessageSenderType.Technician:
                            AppendStyledText(
                                $"[Técnico] {SafeSender(msg.SenderName, "Suporte TI")}  •  {localTime}\r\n",
                                Color.FromArgb(21, 128, 61),
                                FontStyle.Bold);
                            AppendStyledText(
                                $"{msg.Body}\r\n\r\n",
                                Color.FromArgb(15, 23, 42),
                                FontStyle.Regular);
                            break;

                        case TicketMessageSenderType.System:
                            AppendStyledText(
                                $"Sistema  •  {localTime}\r\n",
                                Color.FromArgb(100, 116, 139),
                                FontStyle.Bold);
                            AppendStyledText(
                                $"{msg.Body}\r\n\r\n",
                                Color.FromArgb(71, 85, 105),
                                FontStyle.Italic);
                            break;

                        case TicketMessageSenderType.EndUser:
                        default:
                            AppendStyledText(
                                $"[Você] {SafeSender(msg.SenderName, Environment.UserName)}  •  {localTime}\r\n",
                                Color.FromArgb(29, 78, 216),
                                FontStyle.Bold);
                            AppendStyledText(
                                $"{msg.Body}\r\n\r\n",
                                Color.FromArgb(15, 23, 42),
                                FontStyle.Regular);
                            break;
                    }
                }
            }

            _messagesBox.SelectionStart = _messagesBox.TextLength;
            _messagesBox.ScrollToCaret();
        }
        finally
        {
            _messagesBox.ResumeLayout();
        }
    }

    private void RenderInfoMessage(string text)
    {
        _messagesBox.Clear();
        AppendStyledText($"{text}\r\n", Color.FromArgb(185, 28, 28), FontStyle.Regular);
    }

    private void AppendStyledText(string text, Color color, FontStyle style)
    {
        _messagesBox.SelectionStart = _messagesBox.TextLength;
        _messagesBox.SelectionLength = 0;
        _messagesBox.SelectionColor = color;
        using var font = new Font("Segoe UI", 9.5f, style);
        _messagesBox.SelectionFont = font;
        _messagesBox.AppendText(text);
        _messagesBox.SelectionColor = _messagesBox.ForeColor;
    }

    private void SetControlsState()
    {
        var status = _currentDetail?.Ticket.Status;
        var isClosedOrResolved = status is SupportTicketStatus.Resolved or SupportTicketStatus.Closed;
        var hasTicket = _currentTicketId.HasValue;

        _inputTextBox.Enabled = !_isBusy && hasTicket && !isClosedOrResolved;
        _sendButton.Enabled = !_isBusy && hasTicket && !isClosedOrResolved;
        _newTicketButton.Enabled = !_isBusy && (!hasTicket || isClosedOrResolved);
    }

    private void SetFooterStatus(string text, bool isError)
    {
        _footerStatusLabel.ForeColor = isError
            ? Color.FromArgb(185, 28, 28)
            : Color.FromArgb(100, 116, 139);
        _footerStatusLabel.Text = text;
    }

    private void OnInputKeyDown(object? sender, KeyEventArgs e)
    {
        if (e.KeyCode == Keys.Enter && !e.Shift)
        {
            e.SuppressKeyPress = true;
            e.Handled = true;
            _ = SendCurrentMessageAsync();
        }
    }

    private static string SafeSender(string? senderName, string fallback) =>
        string.IsNullOrWhiteSpace(senderName) ? fallback : senderName.Trim();

    private static (string Text, Color BackColor) FormatStatusBadge(SupportTicketStatus status) => status switch
    {
        SupportTicketStatus.Open => ("Aberto — Aguardando Técnico", Color.FromArgb(217, 119, 6)),
        SupportTicketStatus.InProgress => ("Em Atendimento", Color.FromArgb(22, 163, 74)),
        SupportTicketStatus.WaitingUser => ("Aguardando Sua Resposta", Color.FromArgb(37, 99, 235)),
        SupportTicketStatus.Resolved => ("Resolvido", Color.FromArgb(15, 118, 110)),
        SupportTicketStatus.Closed => ("Encerrado", Color.FromArgb(71, 85, 105)),
        _ => ("Aberto", Color.FromArgb(71, 85, 105))
    };

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _pollTimer.Stop();
            _pollTimer.Dispose();
        }

        base.Dispose(disposing);
    }
}
