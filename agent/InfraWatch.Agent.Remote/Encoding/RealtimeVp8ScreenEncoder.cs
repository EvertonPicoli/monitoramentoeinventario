using System.Diagnostics;
using System.Runtime.InteropServices;
using vpxmd;

namespace InfraWatch.Agent.Remote.Encoding;

/// <summary>
/// Encoder VP8 realtime de baixíssima latência direto sobre libvpx (vpxmd / SIPSorceryMedia.Encoders),
/// configurado com perfil equivalente ao Chromium WebRTC (vp8_impl.cc) e Chrome Remote Desktop para captura de tela.
/// Thread-safe, zero alocação intermediária na conversão BGRA32 -> I420 e PTS 90kHz estritamente monotônico.
/// </summary>
public sealed unsafe class RealtimeVp8ScreenEncoder : IDisposable
{
    public const int VPX_ENCODER_ABI_VERSION = 23;
    public const uint VPX_DL_REALTIME = 1;
    public const int VPX_EFLAG_FORCE_KF = 1;
    public const uint VPX_FRAME_IS_KEY = 0x1;

    private const int MinDimension = 16;
    private const int MinBitrateKbps = 400;
    private const int MaxBitrateKbps = 10000;
    private const long MinPtsDelta90kHz = 900;     // 10 ms (máx 100 FPS no domínio PTS)
    private const long MaxPtsDuration90kHz = 45000; // 500 ms
    private const uint DefaultInitialDuration90kHz = 3000; // ~33.3 ms (30 FPS)

    private readonly object _syncLock = new();

    private VpxCodecCtx? _ctx;
    private VpxCodecEncCfg? _cfg;
    private VpxImage? _img;
    private bool _isCtxInitialized;
    private bool _isImgAllocated;

    private int _width;
    private int _height;
    private uint _currentBitrateKbps;

    private nint _planeY;
    private nint _planeU;
    private nint _planeV;
    private int _strideY;
    private int _strideU;
    private int _strideV;

    private long _startTimestampTicks;
    private long _lastPts = -1;
    private bool _disposed;

    public int CurrentWidth
    {
        get
        {
            lock (_syncLock)
            {
                return _width;
            }
        }
    }

    public int CurrentHeight
    {
        get
        {
            lock (_syncLock)
            {
                return _height;
            }
        }
    }

    public uint CurrentBitrateKbps
    {
        get
        {
            lock (_syncLock)
            {
                return _currentBitrateKbps;
            }
        }
    }

    public byte[] EncodeBgra(
        ReadOnlySpan<byte> bgra,
        int bgraStride,
        int width,
        int height,
        int targetKbps,
        bool forceKeyFrame,
        out bool isKeyFrame)
    {
        isKeyFrame = false;

        var evenWidth = width & ~1;
        var evenHeight = height & ~1;
        if (evenWidth < MinDimension)
        {
            throw new ArgumentOutOfRangeException(nameof(width), width, $"A largura deve ser >= {MinDimension}.");
        }

        if (evenHeight < MinDimension)
        {
            throw new ArgumentOutOfRangeException(nameof(height), height, $"A altura deve ser >= {MinDimension}.");
        }

        var absStride = Math.Abs(bgraStride);
        var minRowBytes = evenWidth * 4;
        if (absStride < minRowBytes)
        {
            throw new ArgumentOutOfRangeException(nameof(bgraStride), bgraStride, $"O stride absoluto ({absStride}) deve ser >= {minRowBytes}.");
        }

        var requiredBytes = (long)(evenHeight - 1) * absStride + minRowBytes;
        if (bgra.Length < requiredBytes)
        {
            throw new ArgumentException($"Buffer BGRA ({bgra.Length} bytes) menor que o necessário ({requiredBytes} bytes).", nameof(bgra));
        }

        fixed (byte* pBgra = bgra)
        {
            var scan0 = bgraStride >= 0
                ? (nint)pBgra
                : (nint)(pBgra + (long)(evenHeight - 1) * absStride);

            return EncodeBgra(scan0, bgraStride, evenWidth, evenHeight, targetKbps, forceKeyFrame, out isKeyFrame);
        }
    }

