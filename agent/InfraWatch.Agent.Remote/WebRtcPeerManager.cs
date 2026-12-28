using System.Collections.Concurrent;
using System.Runtime.CompilerServices;
using System.Text.Json;
using InfraWatch.Contracts.Remote;
using Microsoft.Extensions.Logging;
using SIPSorcery.Net;
using SIPSorceryMedia.Abstractions;

namespace InfraWatch.Agent.Remote;

/// <summary>
/// Gerencia sessões WebRTC P2P no Agente Windows usando SIPSorcery.
/// Negocia faixa nativa de vídeo RTP/UDP (VP8 com feedback RTCP PLI/FIR), DataChannel
/// "infrawatch-input" para mouse/teclado de baixa latência, e enfileiramento determinístico
/// de candidatos ICE locais e remotos para preservar conexões diretas LAN host / P2P srflx.
/// </summary>
public sealed class WebRtcPeerManager : IAsyncDisposable
{
    private const ulong MaxBufferedBytes = 48 * 1024;
    private const int VideoChunkPayloadSize = 16 * 1024;

    private readonly ILogger<WebRtcPeerManager> _logger;
    private readonly Func<WebRtcSignalDto, Task> _sendSignalAsync;
    private readonly Action<RemoteInputEventDto> _onInputReceived;
    private readonly System.Net.IPAddress? _bindAddress;

    private readonly ConcurrentDictionary<Guid, SemaphoreSlim> _signalLocks = new();
    private readonly ConcurrentDictionary<Guid, RTCPeerConnection> _peers = new();
    private readonly ConcurrentDictionary<Guid, bool> _remoteDescriptionReady = new();
    private readonly ConcurrentDictionary<Guid, ConcurrentQueue<RTCIceCandidateInit>> _pendingRemoteCandidates = new();
    private readonly ConcurrentDictionary<Guid, StrongBox<int>> _keyFrameRequests = new();
    private readonly ConcurrentDictionary<Guid, StrongBox<long>> _lastKeyFrameRequestTicks = new();
    private readonly ConcurrentDictionary<Guid, StrongBox<long>> _rtpFrameCounters = new();

