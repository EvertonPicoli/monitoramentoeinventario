using System.Collections.Concurrent;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text.Json;
using InfraWatch.Contracts.Remote;
using Microsoft.Extensions.Logging;
using SIPSorcery.Net;
using SIPSorceryMedia.Abstractions;
using SIPSorceryMedia.Encoders;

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
    private readonly ConcurrentDictionary<Guid, VpxVideoEncoder> _vp8Encoders = new();
    private readonly ConcurrentDictionary<Guid, object> _vp8Locks = new();
    private readonly ConcurrentDictionary<Guid, int> _vp8FrameCounts = new();
    private readonly ConcurrentDictionary<Guid, FfmpegVp8Streamer> _ffmpegStreamers = new();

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

        // Track de vídeo real RTP/UDP (VP8) — mesma arquitetura do Chrome Remote Desktop.
        // Sem congestionamento em onda do SCTP; decodificação acelerada por hardware no <video>.
        var videoFormat = new VideoFormat(VideoCodecsEnum.VP8, 96, 90000);
        var videoTrack = new MediaStreamTrack(videoFormat, MediaStreamStatusEnum.SendOnly);
        pc.addTrack(videoTrack);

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
            if (state == RTCPeerConnectionState.connected)
            {
                var streamer = new FfmpegVp8Streamer(_logger, (duration, payload) =>
                {
                    SendVideoRtp(sessionId, duration, payload);
                }, fps: 30);

                if (streamer.Start())
                {
                    _ffmpegStreamers[sessionId] = streamer;
                }
                else
                {
                    streamer.Dispose();
                }
            }
            else if (state is RTCPeerConnectionState.failed or RTCPeerConnectionState.closed)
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

    public bool IsFfmpegStreaming(Guid sessionId)
        => _ffmpegStreamers.TryGetValue(sessionId, out var s) && s.IsRunning;

    public bool IsVideoChannelOpen(Guid sessionId)
        => _videoChannels.TryGetValue(sessionId, out var ch) && ch.readyState == RTCDataChannelState.open;

    private const ulong MaxBufferedBytes = 256 * 1024; // 256 KB — evita o efeito de "onda" no SCTP

    public bool TrySendVideoFrame(Guid sessionId, byte[] jpegBytes)
    {
        if (!_videoChannels.TryGetValue(sessionId, out var ch) || ch.readyState != RTCDataChannelState.open)
            return false;

        // Backpressure oficial WebRTC: se o buffer SCTP já passou de 256 KB,
        // descarta este quadro na hora (retornando true para NÃO cair no relay da VPS EUA).
        if (ch.bufferedAmount > MaxBufferedBytes)
            return true;

        try
        {
            ch.send(jpegBytes);
            return true;
        }
        catch
        {
            return false;
        }
    }

    public bool TrySendVideoFrameAsVp8(Guid sessionId, byte[] jpegBytes, int targetFps = 30)
    {
        if (!_peers.TryGetValue(sessionId, out var pc) || pc.connectionState != RTCPeerConnectionState.connected)
            return false;

        try
        {
            var encLock = _vp8Locks.GetOrAdd(sessionId, _ => new object());
            lock (encLock)
            {
                var encoder = _vp8Encoders.GetOrAdd(sessionId, _ => new VpxVideoEncoder());
                using var ms = new MemoryStream(jpegBytes);
                using var bmp = new Bitmap(ms);
                // Reduz para no máximo 1280px de largura para acelerar o encoder VP8 em CPU (~2,6x menos pixels que 2048x864)
                const int MaxVp8Width = 1280;
                int width = bmp.Width;
                int height = bmp.Height;
                if (width > MaxVp8Width)
                {
                    height = (int)Math.Round(height * (MaxVp8Width / (double)width));
                    width = MaxVp8Width;
                }
                width &= ~1;
                height &= ~1;
                if (width < 16 || height < 16)
                    return false;

                var rect = new Rectangle(0, 0, width, height);
                Bitmap? workBmp = null;
                try
                {
                    if (bmp.PixelFormat != PixelFormat.Format24bppRgb || bmp.Width != width || bmp.Height != height)
                    {
                        workBmp = new Bitmap(width, height, PixelFormat.Format24bppRgb);
                        using var g = Graphics.FromImage(workBmp);
                        g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.NearestNeighbor;
                        g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighSpeed;
                        g.CompositingQuality = System.Drawing.Drawing2D.CompositingQuality.HighSpeed;
                        g.DrawImage(bmp, 0, 0, width, height);
                    }
                    var target = workBmp ?? bmp;
                    var data = target.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
                    try
                    {
                        int stride = Math.Abs(data.Stride);
                        byte[] bgr = new byte[width * height * 3];
                        if (stride == width * 3)
                        {
                            Marshal.Copy(data.Scan0, bgr, 0, bgr.Length);
                        }
                        else
                        {
                            for (int y = 0; y < height; y++)
                            {
                                Marshal.Copy(IntPtr.Add(data.Scan0, y * data.Stride), bgr, y * width * 3, width * 3);
                            }
                        }

                        var frameCount = _vp8FrameCounts.AddOrUpdate(sessionId, 1, (_, c) => c + 1);
                        if (frameCount == 1 || frameCount % 60 == 0)
                        {
                            encoder.ForceKeyFrame();
                        }

                        var encoded = encoder.EncodeVideo(width, height, bgr, VideoPixelFormatsEnum.Bgr, VideoCodecsEnum.VP8);
                        if (encoded is null || encoded.Length == 0)
                            return false;

                        uint durationRtpUnits = (uint)(90000 / Math.Clamp(targetFps, 1, 60));
                        pc.SendVideo(durationRtpUnits, encoded);
                        return true;
                    }
                    finally
                    {
                        target.UnlockBits(data);
                    }
                }
                finally
                {
                    workBmp?.Dispose();
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Falha ao codificar/enviar VP8 RTP na sessão {SessionId}; usando fallback JPEG.", sessionId);
            return false;
        }
    }

    public void SendVideoRtp(Guid sessionId, uint durationRtpUnits, byte[] encodedFrame)
    {
        if (!_peers.TryGetValue(sessionId, out var pc)) return;
        try
        {
            pc.SendVideo(durationRtpUnits, encodedFrame);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Erro ao enviar frame VP8 RTP na sessão {SessionId}.", sessionId);
        }
    }

    public void CloseSession(Guid sessionId)
    {
        _videoChannels.TryRemove(sessionId, out _);
        _vp8Locks.TryRemove(sessionId, out _);
        _vp8FrameCounts.TryRemove(sessionId, out _);
        if (_ffmpegStreamers.TryRemove(sessionId, out var ffmpeg))
        {
            try
            {
                ffmpeg.Dispose();
            }
            catch
            {
                // ignora
            }
        }
        if (_vp8Encoders.TryRemove(sessionId, out var encoder))
        {
            try
            {
                encoder.Dispose();
            }
            catch
            {
                // ignora
            }
        }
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
