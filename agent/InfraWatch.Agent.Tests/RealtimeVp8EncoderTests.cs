using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.Versioning;
using InfraWatch.Agent.Remote;
using InfraWatch.Agent.Remote.Capture;
using InfraWatch.Agent.Remote.Encoding;
using InfraWatch.Contracts.Remote;
using Microsoft.Extensions.Logging.Abstractions;
using SIPSorcery.Net;
using SIPSorceryMedia.Abstractions;
using Xunit;
using Xunit.Abstractions;

namespace InfraWatch.Agent.Tests;

[SupportedOSPlatform("windows")]
public sealed class RealtimeVp8EncoderTests
{
    private readonly ITestOutputHelper _output;

    public RealtimeVp8EncoderTests(ITestOutputHelper output)
    {
        _output = output;
    }

    [Fact]
    public void RtcpFeedbackFilter_IgnoresTwccNackAndRemb_OnlyTriggersOnPliOrFir_WithThrottle()
    {
        var twcc = new RTCPFeedback(1, 2, RTCPFeedbackTypesEnum.TWCC);
        var nack = new RTCPFeedback(1, 2, RTCPFeedbackTypesEnum.NACK, sequenceNo: 100, bitMask: 0);
        var remb = new RTCPFeedback(1, 2, PSFBFeedbackTypesEnum.AFB);
        var pli = new RTCPFeedback(1, 2, PSFBFeedbackTypesEnum.PLI);
        var fir = new RTCPFeedback(1, 2, PSFBFeedbackTypesEnum.FIR);

        Assert.False(WebRtcPeerManager.ShouldRequestKeyFrameForFeedback(null));
        Assert.False(WebRtcPeerManager.ShouldRequestKeyFrameForFeedback(twcc));
        Assert.False(WebRtcPeerManager.ShouldRequestKeyFrameForFeedback(nack));
        Assert.False(WebRtcPeerManager.ShouldRequestKeyFrameForFeedback(remb));
        Assert.True(WebRtcPeerManager.ShouldRequestKeyFrameForFeedback(pli));
        Assert.True(WebRtcPeerManager.ShouldRequestKeyFrameForFeedback(fir));

        var manager = new WebRtcPeerManager(NullLogger<WebRtcPeerManager>.Instance, _ => Task.CompletedTask, _ => { });
        var sessionId = Guid.NewGuid();
        Assert.True(manager.RequestKeyFrameThrottled(sessionId, minIntervalMs: 600));
        Assert.False(manager.RequestKeyFrameThrottled(sessionId, minIntervalMs: 600));
    }

    [Fact]
    public void Encode30Consecutive720pFrames_AllNonEmpty_FirstIsKeyFrame_PFramesSmaller_Under25MsAvg()
    {
        const int width = 1280;
        const int height = 720;
        const int stride = width * 4;
        const int frameCount = 30;
        const int targetKbps = 2500;

        var bgra = CreateSyntheticDesktopBgra(width, height, stride);

        using var encoder = new RealtimeVp8ScreenEncoder();

        // Warmup de JIT em instância separada para medir tempo real de regime sem distorcer o frame #1 da sequência testada
        using (var warmupEncoder = new RealtimeVp8ScreenEncoder())
        {
            var warmupBytes = warmupEncoder.EncodeBgra(bgra, stride, width, height, targetKbps, forceKeyFrame: false, out var warmupKf);
            Assert.NotEmpty(warmupBytes);
            Assert.True(warmupKf);
        }

        var frameSizes = new int[frameCount];
        var keyFrameFlags = new bool[frameCount];

        var sw = Stopwatch.StartNew();
        for (var i = 0; i < frameCount; i++)
        {
            // Simula movimento suave de janela/cursor entre frames (típico de acesso remoto)
            AnimateCursorPatch(bgra, width, height, stride, frameIndex: i);

            var payload = encoder.EncodeBgra(
                bgra,
                stride,
                width,
                height,
                targetKbps,
                forceKeyFrame: false,
                out var isKeyFrame);

            Assert.NotNull(payload);
            Assert.NotEmpty(payload);

            frameSizes[i] = payload.Length;
            keyFrameFlags[i] = isKeyFrame;

            if (i == 0)
            {
                AssertVp8KeyFrameHeader(payload, width, height);
            }
            else
            {
                // Bit 0 do frame tag RFC 6386: 0 = keyframe, 1 = interframe (P-frame)
                Assert.Equal(1, payload[0] & 0x01);
            }
        }
        sw.Stop();

        var totalMs = sw.Elapsed.TotalMilliseconds;
        var avgMsPerFrame = totalMs / frameCount;
        var keyFrameSize = frameSizes[0];
        var avgPFrameSize = frameSizes.Skip(1).Average();

        _output.WriteLine(
            $"[VP8 1280x720 Benchmark] {frameCount} frames encoded (30/30 non-empty): " +
            $"avg={avgMsPerFrame:F2} ms/frame ({1000.0 / avgMsPerFrame:F1} FPS cap), total={totalMs:F1} ms, " +
            $"keyFrame={keyFrameSize} bytes, avgPFrame={avgPFrameSize:F0} bytes");

        Assert.True(keyFrameFlags[0], "O frame #1 deve ser obrigatoriamente um keyframe VP8.");
        Assert.All(keyFrameFlags.Skip(1), isKf => Assert.False(isKf));
        Assert.True(
            avgPFrameSize < keyFrameSize * 0.5,
            $"P-frames ({avgPFrameSize:F0} B) deveriam ser muito menores que o KeyFrame ({keyFrameSize} B).");
        Assert.True(
            avgMsPerFrame < 25.0,
            $"Tempo médio por frame ({avgMsPerFrame:F2} ms) excedeu o limite de 25 ms.");
    }