    public byte[] EncodeBgra(
        nint bgraScan0,
        int bgraStride,
        int width,
        int height,
        int targetKbps,
        bool forceKeyFrame,
        out bool isKeyFrame)
    {
        isKeyFrame = false;

        if (bgraScan0 == nint.Zero)
        {
            throw new ArgumentNullException(nameof(bgraScan0));
        }

        var evenWidth = width & ~1;
        var evenHeight = height & ~1;
        if (evenWidth < MinDimension)
        {
            throw new ArgumentOutOfRangeException(nameof(width), width, $"A largura deve ser >= {MinDimension}.");
        }

        if (evenHeight < MinDimension)
        {
            throw new ArgumentOutOfRangeException(nameof(height), height, $"A altura deve ser >= {MinDimension}.");
        }

        var absStride = Math.Abs(bgraStride);
        if (absStride < evenWidth * 4)
        {
            throw new ArgumentOutOfRangeException(nameof(bgraStride), bgraStride, $"O stride absoluto ({absStride}) deve ser >= {evenWidth * 4}.");
        }

        var clampedKbps = (uint)Math.Clamp(targetKbps, MinBitrateKbps, MaxBitrateKbps);

        lock (_syncLock)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);

            if (!_isCtxInitialized || _width != evenWidth || _height != evenHeight)
            {
                DestroyEncoderLocked();
                InitializeEncoderLocked(evenWidth, evenHeight, clampedKbps);
            }
            else if (_currentBitrateKbps > 0 &&
                     Math.Abs((int)clampedKbps - (int)_currentBitrateKbps) > _currentBitrateKbps * 0.15)
            {
                _cfg!.RcTargetBitrate = clampedKbps;
                var setErr = vpx_encoder.VpxCodecEncConfigSet(_ctx!, _cfg);
                if (setErr == VpxCodecErrT.VPX_CODEC_OK)
                {
                    _currentBitrateKbps = clampedKbps;
                }
            }

            ConvertBgra32ToI420Planes(
                (byte*)bgraScan0,
                bgraStride,
                evenWidth,
                evenHeight,
                (byte*)_planeY,
                _strideY,
                (byte*)_planeU,
                _strideU,
                (byte*)_planeV,
                _strideV);

            long pts;
            uint duration;
            var nowTicks = Stopwatch.GetTimestamp();

            if (_lastPts < 0)
            {
                _startTimestampTicks = nowTicks;
                pts = 0;
                duration = DefaultInitialDuration90kHz;
                _lastPts = 0;
            }
            else
            {
                var rawPts = (long)((nowTicks - _startTimestampTicks) * 90000.0 / Stopwatch.Frequency);
                pts = Math.Max(rawPts, _lastPts + MinPtsDelta90kHz);
                duration = (uint)Math.Clamp(pts - _lastPts, MinPtsDelta90kHz, MaxPtsDuration90kHz);
                _lastPts = pts;
            }

            var flags = forceKeyFrame ? VPX_EFLAG_FORCE_KF : 0;
            var encodeErr = vpx_encoder.VpxCodecEncode(_ctx!, _img!, pts, duration, flags, VPX_DL_REALTIME);
            if (encodeErr != VpxCodecErrT.VPX_CODEC_OK)
            {
                var detail = vpx_codec.VpxCodecErrToString(encodeErr);
                throw new InvalidOperationException($"Falha em VpxCodecEncode: {encodeErr} ({detail}).");
            }

            byte[]? singlePacket = null;
            MemoryStream? multiPacketStream = null;
            void* iter = null;

