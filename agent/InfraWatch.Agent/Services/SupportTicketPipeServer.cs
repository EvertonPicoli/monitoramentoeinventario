using System.IO.Pipes;
using System.Runtime.Versioning;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Agent.Core.Models;
using InfraWatch.Contracts.Tickets;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace InfraWatch.Agent.Services;

/// <summary>
/// Servidor local de Named Pipe no serviço Windows que permite ao usuário comum
/// abrir chamados e conversar com o suporte técnico sem precisar de privilégios
/// administrativos (UAC) e sem expor credenciais DPAPI.
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class SupportTicketPipeServer : BackgroundService
{
    private readonly ICredentialStore _credentialStore;
    private readonly IAgentTransport _transport;
    private readonly ILogger<SupportTicketPipeServer> _logger;

    public SupportTicketPipeServer(
        ICredentialStore credentialStore,
        IAgentTransport transport,
        ILogger<SupportTicketPipeServer> logger)
    {
        _credentialStore = credentialStore;
        _transport = transport;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _logger.LogInformation(
            "SupportTicketPipeServer iniciado escutando no Named Pipe '{PipeName}'.",
            SupportTicketPipeProtocol.PipeName);

        while (!stoppingToken.IsCancellationRequested)
        {
            NamedPipeServerStream? pipeServer = null;
            try
            {
                pipeServer = CreateSecurePipeServer();
                await pipeServer.WaitForConnectionAsync(stoppingToken);

                var connectedPipe = pipeServer;
                pipeServer = null; // Ownership transferida para a task de atendimento

                _ = Task.Run(() => HandleClientConnectionAsync(connectedPipe, stoppingToken), stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                pipeServer?.Dispose();
                break;
            }
            catch (Exception ex)
            {
                pipeServer?.Dispose();
                _logger.LogWarning(ex, "Erro ao aguardar conexão no pipe de chamados '{PipeName}'. Tentando novamente em 2s.",
                    SupportTicketPipeProtocol.PipeName);

                try
                {
                    await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }
        }
    }

    internal static NamedPipeServerStream CreateSecurePipeServer(string? pipeNameOverride = null)
    {
        var pipeSecurity = new PipeSecurity();
        pipeSecurity.AddAccessRule(new PipeAccessRule(
            new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
            PipeAccessRights.FullControl,
            AccessControlType.Allow));
        pipeSecurity.AddAccessRule(new PipeAccessRule(
            new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null),
            PipeAccessRights.FullControl,
            AccessControlType.Allow));
        pipeSecurity.AddAccessRule(new PipeAccessRule(
            new SecurityIdentifier(WellKnownSidType.BuiltinUsersSid, null),
            PipeAccessRights.ReadWrite,
            AccessControlType.Allow));

        return NamedPipeServerStreamAcl.Create(
            pipeName: string.IsNullOrWhiteSpace(pipeNameOverride) ? SupportTicketPipeProtocol.PipeName : pipeNameOverride,
            direction: PipeDirection.InOut,
            maxNumberOfServerInstances: NamedPipeServerStream.MaxAllowedServerInstances,
            transmissionMode: PipeTransmissionMode.Byte,
            options: PipeOptions.Asynchronous,
            inBufferSize: 0,
            outBufferSize: 0,
            pipeSecurity: pipeSecurity);
    }

    private async Task HandleClientConnectionAsync(NamedPipeServerStream pipe, CancellationToken stoppingToken)
    {
        await using (pipe)
        {
            using var requestCts = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
            requestCts.CancelAfter(TimeSpan.FromSeconds(30));

            try
            {
                using var reader = new StreamReader(pipe, Encoding.UTF8, detectEncodingFromByteOrderMarks: false, bufferSize: 4096, leaveOpen: true);
                await using var writer = new StreamWriter(pipe, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false), bufferSize: 4096, leaveOpen: true)
                {
                    AutoFlush = true
                };

                var line = await reader.ReadLineAsync(requestCts.Token);
                if (string.IsNullOrWhiteSpace(line))
                {
                    return;
                }

                var response = await ProcessRequestLineAsync(line, requestCts.Token);
                var responseJson = JsonSerializer.Serialize(response, SupportTicketPipeProtocol.JsonOptions);
                await writer.WriteLineAsync(responseJson.AsMemory(), requestCts.Token);
                await writer.FlushAsync(requestCts.Token);
            }
            catch (OperationCanceledException)
            {
                _logger.LogDebug("Requisição no pipe de chamados cancelada ou expirou.");
            }
            catch (IOException ex)
            {
                _logger.LogDebug(ex, "Cliente desconectou do pipe de chamados.");
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Falha inesperada ao processar requisição no pipe de chamados.");
            }
        }
    }

    internal async Task<SupportTicketPipeResponse> ProcessRequestLineAsync(string line, CancellationToken cancellationToken)
    {
        SupportTicketPipeRequest? request;
        try
        {
            request = JsonSerializer.Deserialize<SupportTicketPipeRequest>(line, SupportTicketPipeProtocol.JsonOptions);
        }
        catch (JsonException ex)
        {
            _logger.LogWarning(ex, "Payload JSON inválido recebido no pipe de chamados.");
            return new SupportTicketPipeResponse
            {
                Success = false,
                Error = "Requisição inválida enviada ao serviço local."
            };
        }

        if (request is null || string.IsNullOrWhiteSpace(request.Action))
        {
            return new SupportTicketPipeResponse
            {
                Success = false,
                Error = "Ação de chamado não informada."
            };
        }

        var identity = await _credentialStore.LoadAsync(cancellationToken);
        if (identity is null)
        {
            return new SupportTicketPipeResponse
            {
                Success = false,
                Error = "Este computador ainda não está cadastrado no servidor InfraWatch. Contate a equipe de TI."
            };
        }

        try
        {
            switch (request.Action.Trim().ToLowerInvariant())
            {
                case SupportTicketPipeProtocol.ActionOpen:
                {
                    var openReq = request.OpenRequest ?? new OpenSupportTicketRequest();
                    var detail = await _transport.OpenSupportTicketAsync(identity, openReq, cancellationToken);
                    return new SupportTicketPipeResponse
                    {
                        Success = true,
                        Detail = detail
                    };
                }

                case SupportTicketPipeProtocol.ActionGetActive:
                {
                    var detail = await _transport.GetActiveSupportTicketAsync(identity, cancellationToken);
                    return new SupportTicketPipeResponse
                    {
                        Success = true,
                        Detail = detail
                    };
                }

                case SupportTicketPipeProtocol.ActionGetDetail:
                {
                    if (!request.TicketId.HasValue || request.TicketId.Value == Guid.Empty)
                    {
                        return new SupportTicketPipeResponse
                        {
                            Success = false,
                            Error = "Identificador do chamado (ticketId) é obrigatório."
                        };
                    }

                    var detail = await _transport.GetSupportTicketDetailAsync(identity, request.TicketId.Value, cancellationToken);
                    return new SupportTicketPipeResponse
                    {
                        Success = true,
                        Detail = detail
                    };
                }

                case SupportTicketPipeProtocol.ActionSendMessage:
                {
                    if (!request.TicketId.HasValue || request.TicketId.Value == Guid.Empty)
                    {
                        return new SupportTicketPipeResponse
                        {
                            Success = false,
                            Error = "Identificador do chamado (ticketId) é obrigatório."
                        };
                    }

                    if (request.MessageRequest is null || string.IsNullOrWhiteSpace(request.MessageRequest.Body))
                    {
                        return new SupportTicketPipeResponse
                        {
                            Success = false,
                            Error = "A mensagem não pode estar vazia."
                        };
                    }

                    var msg = await _transport.SendSupportTicketMessageAsync(
                        identity,
                        request.TicketId.Value,
                        request.MessageRequest,
                        cancellationToken);

                    return new SupportTicketPipeResponse
                    {
                        Success = true,
                        Message = msg
                    };
                }

                default:
                    return new SupportTicketPipeResponse
                    {
                        Success = false,
                        Error = $"Ação de suporte não reconhecida: '{request.Action}'."
                    };
            }
        }
        catch (HttpRequestException ex)
        {
            _logger.LogWarning(ex, "Erro de comunicação com o servidor InfraWatch ao processar ação '{Action}'.", request.Action);
            return new SupportTicketPipeResponse
            {
                Success = false,
                Error = $"Não foi possível comunicar com o servidor de suporte ({ex.Message})."
            };
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Erro ao executar ação '{Action}' no servidor de suporte.", request.Action);
            return new SupportTicketPipeResponse
            {
                Success = false,
                Error = $"Erro ao comunicar com o suporte: {ex.Message}"
            };
        }
    }
}