    [Fact]
    public void ForceKeyFrameMidSequence_GeneratesKeyFrameImmediately()
    {
        const int width = 1280;
        const int height = 720;
        const int stride = width * 4;

        var bgra = CreateSyntheticDesktopBgra(width, height, stride);
        using var encoder = new RealtimeVp8ScreenEncoder();

        for (var i = 0; i < 10; i++)
        {
            AnimateCursorPatch(bgra, width, height, stride, i);
            var forceKf = i == 5;

            var payload = encoder.EncodeBgra(
                bgra,
                stride,
                width,
                height,
                targetKbps: 2200,
                forceKeyFrame: forceKf,
                out var isKeyFrame);

            Assert.NotEmpty(payload);

            if (i is 0 or 5)
            {
                Assert.True(isKeyFrame, $"Frame #{i} deveria ser keyframe.");
                AssertVp8KeyFrameHeader(payload, width, height);
            }
            else
            {
                Assert.False(isKeyFrame, $"Frame #{i} deveria ser P-frame.");
                Assert.Equal(1, payload[0] & 0x01);
            }
        }
    }

    [Fact]
    public void DynamicResolutionChange_AndBitrateUpdate_AndNegativePaddedStride_SucceedWithoutCrash()
    {
        using var encoder = new RealtimeVp8ScreenEncoder();

        // Fase 1: 1280x720 com padding de stride (+32 bytes por linha)
        const int w1 = 1280;
        const int h1 = 720;
        const int paddedStride1 = w1 * 4 + 32;
        var bgra1 = CreateSyntheticDesktopBgra(w1, h1, paddedStride1);

        for (var i = 0; i < 5; i++)
        {
            AnimateCursorPatch(bgra1, w1, h1, paddedStride1, i);
            var targetKbps = i >= 3 ? 3400 : 2000; // > 15% de mudança no frame 3 exercita VpxCodecEncConfigSet
            var payload = encoder.EncodeBgra(bgra1, paddedStride1, w1, h1, targetKbps, forceKeyFrame: false, out var isKf);
            Assert.NotEmpty(payload);

            if (i == 0)
            {
                Assert.True(isKf);
                AssertVp8KeyFrameHeader(payload, w1, h1);
            }
        }

        Assert.Equal(w1, encoder.CurrentWidth);
        Assert.Equal(h1, encoder.CurrentHeight);
        Assert.Equal(3400u, encoder.CurrentBitrateKbps);

        // Fase 2: mudança dinâmica para 1024x576 com stride negativo (bottom-up DIB)
        const int w2 = 1024;
        const int h2 = 576;
        const int absStride2 = w2 * 4 + 16;
        var bgra2 = CreateSyntheticDesktopBgra(w2, h2, absStride2);

        for (var i = 0; i < 5; i++)
        {
            AnimateCursorPatch(bgra2, w2, h2, absStride2, i);
            var payload = encoder.EncodeBgra(bgra2, -absStride2, w2, h2, targetKbps: 1800, forceKeyFrame: false, out var isKf);
            Assert.NotEmpty(payload);

            if (i == 0)
            {
                Assert.True(isKf, "O primeiro frame após troca de resolução deve ser um keyframe.");
                AssertVp8KeyFrameHeader(payload, w2, h2);
            }
            else
            {
                Assert.False(isKf);
            }
        }

        Assert.Equal(w2, encoder.CurrentWidth);
        Assert.Equal(h2, encoder.CurrentHeight);
    }