    private readonly ConcurrentDictionary<Guid, RTCDataChannel> _videoChannels = new();
    private readonly ConcurrentDictionary<Guid, uint> _videoSeqs = new();

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true
    };

    public WebRtcPeerManager(
        ILogger<WebRtcPeerManager> logger,
        Func<WebRtcSignalDto, Task> sendSignalAsync,
        Action<RemoteInputEventDto> onInputReceived,
        System.Net.IPAddress? bindAddress = null)
    {
        _logger = logger;
        _sendSignalAsync = sendSignalAsync;
        _onInputReceived = onInputReceived;
        _bindAddress = bindAddress;
    }

    public async Task HandleSignalAsync(WebRtcSignalDto signal, WebRtcIceServerDto[]? iceServers = null)
    {
        if (signal is null || signal.SessionId == Guid.Empty)
        {
            return;
        }

        var signalLock = _signalLocks.GetOrAdd(signal.SessionId, _ => new SemaphoreSlim(1, 1));
        await signalLock.WaitAsync();
        try
        {
            if (string.Equals(signal.Type, "offer", StringComparison.OrdinalIgnoreCase) &&
                !string.IsNullOrWhiteSpace(signal.Sdp))
            {
                await HandleOfferLockedAsync(signal.SessionId, signal.Sdp, iceServers);
            }
            else if (string.Equals(signal.Type, "candidate", StringComparison.OrdinalIgnoreCase) &&
                     !string.IsNullOrWhiteSpace(signal.Candidate))
            {
                var candidateInit = new RTCIceCandidateInit
                {
                    candidate = signal.Candidate,
                    sdpMid = signal.SdpMid,
                    sdpMLineIndex = (ushort)(signal.SdpMLineIndex ?? 0)
                };

                if (_peers.TryGetValue(signal.SessionId, out var pc) &&
                    _remoteDescriptionReady.TryGetValue(signal.SessionId, out var ready) &&
                    ready)
                {
                    pc.addIceCandidate(candidateInit);
                }
                else
                {
                    var queue = _pendingRemoteCandidates.GetOrAdd(
                        signal.SessionId,
                        _ => new ConcurrentQueue<RTCIceCandidateInit>());
                    queue.Enqueue(candidateInit);
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Erro ao processar sinal WebRTC ({Type}) da sessão {SessionId}.", signal.Type, signal.SessionId);
        }
        finally
        {
            signalLock.Release();
        }
    }

    private async Task HandleOfferLockedAsync(Guid sessionId, string sdpOffer, WebRtcIceServerDto[]? iceServers)
    {
        // Fecha apenas eventual peer anterior sem descartar candidatos remotos que tenham chegado antes/junto do offer
        ClosePeerOnly(sessionId);

        var config = new RTCConfiguration
        {
            X_UseRtpFeedbackProfile = true,
            X_BindAddress = _bindAddress,
            iceServers = (iceServers ?? Array.Empty<WebRtcIceServerDto>())
                .SelectMany(s => s.Urls.Select(url => new RTCIceServer
                {
                    urls = url,
                    username = s.Username,
                    credential = s.Credential
                }))
                .ToList()
        };

        if (config.iceServers.Count == 0 && iceServers is null && ! Equals(_bindAddress, System.Net.IPAddress.Loopback))
        {
            config.iceServers.Add(new RTCIceServer { urls = "stun:stun.l.google.com:19302" });
            config.iceServers.Add(new RTCIceServer { urls = "stun:stun1.l.google.com:19302" });
        }

        var pc = new RTCPeerConnection(config);

        if (sdpOffer.Contains("m=video", StringComparison.OrdinalIgnoreCase))
        {
            var videoTrack = new MediaStreamTrack(
                new VideoFormat(VideoCodecsEnum.VP8, 96, 90000),
                MediaStreamStatusEnum.SendOnly);
            pc.addTrack(videoTrack);
        }

        _peers[sessionId] = pc;
        _remoteDescriptionReady[sessionId] = false;
        _rtpFrameCounters[sessionId] = new StrongBox<long>(0);
        RequestKeyFrame(sessionId);

        var localCandidateGate = new object();
        var answerSent = false;
        var bufferedLocalCandidates = new List<WebRtcSignalDto>();

        pc.onicecandidate += candidate =>
        {
            if (candidate is null || string.IsNullOrWhiteSpace(candidate.candidate))
            {
                return;
            }

            var candidateDto = new WebRtcSignalDto(
                SessionId: sessionId,
                Type: "candidate",
                Candidate: candidate.candidate,
                SdpMid: candidate.sdpMid,
                SdpMLineIndex: candidate.sdpMLineIndex);

            lock (localCandidateGate)
            {
                if (!answerSent)
                {
                    bufferedLocalCandidates.Add(candidateDto);
                    return;
                }
            }

            _ = SafeSendSignalAsync(candidateDto);
        };

        pc.OnReceiveReport += (_, mediaType, rtcpReport) =>
        {
            if (mediaType == SDPMediaTypesEnum.video &&
                ShouldRequestKeyFrameForFeedback(rtcpReport?.Feedback))
            {
                RequestKeyFrameThrottled(sessionId, minIntervalMs: 600);
            }
        };

        pc.ondatachannel += channel =>
        {
            if (string.Equals(channel.label, "infrawatch-video", StringComparison.OrdinalIgnoreCase))
            {
                _videoChannels[sessionId] = channel;
                return;
            }

            if (!string.Equals(channel.label, "infrawatch-input", StringComparison.OrdinalIgnoreCase))
            {
                return;
            }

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
            if (state == RTCPeerConnectionState.connected)
            {
                RequestKeyFrame(sessionId);
            }
            else if (state is RTCPeerConnectionState.failed or RTCPeerConnectionState.closed)
            {
                if (_peers.TryGetValue(sessionId, out var currentPc) && ReferenceEquals(currentPc, pc))
                {
                    CloseSession(sessionId);
                }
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

        // Só marca pronto e drena candidatos ICE remotos APÓS setRemoteDescription + setLocalDescription
        // (garante que credenciais ICE locais/remotas e socket RTP já estejam ativos no SIPSorcery!)
        _remoteDescriptionReady[sessionId] = true;

        if (_pendingRemoteCandidates.TryRemove(sessionId, out var pendingRemote))
        {
            while (pendingRemote.TryDequeue(out var pendingCandidate))
            {
                try
                {
                    pc.addIceCandidate(pendingCandidate);
                }
                catch (Exception ex)
                {
                    _logger.LogDebug(ex, "Falha ao aplicar candidato ICE remoto pendente na sessão {SessionId}.", sessionId);
                }
            }
        }

        // Garante estritamente que o answer chegue ao browser ANTES de qualquer candidato ICE local
        await _sendSignalAsync(new WebRtcSignalDto(
            SessionId: sessionId,
            Type: "answer",
            Sdp: answer.sdp));

        List<WebRtcSignalDto> localToFlush;
        lock (localCandidateGate)
        {
            localToFlush = new List<WebRtcSignalDto>(bufferedLocalCandidates);
            bufferedLocalCandidates.Clear();
            answerSent = true;
        }

        foreach (var candidateSignal in localToFlush)
        {
            await SafeSendSignalAsync(candidateSignal);
        }
    }

    public bool IsRtpVideoReady(Guid sessionId) =>
        _peers.TryGetValue(sessionId, out var pc) &&
        pc.HasVideo &&
        pc.connectionState == RTCPeerConnectionState.connected;

    public void RequestKeyFrame(Guid sessionId)
    {
        var ticksBox = _lastKeyFrameRequestTicks.GetOrAdd(sessionId, _ => new StrongBox<long>(0));
        Interlocked.Exchange(ref ticksBox.Value, System.Diagnostics.Stopwatch.GetTimestamp());
        var box = _keyFrameRequests.GetOrAdd(sessionId, _ => new StrongBox<int>(0));
        Interlocked.Exchange(ref box.Value, 1);
    }

    public bool RequestKeyFrameThrottled(Guid sessionId, int minIntervalMs = 600)
    {
        var nowTicks = System.Diagnostics.Stopwatch.GetTimestamp();
        var ticksBox = _lastKeyFrameRequestTicks.GetOrAdd(sessionId, _ => new StrongBox<long>(0));
        var prevTicks = Interlocked.Read(ref ticksBox.Value);
        if (prevTicks != 0)
        {
            var elapsedMs = (nowTicks - prevTicks) * 1000.0 / System.Diagnostics.Stopwatch.Frequency;
            if (elapsedMs < minIntervalMs)
            {
                return false;
            }
        }

        Interlocked.Exchange(ref ticksBox.Value, nowTicks);
        var box = _keyFrameRequests.GetOrAdd(sessionId, _ => new StrongBox<int>(0));
        Interlocked.Exchange(ref box.Value, 1);
        return true;
    }

    public static bool ShouldRequestKeyFrameForFeedback(RTCPFeedback? feedback)
    {
        var hdr = feedback?.Header;
        return hdr is not null &&
               hdr.PacketType == RTCPReportTypesEnum.PSFB &&
               hdr.PayloadFeedbackMessageType is PSFBFeedbackTypesEnum.PLI or PSFBFeedbackTypesEnum.FIR;
    }

    public bool ConsumeKeyFrameRequest(Guid sessionId)
    {
        var requested = _keyFrameRequests.TryGetValue(sessionId, out var box) &&
                        Interlocked.Exchange(ref box.Value, 0) == 1;

        if (_rtpFrameCounters.TryGetValue(sessionId, out var counter))
        {
            var nextFrameNumber = Interlocked.Read(ref counter.Value) + 1;
            if (nextFrameNumber is 1 or 15)
            {
                return true;
            }
        }

        return requested;
    }

    public bool TrySendVp8Rtp(Guid sessionId, uint durationRtpUnits, byte[] vp8Payload)
    {
        if (vp8Payload is not { Length: > 0 })
        {
            return false;
        }

        if (!_peers.TryGetValue(sessionId, out var pc) ||
            !pc.HasVideo ||
            pc.connectionState != RTCPeerConnectionState.connected)
        {
            return false;
        }

        try
        {
            pc.SendVideo(durationRtpUnits, vp8Payload);
            var counter = _rtpFrameCounters.GetOrAdd(sessionId, _ => new StrongBox<long>(0));
            Interlocked.Increment(ref counter.Value);
            return true;
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Erro ao enviar pacote RTP VP8 na sessão {SessionId}.", sessionId);
            return false;
        }
    }

    public bool IsVideoChannelOpen(Guid sessionId) =>
        _videoChannels.TryGetValue(sessionId, out var ch) && ch.readyState == RTCDataChannelState.open;

    public bool TrySendVideoFrame(Guid sessionId, byte[] jpegBytes)
    {
        if (!_videoChannels.TryGetValue(sessionId, out var ch) || ch.readyState != RTCDataChannelState.open)
        {
            return false;
        }

        if (ch.bufferedAmount > MaxBufferedBytes)
        {
            return true;
        }

        try
        {
            var seq = _videoSeqs.AddOrUpdate(sessionId, 1u, (_, prev) => prev + 1u);
            var totalChunks = (jpegBytes.Length + VideoChunkPayloadSize - 1) / VideoChunkPayloadSize;
            if (totalChunks <= 0 || totalChunks > ushort.MaxValue)
            {
                return false;
            }

            for (var i = 0; i < totalChunks; i++)
            {
                var offset = i * VideoChunkPayloadSize;
                var len = Math.Min(VideoChunkPayloadSize, jpegBytes.Length - offset);
                var chunk = new byte[8 + len];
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
        _pendingRemoteCandidates.TryRemove(sessionId, out _);
        _signalLocks.TryRemove(sessionId, out _);
        ClosePeerOnly(sessionId);
    }

    private void ClosePeerOnly(Guid sessionId)
    {
        _remoteDescriptionReady.TryRemove(sessionId, out _);
        _keyFrameRequests.TryRemove(sessionId, out _);
        _lastKeyFrameRequestTicks.TryRemove(sessionId, out _);
        _rtpFrameCounters.TryRemove(sessionId, out _);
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
                // Ignora durante teardown
            }
        }
    }

    private async Task SafeSendSignalAsync(WebRtcSignalDto signal)
    {
        try
        {
            await _sendSignalAsync(signal);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Falha ao enviar sinal WebRTC ({Type}) da sessão {SessionId}.", signal.Type, signal.SessionId);
        }
    }

    public ValueTask DisposeAsync()
    {
        foreach (var sessionId in _peers.Keys.ToArray())
        {
            CloseSession(sessionId);
        }

        _pendingRemoteCandidates.Clear();
        return ValueTask.CompletedTask;
    }
}
