using System.Collections.Concurrent;
using System.Text.Json;
using InfraWatch.Contracts.Remote;
using Microsoft.Extensions.Logging;
using SIPSorcery.Net;

namespace InfraWatch.Agent.Remote;

/// <summary>
/// Gerencia sessões WebRTC P2P no Agente Windows usando SIPSorcery.
/// Recebe offer/candidate via SignalR, responde com answer e abre o DataChannel
/// "infrawatch-input" para mouse/teclado direto Brasil <-> Brasil (com fallback seguro para SignalR).
/// </summary>
public sealed class WebRtcPeerManager : IAsyncDisposable
{
    private readonly ILogger<WebRtcPeerManager> _logger;
    private readonly Func<WebRtcSignalDto, Task> _sendSignalAsync;
    private readonly Action<RemoteInputEventDto> _onInputReceived;
    private readonly ConcurrentDictionary<Guid, RTCPeerConnection> _peers = new();
    private readonly ConcurrentDictionary<Guid, RTCDataChannel> _videoChannels = new();
    private readonly ConcurrentDictionary<Guid, uint> _videoSeqs = new();

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true
    };

    public WebRtcPeerManager(
        ILogger<WebRtcPeerManager> logger,
        Func<WebRtcSignalDto, Task> sendSignalAsync,
        Action<RemoteInputEventDto> onInputReceived)
    {
        _logger = logger;
        _sendSignalAsync = sendSignalAsync;
        _onInputReceived = onInputReceived;
    }

    public async Task HandleSignalAsync(WebRtcSignalDto signal, WebRtcIceServerDto[]? iceServers = null)
    {
        if (signal is null || signal.SessionId == Guid.Empty)
            return;

        try
        {
            if (string.Equals(signal.Type, "offer", StringComparison.OrdinalIgnoreCase) &&
                !string.IsNullOrWhiteSpace(signal.Sdp))
            {
                await HandleOfferAsync(signal.SessionId, signal.Sdp, iceServers);
            }
            else if (string.Equals(signal.Type, "candidate", StringComparison.OrdinalIgnoreCase) &&
                     !string.IsNullOrWhiteSpace(signal.Candidate) &&
                     _peers.TryGetValue(signal.SessionId, out var pc))
            {
                pc.addIceCandidate(new RTCIceCandidateInit
                {
                    candidate = signal.Candidate,
                    sdpMid = signal.SdpMid,
                    sdpMLineIndex = (ushort)(signal.SdpMLineIndex ?? 0)
                });
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Erro ao processar sinal WebRTC ({Type}) da sessão {SessionId}.", signal.Type, signal.SessionId);
        }
    }

    private async Task HandleOfferAsync(Guid sessionId, string sdpOffer, WebRtcIceServerDto[]? iceServers)
    {
        CloseSession(sessionId);

        var config = new RTCConfiguration
        {
            iceServers = (iceServers ?? Array.Empty<WebRtcIceServerDto>())
                .SelectMany(s => s.Urls.Select(url => new RTCIceServer
                {
                    urls = url,
                    username = s.Username,
                    credential = s.Credential
                }))
                .ToList()
        };

        if (config.iceServers.Count == 0)
        {
            config.iceServers.Add(new RTCIceServer { urls = "stun:stun.l.google.com:19302" });
            config.iceServers.Add(new RTCIceServer { urls = "stun:stun1.l.google.com:19302" });
        }

        var pc = new RTCPeerConnection(config);
        _peers[sessionId] = pc;

        pc.onicecandidate += candidate =>
        {
            if (candidate is null) return;
            _ = _sendSignalAsync(new WebRtcSignalDto(
                SessionId: sessionId,
                Type: "candidate",
                Candidate: candidate.candidate,
                SdpMid: candidate.sdpMid,
                SdpMLineIndex: candidate.sdpMLineIndex));
        };

        pc.ondatachannel += channel =>
        {
            if (string.Equals(channel.label, "infrawatch-video", StringComparison.OrdinalIgnoreCase))
            {
                _videoChannels[sessionId] = channel;
                return;
            }

            if (!string.Equals(channel.label, "infrawatch-input", StringComparison.OrdinalIgnoreCase))
                return;

            channel.onmessage += (_, _, data) =>
            {
                try
                {
                    var input = JsonSerializer.Deserialize<RemoteInputEventDto>(data, JsonOpts);
                    if (input is not null)
                    {
                        _onInputReceived(input);
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogDebug(ex, "Payload inválido no DataChannel WebRTC da sessão {SessionId}.", sessionId);
                }
            };
        };

        pc.onconnectionstatechange += state =>
        {
            _logger.LogInformation("WebRTC P2P sessão {SessionId}: estado = {State}.", sessionId, state);
            if (state is RTCPeerConnectionState.failed or RTCPeerConnectionState.closed)
            {
                CloseSession(sessionId);
            }
        };

        var setResult = pc.setRemoteDescription(new RTCSessionDescriptionInit
        {
            type = RTCSdpType.offer,
            sdp = sdpOffer
        });

        if (setResult != SetDescriptionResultEnum.OK)
        {
            _logger.LogWarning("Falha ao aplicar SDP offer WebRTC ({Result}) na sessão {SessionId}.", setResult, sessionId);
            CloseSession(sessionId);
            return;
        }

        var answer = pc.createAnswer();
        await pc.setLocalDescription(answer);

        await _sendSignalAsync(new WebRtcSignalDto(
            SessionId: sessionId,
            Type: "answer",
            Sdp: answer.sdp));
    }

    public bool IsVideoChannelOpen(Guid sessionId)
        => _videoChannels.TryGetValue(sessionId, out var ch) && ch.readyState == RTCDataChannelState.open;

    private const ulong MaxBufferedBytes = 64 * 1024; // 64 KB — mantém o SCTP do SIPSorcery sem efeito "dente de serra"
    private const int VideoChunkPayloadSize = 16 * 1024; // 16 KB — tamanho ideal de chunk SCTP (SIPSorcery / RFC 8260)

    public bool TrySendVideoFrame(Guid sessionId, byte[] jpegBytes)
    {
        if (!_videoChannels.TryGetValue(sessionId, out var ch) || ch.readyState != RTCDataChannelState.open)
            return false;

        // Backpressure apertado: se o buffer SCTP já passou de 64 KB, descarta este frame na hora
        // para não inflar a fila nem ativar o corte de congestionamento em onda do SCTP.
        if (ch.bufferedAmount > MaxBufferedBytes)
            return true;

        try
        {
            uint seq = _videoSeqs.AddOrUpdate(sessionId, 1u, (_, prev) => prev + 1u);
            int totalChunks = (jpegBytes.Length + VideoChunkPayloadSize - 1) / VideoChunkPayloadSize;
            if (totalChunks <= 0 || totalChunks > ushort.MaxValue)
                return false;

            // Protocolo chunked de 8 bytes: [uint32 seq LE][uint16 chunkIndex LE][uint16 totalChunks LE][payload <= 16KB]
            for (int i = 0; i < totalChunks; i++)
            {
                int offset = i * VideoChunkPayloadSize;
                int len = Math.Min(VideoChunkPayloadSize, jpegBytes.Length - offset);
                byte[] chunk = new byte[8 + len];
                System.Buffers.Binary.BinaryPrimitives.WriteUInt32LittleEndian(chunk.AsSpan(0, 4), seq);
                System.Buffers.Binary.BinaryPrimitives.WriteUInt16LittleEndian(chunk.AsSpan(4, 2), (ushort)i);
                System.Buffers.Binary.BinaryPrimitives.WriteUInt16LittleEndian(chunk.AsSpan(6, 2), (ushort)totalChunks);
                Buffer.BlockCopy(jpegBytes, offset, chunk, 8, len);
                ch.send(chunk);
            }
            return true;
        }
        catch
        {
            return false;
        }
    }

    public void CloseSession(Guid sessionId)
    {
        _videoChannels.TryRemove(sessionId, out _);
        _videoSeqs.TryRemove(sessionId, out _);
        if (_peers.TryRemove(sessionId, out var pc))
        {
            try
            {
                pc.Close("session-closed");
                pc.Dispose();
            }
            catch
            {
                // ignora
            }
        }
    }

    public ValueTask DisposeAsync()
    {
        foreach (var sessionId in _peers.Keys)
        {
            CloseSession(sessionId);
        }
        return ValueTask.CompletedTask;
    }
}