    [Fact]
    public void WindowsScreenCapture_CaptureVp8Frame_CapturesAndEncodesLiveDesktopDirectly()
    {
        using var capture = new WindowsScreenCapture();
        var monitors = capture.GetMonitors();
        Assert.NotEmpty(monitors);

        SIPSorcery.LogFactory.Set(new XunitLoggerFactory(_output));
        var sessionId = Guid.NewGuid();
        var settings = new RemoteStreamSettingsDto(Quality: 70, MaxFps: 30, ScalePercent: 75, MonitorIndex: 0);

        var first = capture.CaptureVp8Frame(sessionId, settings, forceKeyFrame: true);
        Assert.True(first.Success, first.ErrorMessage ?? "CaptureVp8Frame falhou.");
        Assert.False(first.SkippedUnchanged);
        Assert.True(first.IsKeyFrame);
        Assert.NotNull(first.Vp8Payload);
        Assert.NotEmpty(first.Vp8Payload!);
        Assert.Equal(0, first.Width & 1);
        Assert.Equal(0, first.Height & 1);
        AssertVp8KeyFrameHeader(first.Vp8Payload!, first.Width, first.Height);

        _output.WriteLine(
            $"[Live CaptureVp8Frame] {first.Width}x{first.Height} KeyFrame={first.Vp8Payload!.Length} bytes");
    }

