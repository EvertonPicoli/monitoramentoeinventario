using System.IO.Pipes;
using System.Runtime.Versioning;
using System.Text;
using System.Text.Json;
using InfraWatch.Agent.Core.Models;
using InfraWatch.Contracts.Tickets;

namespace InfraWatch.Agent.Tray;

[SupportedOSPlatform("windows")]
public sealed class SupportTicketPipeClient
{
    private const int ConnectTimeoutMs = 5000;
    private readonly string _pipeName;

    public SupportTicketPipeClient(string? pipeName = null)
    {
        _pipeName = string.IsNullOrWhiteSpace(pipeName)
            ? SupportTicketPipeProtocol.PipeName
            : pipeName;
    }

    public Task<SupportTicketPipeResponse> OpenTicketAsync(
        OpenSupportTicketRequest request,
        CancellationToken cancellationToken = default) =>
        SendAsync(new SupportTicketPipeRequest
        {
            Action = SupportTicketPipeProtocol.ActionOpen,
            OpenRequest = request
        }, cancellationToken);

    public Task<SupportTicketPipeResponse> GetActiveTicketAsync(
        CancellationToken cancellationToken = default) =>
        SendAsync(new SupportTicketPipeRequest
        {
            Action = SupportTicketPipeProtocol.ActionGetActive
        }, cancellationToken);

    public Task<SupportTicketPipeResponse> GetTicketDetailAsync(
        Guid ticketId,
        CancellationToken cancellationToken = default) =>
        SendAsync(new SupportTicketPipeRequest
        {
            Action = SupportTicketPipeProtocol.ActionGetDetail,
            TicketId = ticketId
        }, cancellationToken);

    public Task<SupportTicketPipeResponse> SendMessageAsync(
        Guid ticketId,
        SendTicketMessageRequest request,
        CancellationToken cancellationToken = default) =>
        SendAsync(new SupportTicketPipeRequest
        {
            Action = SupportTicketPipeProtocol.ActionSendMessage,
            TicketId = ticketId,
            MessageRequest = request
        }, cancellationToken);

    private async Task<SupportTicketPipeResponse> SendAsync(
        SupportTicketPipeRequest request,
        CancellationToken cancellationToken)
    {
        try
        {
            await using var pipe = new NamedPipeClientStream(
                serverName: ".",
                pipeName: _pipeName,
                direction: PipeDirection.InOut,
                options: PipeOptions.Asynchronous);

            await pipe.ConnectAsync(ConnectTimeoutMs, cancellationToken);

            await using var writer = new StreamWriter(
                pipe,
                new UTF8Encoding(encoderShouldEmitUTF8Identifier: false),
                bufferSize: 4096,
                leaveOpen: true)
            {
                AutoFlush = true
            };

            using var reader = new StreamReader(
                pipe,
                Encoding.UTF8,
                detectEncodingFromByteOrderMarks: false,
                bufferSize: 4096,
                leaveOpen: true);

            var payloadJson = JsonSerializer.Serialize(request, SupportTicketPipeProtocol.JsonOptions);
            await writer.WriteLineAsync(payloadJson.AsMemory(), cancellationToken);
            await writer.FlushAsync(cancellationToken);

            using var readCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            readCts.CancelAfter(TimeSpan.FromSeconds(25));

            var responseLine = await reader.ReadLineAsync(readCts.Token);
            if (string.IsNullOrWhiteSpace(responseLine))
            {
                return new SupportTicketPipeResponse
                {
                    Success = false,
                    Error = "O serviço local InfraWatch Agent encerrou a conexão sem resposta."
                };
            }

            var parsed = JsonSerializer.Deserialize<SupportTicketPipeResponse>(
                responseLine,
                SupportTicketPipeProtocol.JsonOptions);

            return parsed ?? new SupportTicketPipeResponse
            {
                Success = false,
                Error = "Resposta inválida recebida do serviço local InfraWatch Agent."
            };
        }
        catch (TimeoutException)
        {
            return new SupportTicketPipeResponse
            {
                Success = false,
                Error = "Não foi possível conectar ao serviço local InfraWatch Agent (tempo esgotado). Verifique se o serviço está em execução."
            };
        }
        catch (UnauthorizedAccessException)
        {
            return new SupportTicketPipeResponse
            {
                Success = false,
                Error = "Sem permissão para acessar o canal local do InfraWatch Agent. Reinicie o serviço InfraWatch Agent."
            };
        }
        catch (IOException ex)
        {
            return new SupportTicketPipeResponse
            {
                Success = false,
                Error = $"Erro de comunicação com o serviço local InfraWatch Agent: {ex.Message}"
            };
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return new SupportTicketPipeResponse
            {
                Success = false,
                Error = "Tempo limite excedido aguardando resposta do servidor de suporte."
            };
        }
        catch (Exception ex)
        {
            return new SupportTicketPipeResponse
            {
                Success = false,
                Error = $"Falha ao comunicar com o suporte: {ex.Message}"
            };
        }
    }
}