            VpxCodecCxPkt? pkt;
            while ((pkt = vpx_encoder.VpxCodecGetCxData(_ctx!, &iter)) is not null)
            {
                using (pkt)
                {
                    if (pkt.Kind != VpxCodecCxPktKind.VPX_CODEC_CX_FRAME_PKT)
                    {
                        continue;
                    }

                    using var frame = pkt.data.frame;
                    var frameSize = (int)frame.Sz;
                    if (frameSize <= 0 || frame.Buf == nint.Zero)
                    {
                        continue;
                    }

                    if ((frame.Flags & VPX_FRAME_IS_KEY) != 0)
                    {
                        isKeyFrame = true;
                    }

                    if (singlePacket is null && multiPacketStream is null)
                    {
                        singlePacket = new byte[frameSize];
                        Marshal.Copy(frame.Buf, singlePacket, 0, frameSize);
                    }
                    else
                    {
                        if (multiPacketStream is null)
                        {
                            multiPacketStream = new MemoryStream(capacity: (singlePacket?.Length ?? 0) + frameSize);
                            if (singlePacket is not null)
                            {
                                multiPacketStream.Write(singlePacket, 0, singlePacket.Length);
                                singlePacket = null;
                            }
                        }

                        var chunk = new byte[frameSize];
                        Marshal.Copy(frame.Buf, chunk, 0, frameSize);
                        multiPacketStream.Write(chunk, 0, chunk.Length);
                    }
                }
            }

            if (multiPacketStream is not null)
            {
                using (multiPacketStream)
                {
                    return multiPacketStream.ToArray();
                }
            }