    [Fact]
    public async Task WebRtcPeerManager_BuffersEarlyCandidates_SendsAnswerFirst_AndDeliversVp8OverSrtpLoopback()
    {
        SIPSorcery.LogFactory.Set(new XunitLoggerFactory(_output));
        var sessionId = Guid.NewGuid();
        var agentSignals = new List<WebRtcSignalDto>();
        var signalLock = new object();

        var browserConfig = new RTCConfiguration
        {
            X_UseRtpFeedbackProfile = true,
            X_BindAddress = System.Net.IPAddress.Loopback
        };
        using var browserPc = new RTCPeerConnection(browserConfig);
        var recvTrack = new MediaStreamTrack(
            new VideoFormat(VideoCodecsEnum.VP8, 96, 90000),
            MediaStreamStatusEnum.RecvOnly);
        browserPc.addTrack(recvTrack);
        _ = await browserPc.createDataChannel("infrawatch-input");

        var browserLocalCandidates = new ConcurrentQueue<RTCIceCandidate>();
        browserPc.onicecandidate += cand =>
        {
            if (cand is not null && !string.IsNullOrWhiteSpace(cand.candidate))
            {
                browserLocalCandidates.Enqueue(cand);
            }
        };

        var receivedFrameTcs = new TaskCompletionSource<byte[]>(TaskCreationOptions.RunContinuationsAsynchronously);
        browserPc.OnVideoFrameReceived += (_, _, frameBytes, format) =>
        {
            if (format.Codec == VideoCodecsEnum.VP8 && frameBytes is { Length: > 0 })
            {
                receivedFrameTcs.TrySetResult(frameBytes);
            }
        };

        browserPc.oniceconnectionstatechange += s => _output.WriteLine($"[BrowserPC] iceConnectionState={s}");
        browserPc.onconnectionstatechange += s => _output.WriteLine($"[BrowserPC] connectionState={s}");

        await using var manager = new WebRtcPeerManager(
            new XunitLogger<WebRtcPeerManager>(_output),
            signal =>
            {
                lock (signalLock)
                {
                    agentSignals.Add(signal);
                }

                if (signal.Type == "answer" && !string.IsNullOrWhiteSpace(signal.Sdp))
                {
                    var ansRes = browserPc.setRemoteDescription(new RTCSessionDescriptionInit
                    {
                        type = RTCSdpType.answer,
                        sdp = signal.Sdp
                    });
                    Assert.Equal(SetDescriptionResultEnum.OK, ansRes);
                }
                else if (signal.Type == "candidate" && !string.IsNullOrWhiteSpace(signal.Candidate))
                {
                    browserPc.addIceCandidate(new RTCIceCandidateInit
                    {
                        candidate = signal.Candidate,
                        sdpMid = signal.SdpMid,
                        sdpMLineIndex = (ushort)(signal.SdpMLineIndex ?? 0)
                    });
                }

                return Task.CompletedTask;
            },
            _ => { },
            bindAddress: System.Net.IPAddress.Loopback);

        var offer = browserPc.createOffer();
        await browserPc.setLocalDescription(offer);

        // Aguarda brevemente coleta de candidato host local do browser e envia ANTES do offer (simulando corrida real)
        await Task.Delay(100);
        var earlyCount = 0;
        while (browserLocalCandidates.TryDequeue(out var earlyCand))
        {
            earlyCount++;
            await manager.HandleSignalAsync(new WebRtcSignalDto(
                SessionId: sessionId,
                Type: "candidate",
                Candidate: earlyCand.candidate,
                SdpMid: earlyCand.sdpMid,
                SdpMLineIndex: earlyCand.sdpMLineIndex));
        }

        await manager.HandleSignalAsync(
            new WebRtcSignalDto(SessionId: sessionId, Type: "offer", Sdp: offer.sdp),
            Array.Empty<WebRtcIceServerDto>());

        // Drena eventuais candidatos tardios do browser
        while (browserLocalCandidates.TryDequeue(out var lateCand))
        {
            await manager.HandleSignalAsync(new WebRtcSignalDto(
                SessionId: sessionId,
                Type: "candidate",
                Candidate: lateCand.candidate,
                SdpMid: lateCand.sdpMid,
                SdpMLineIndex: lateCand.sdpMLineIndex));
        }

        lock (signalLock)
        {
            Assert.NotEmpty(agentSignals);
            Assert.Equal("answer", agentSignals[0].Type);
        }

        // Aguarda estabelecimento DTLS-SRTP via candidatos host LAN (que chegavam antes do offer!)
        var deadline = Stopwatch.StartNew();
        while (!manager.IsRtpVideoReady(sessionId) && deadline.Elapsed < TimeSpan.FromSeconds(8))
        {
            while (browserLocalCandidates.TryDequeue(out var extraCand))
            {
                await manager.HandleSignalAsync(new WebRtcSignalDto(
                    SessionId: sessionId,
                    Type: "candidate",
                    Candidate: extraCand.candidate,
                    SdpMid: extraCand.sdpMid,
                    SdpMLineIndex: extraCand.sdpMLineIndex));
            }

            await Task.Delay(50);
        }

        Assert.True(manager.IsRtpVideoReady(sessionId), $"Sessão RTP VP8 não conectou em loopback (earlyCandidates={earlyCount}).");
        Assert.True(manager.ConsumeKeyFrameRequest(sessionId), "Frame #1 da sessão RTP deve solicitar keyframe.");

        const int width = 640;
        const int height = 360;
        var bgra = CreateSyntheticDesktopBgra(width, height, width * 4);
        using var encoder = new RealtimeVp8ScreenEncoder();
        var vp8Bytes = encoder.EncodeBgra(bgra, width * 4, width, height, 1500, forceKeyFrame: true, out var isKf);
        Assert.True(isKf);

        var sent = manager.TrySendVp8Rtp(sessionId, 3000, vp8Bytes);
        Assert.True(sent);

        var receivedVp8 = await receivedFrameTcs.Task.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Equal(vp8Bytes.Length, receivedVp8.Length);
        AssertVp8KeyFrameHeader(receivedVp8, width, height);

        _output.WriteLine(
            $"[WebRTC SRTP Loopback] Connected with {earlyCount} pre-offer host candidates; " +
            $"transmitted & reconstructed VP8 KeyFrame ({receivedVp8.Length} bytes) over DTLS-SRTP/UDP!");
    }

    private static void AssertVp8KeyFrameHeader(byte[] payload, int expectedWidth, int expectedHeight)
    {
        Assert.True(payload.Length >= 10, "Keyframe VP8 deve ter ao menos 10 bytes de cabeçalho RFC 6386.");
        // Bit 0 == 0 indica KeyFrame no frame tag de 3 bytes do VP8
        Assert.Equal(0, payload[0] & 0x01);
        // Start code mágico VP8 RFC 6386 Section 9.1: 0x9D 0x01 0x2A
        Assert.Equal(0x9D, payload[3]);
        Assert.Equal(0x01, payload[4]);
        Assert.Equal(0x2A, payload[5]);

        var encodedWidth = BinaryPrimitives.ReadUInt16LittleEndian(payload.AsSpan(6, 2)) & 0x3FFF;
        var encodedHeight = BinaryPrimitives.ReadUInt16LittleEndian(payload.AsSpan(8, 2)) & 0x3FFF;
        Assert.Equal(expectedWidth, encodedWidth);
        Assert.Equal(expectedHeight, encodedHeight);
    }