            return singlePacket ?? Array.Empty<byte>();
        }
    }

    public void Dispose()
    {
        lock (_syncLock)
        {
            if (_disposed)
            {
                return;
            }

            _disposed = true;
            DestroyEncoderLocked();
        }
    }

    private void InitializeEncoderLocked(int width, int height, uint targetKbps)
    {
        var cfg = new VpxCodecEncCfg();
        VpxCodecCtx? ctx = null;
        VpxImage? imgHolder = null;
        var ctxInitialized = false;
        var imgAllocated = false;

        try
        {
            var iface = vp8cx.VpxCodecVp8Cx();
            var cfgErr = vpx_encoder.VpxCodecEncConfigDefault(iface, cfg, 0);
            if (cfgErr != VpxCodecErrT.VPX_CODEC_OK)
            {
                throw new InvalidOperationException($"Falha em VpxCodecEncConfigDefault: {cfgErr} ({vpx_codec.VpxCodecErrToString(cfgErr)}).");
            }

            // Importante: todas as propriedades precisam ser configuradas DEPOIS de VpxCodecEncConfigDefault
            cfg.GW = (uint)width;
            cfg.GH = (uint)height;
            using (var timebase = new VpxRational { Num = 1, Den = 90000 })
            {
                cfg.GTimebase = timebase;
            }

            cfg.RcTargetBitrate = targetKbps;
            cfg.RcEndUsage = VpxRcMode.VPX_CBR;
            cfg.GPass = VpxEncPass.VPX_RC_ONE_PASS;
            cfg.GLagInFrames = 0;
            cfg.RcDropframeThresh = 0; // Nunca descartar frames internamente
            cfg.RcResizeAllowed = 0;
            cfg.RcMinQuantizer = 2;
            cfg.RcMaxQuantizer = 46;
            cfg.RcUndershootPct = 100;
            cfg.RcOvershootPct = 15;
            cfg.RcBufSz = 1000;
            cfg.RcBufInitialSz = 500;
            cfg.RcBufOptimalSz = 600;
            cfg.GErrorResilient = 1;
            cfg.GThreads = (uint)Math.Clamp(Environment.ProcessorCount / 2, 2, 8);
            cfg.KfMode = VpxKfMode.VPX_KF_AUTO;
            cfg.KfMaxDist = 300;

            ctx = new VpxCodecCtx();
            var initErr = vpx_encoder.VpxCodecEncInitVer(ctx, iface, cfg, 0, VPX_ENCODER_ABI_VERSION);
            if (initErr != VpxCodecErrT.VPX_CODEC_OK)
            {
                throw new InvalidOperationException($"Falha em VpxCodecEncInitVer: {initErr} ({vpx_codec.VpxCodecErrToString(initErr)}).");
            }

            ctxInitialized = true;

            // Controles estilo Chromium WebRTC (vp8_impl.cc) / Chrome Remote Desktop
            // Nota: vp8cx.VpxCodecControlVP8E_* no wrapper CppSharp referencia símbolos C++ inline inexistentes na DLL C;
            // invocamos diretamente o export C oficial 'vpx_codec_control_' de vpxmd.dll validando VPX_CODEC_OK.
            SetControlOrThrow(ctx, Vp8eEncControlId.VP8E_SET_CPUUSED, -8);
            SetControlOrThrow(ctx, Vp8eEncControlId.VP8E_SET_ENABLEAUTOALTREF, 0u);
            SetControlOrThrow(ctx, Vp8eEncControlId.VP8E_SET_SCREEN_CONTENT_MODE, 1u);
            SetControlOrThrow(ctx, Vp8eEncControlId.VP8E_SET_STATIC_THRESHOLD, 1u);
            SetControlOrThrow(ctx, Vp8eEncControlId.VP8E_SET_NOISE_SENSITIVITY, 0u);
            SetControlOrThrow(ctx, Vp8eEncControlId.VP8E_SET_TOKEN_PARTITIONS, 2);
            SetControlOrThrow(ctx, Vp8eEncControlId.VP8E_SET_MAX_INTRA_BITRATE_PCT, 300u);

            imgHolder = new VpxImage();
            var allocated = VpxImage.VpxImgAlloc(
                imgHolder,
                VpxImgFmt.VPX_IMG_FMT_I420,
                (uint)width,
                (uint)height,
                16u);

            if (allocated is null || imgHolder.PlaneY == nint.Zero)
            {
                throw new InvalidOperationException("Falha ao alocar buffer nativo I420 (VpxImgAlloc).");
            }

            imgAllocated = true;
            var strides = imgHolder.Stride;

            _cfg = cfg;
            _ctx = ctx;
            // Mantém referência forte a imgHolder (dona da struct nativa vpx_image_t no CppSharp) evitando GC prematuro
            _img = imgHolder;
            _isCtxInitialized = true;
            _isImgAllocated = true;

            _width = width;
            _height = height;
            _currentBitrateKbps = targetKbps;

            _planeY = imgHolder.PlaneY;
            _planeU = imgHolder.PlaneU;
            _planeV = imgHolder.PlaneV;
            _strideY = strides[0];
            _strideU = strides[1];
            _strideV = strides[2];

            _startTimestampTicks = 0;
            _lastPts = -1;
        }
        catch
        {
            if (imgHolder is not null)
            {
                if (imgAllocated)
                {
                    try { VpxImage.VpxImgFree(imgHolder); } catch { /* ignora em rollback */ }
                }

                imgHolder.Dispose();
            }

            if (ctx is not null)
            {
                if (ctxInitialized)
                {
                    try { vpx_codec.VpxCodecDestroy(ctx); } catch { /* ignora em rollback */ }
                }

                ctx.Dispose();
            }

            cfg.Dispose();
            throw;
        }
    }

    private void DestroyEncoderLocked()
    {
        if (_img is not null)
        {
            if (_isImgAllocated)
            {
                try
                {
                    VpxImage.VpxImgFree(_img);
                }
                catch
                {
                    // Ignora erro de cleanup nativo
                }

                _isImgAllocated = false;
            }

            _img.Dispose();
            _img = null;
        }

        _planeY = nint.Zero;
        _planeU = nint.Zero;
        _planeV = nint.Zero;
        _strideY = 0;
        _strideU = 0;
        _strideV = 0;

        if (_ctx is not null)
        {
            if (_isCtxInitialized)
            {
                try
                {
                    vpx_codec.VpxCodecDestroy(_ctx);
                }
                catch
                {
                    // Ignora erro de cleanup nativo
                }

                _isCtxInitialized = false;
            }

            _ctx.Dispose();
            _ctx = null;
        }

        if (_cfg is not null)
        {
            _cfg.Dispose();
            _cfg = null;
        }

        _width = 0;
        _height = 0;
        _currentBitrateKbps = 0;
        _startTimestampTicks = 0;
        _lastPts = -1;
    }

    /// <summary>
    /// Conversão rápida BGRA32 -> I420 (YUV 4:2:0 planar) em blocos 2x2 usando aritmética inteira BT.601
    /// diretamente nos planos nativos do VpxImage (zero alocação por frame e compatível com stride negativo/padding).
    /// </summary>
    private static void ConvertBgra32ToI420Planes(
        byte* bgraScan0,
        int bgraStride,
        int width,
        int height,
        byte* planeY,
        int strideY,
        byte* planeU,
        int strideU,
        byte* planeV,
        int strideV)
    {
        for (var y = 0; y < height; y += 2)
        {
            var srcRow0 = bgraScan0 + (long)y * bgraStride;
            var srcRow1 = srcRow0 + bgraStride;

            var dstY0 = planeY + (long)y * strideY;
            var dstY1 = dstY0 + strideY;

            var uvRow = y >> 1;
            var dstU = planeU + (long)uvRow * strideU;
            var dstV = planeV + (long)uvRow * strideV;

            var srcOffset = 0;
            var uvX = 0;

            for (var x = 0; x < width; x += 2, srcOffset += 8, uvX++)
            {
                int b00 = srcRow0[srcOffset];
                int g00 = srcRow0[srcOffset + 1];
                int r00 = srcRow0[srcOffset + 2];

                int b01 = srcRow0[srcOffset + 4];
                int g01 = srcRow0[srcOffset + 5];
                int r01 = srcRow0[srcOffset + 6];

                int b10 = srcRow1[srcOffset];
                int g10 = srcRow1[srcOffset + 1];
                int r10 = srcRow1[srcOffset + 2];

                int b11 = srcRow1[srcOffset + 4];
                int g11 = srcRow1[srcOffset + 5];
                int r11 = srcRow1[srcOffset + 6];

                dstY0[x] = (byte)(((66 * r00 + 129 * g00 + 25 * b00 + 128) >> 8) + 16);
                dstY0[x + 1] = (byte)(((66 * r01 + 129 * g01 + 25 * b01 + 128) >> 8) + 16);
                dstY1[x] = (byte)(((66 * r10 + 129 * g10 + 25 * b10 + 128) >> 8) + 16);
                dstY1[x + 1] = (byte)(((66 * r11 + 129 * g11 + 25 * b11 + 128) >> 8) + 16);

                var rAvg = (r00 + r01 + r10 + r11 + 2) >> 2;
                var gAvg = (g00 + g01 + g10 + g11 + 2) >> 2;
                var bAvg = (b00 + b01 + b10 + b11 + 2) >> 2;

                dstU[uvX] = (byte)(((-38 * rAvg - 74 * gAvg + 112 * bAvg + 128) >> 8) + 128);
                dstV[uvX] = (byte)(((112 * rAvg - 94 * gAvg - 18 * bAvg + 128) >> 8) + 128);
            }
        }
    }

    private static void SetControlOrThrow(VpxCodecCtx ctx, Vp8eEncControlId controlId, int value)
    {
        var err = VpxCodecControlInt(ctx.__Instance, (int)controlId, value);
        if (err != VpxCodecErrT.VPX_CODEC_OK)
        {
            throw new InvalidOperationException(
                $"Falha em vpx_codec_control_({controlId}, {value}): {err} ({vpx_codec.VpxCodecErrToString(err)}).");
        }
    }

    private static void SetControlOrThrow(VpxCodecCtx ctx, Vp8eEncControlId controlId, uint value)
    {
        var err = VpxCodecControlUInt(ctx.__Instance, (int)controlId, value);
        if (err != VpxCodecErrT.VPX_CODEC_OK)
        {
            throw new InvalidOperationException(
                $"Falha em vpx_codec_control_({controlId}, {value}): {err} ({vpx_codec.VpxCodecErrToString(err)}).");
        }
    }

    [DllImport("vpxmd", EntryPoint = "vpx_codec_control_", CallingConvention = CallingConvention.Cdecl)]
    private static extern VpxCodecErrT VpxCodecControlInt(nint ctx, int ctrlId, int data);

    [DllImport("vpxmd", EntryPoint = "vpx_codec_control_", CallingConvention = CallingConvention.Cdecl)]
    private static extern VpxCodecErrT VpxCodecControlUInt(nint ctx, int ctrlId, uint data);
}