    private static byte[] CreateSyntheticDesktopBgra(int width, int height, int absStride)
    {
        var buffer = new byte[height * absStride];

        for (var y = 0; y < height; y++)
        {
            var rowOffset = y * absStride;
            var isTaskbar = y >= height - 48;

            for (var x = 0; x < width; x++)
            {
                var idx = rowOffset + x * 4;
                if (isTaskbar)
                {
                    buffer[idx] = 32;
                    buffer[idx + 1] = 28;
                    buffer[idx + 2] = 24;
                    buffer[idx + 3] = 255;
                }
                else if (x is >= 120 and < 920 && y is >= 80 and < 580)
                {
                    // Janela clara simulando editor/aplicação empresarial com linhas de texto
                    var isTextLine = (y % 20) is >= 6 and <= 8 && (x % 9) != 0 && x is >= 160 and < 860;
                    var val = isTextLine ? (byte)40 : (byte)245;
                    buffer[idx] = val;
                    buffer[idx + 1] = val;
                    buffer[idx + 2] = val;
                    buffer[idx + 3] = 255;
                }
                else
                {
                    // Papel de parede gradiente
                    buffer[idx] = (byte)(80 + (y * 100) / height);
                    buffer[idx + 1] = (byte)(45 + (x * 70) / width);
                    buffer[idx + 2] = 25;
                    buffer[idx + 3] = 255;
                }
            }
        }

        return buffer;
    }

    private static void AnimateCursorPatch(byte[] buffer, int width, int height, int absStride, int frameIndex)
    {
        var boxX = 160 + ((frameIndex * 24) % Math.Max(1, width - 320));
        var boxY = 120 + ((frameIndex * 12) % Math.Max(1, height - 240));

        for (var dy = 0; dy < 32 && boxY + dy < height; dy++)
        {
            var rowOffset = (boxY + dy) * absStride;
            for (var dx = 0; dx < 48 && boxX + dx < width; dx++)
            {
                var idx = rowOffset + (boxX + dx) * 4;
                buffer[idx] = (byte)((frameIndex * 37) & 0xFF);
                buffer[idx + 1] = 180;
                buffer[idx + 2] = 240;
                buffer[idx + 3] = 255;
            }
        }
    }

    private sealed class XunitLoggerFactory : Microsoft.Extensions.Logging.ILoggerFactory
    {
        private readonly ITestOutputHelper _output;
        public XunitLoggerFactory(ITestOutputHelper output) => _output = output;
        public void AddProvider(Microsoft.Extensions.Logging.ILoggerProvider provider) { }
        public Microsoft.Extensions.Logging.ILogger CreateLogger(string categoryName) => new XunitCategoryLogger(_output, categoryName);
        public void Dispose() { }
    }

    private sealed class XunitCategoryLogger : Microsoft.Extensions.Logging.ILogger
    {
        private readonly ITestOutputHelper _output;
        private readonly string _category;
        public XunitCategoryLogger(ITestOutputHelper output, string category) { _output = output; _category = category; }
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(Microsoft.Extensions.Logging.LogLevel logLevel) => logLevel >= Microsoft.Extensions.Logging.LogLevel.Debug;
        public void Log<TState>(Microsoft.Extensions.Logging.LogLevel logLevel, Microsoft.Extensions.Logging.EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            try { _output.WriteLine($"[{_category}][{logLevel}] {formatter(state, exception)}"); } catch { }
        }
    }

    private sealed class XunitLogger<T> : Microsoft.Extensions.Logging.ILogger<T>
    {
        private readonly ITestOutputHelper _output;

        public XunitLogger(ITestOutputHelper output) => _output = output;

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(Microsoft.Extensions.Logging.LogLevel logLevel) => true;

        public void Log<TState>(
            Microsoft.Extensions.Logging.LogLevel logLevel,
            Microsoft.Extensions.Logging.EventId eventId,
            TState state,
            Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            try
            {
                _output.WriteLine($"[{typeof(T).Name}][{logLevel}] {formatter(state, exception)}");
            }
            catch
            {
                // Ignora se o teste já encerrou
            }
        }
    }
}
