using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using InfraWatch.Agent.Remote.Encoding;
using InfraWatch.Contracts.Remote;

namespace InfraWatch.Agent.Remote.Capture;

public sealed record MonitorBounds(
    int Index,
    string DeviceName,
    int Left,
    int Top,
    int Width,
    int Height,
    bool IsPrimary
);

public sealed record VirtualScreenBounds(
    int Left,
    int Top,
    int Width,
    int Height
);

public sealed record ScreenCaptureResult(
    bool Success,
    RemoteFrameDto? Frame,
    string? ErrorMessage = null,
    bool SkippedUnchanged = false
);

public sealed record Vp8ScreenCaptureResult(
    bool Success,
    byte[]? Vp8Payload,
    int Width,
    int Height,
    int MonitorIndex,
    bool IsKeyFrame = false,
    string? ErrorMessage = null,
    bool SkippedUnchanged = false
);

[SupportedOSPlatform("windows")]
public sealed class WindowsScreenCapture : IDisposable
{
    private const uint MonitorInfoPrimaryFlag = 0x00000001;
    private const int SmXVirtualScreen = 76;
    private const int SmYVirtualScreen = 77;
    private const int SmCxVirtualScreen = 78;
    private const int SmCyVirtualScreen = 79;
    private const double KeepAliveIntervalSeconds = 1.5;
    private const double Vp8KeepAliveIntervalSeconds = 0.35;
    private const double MonitorCacheTtlSeconds = 2.0;

    private static readonly nint DpiAwarenessContextPerMonitorAwareV2 = new(-4);
    private static readonly Lazy<ImageCodecInfo?> JpegCodec = new(ResolveJpegCodec);
    private static int _dpiInitialized;

    private readonly object _captureLock = new();
    private readonly object _monitorCacheLock = new();

    // Buffers reutilizáveis por instância para eliminar pressão de GC a cada frame
    private Bitmap? _rawBitmap;
    private Graphics? _rawGraphics;
    private int _rawWidth;
    private int _rawHeight;

    private Bitmap? _scaledBitmap;
    private Graphics? _scaledGraphics;
    private int _scaledWidth;
    private int _scaledHeight;

    private MemoryStream? _jpegStream;
    private EncoderParameters? _encoderParams;
    private int _cachedQuality = -1;

    // Estado de detecção rápida de frame idêntico (skip duplicate)
    private Guid _lastSessionId;
    private int _lastJpegLength;
    private ulong _lastFrameHash;
    private long _lastSentTimestampTicks;

    // Encoder VP8 nativo direto (BGRA32 -> I420 -> VP8 sem JPEG intermediário)
    private RealtimeVp8ScreenEncoder? _vp8Encoder;
    private Guid _lastVp8SessionId;
    private int _lastVp8Width;
    private int _lastVp8Height;
    private int _lastVp8MonitorIndex = -1;
    private ulong _lastVp8BgraHash;
    private long _lastVp8SentTimestampTicks;

    // Cache leve de monitores para evitar EnumDisplayMonitors 30x/segundo
    private List<MonitorBounds>? _cachedMonitors;
    private long _monitorCacheTimestampTicks;

    private bool _disposed;

    public WindowsScreenCapture()
    {
        TryEnablePerMonitorDpiAwareness();
    }

    public static void TryEnablePerMonitorDpiAwareness()
    {
        if (Interlocked.Exchange(ref _dpiInitialized, 1) == 1)
        {
            return;
        }

        try
        {
            SetProcessDpiAwarenessContext(DpiAwarenessContextPerMonitorAwareV2);
        }
        catch
        {
            // Fallback seguro caso a API não esteja disponível ou o contexto já tenha sido definido pelo host.
        }
    }

    public List<MonitorBounds> GetMonitorBounds()
    {
        var monitors = new List<MonitorBounds>();
        var index = 0;

        bool Callback(nint hMonitor, nint hdcMonitor, ref RECT lprcMonitor, nint dwData)
        {
            var info = new MONITORINFOEXW
            {
                cbSize = (uint)Marshal.SizeOf<MONITORINFOEXW>()
            };

            if (GetMonitorInfoW(hMonitor, ref info))
            {
                var width = info.rcMonitor.Right - info.rcMonitor.Left;
                var height = info.rcMonitor.Bottom - info.rcMonitor.Top;
                if (width > 0 && height > 0)
                {
                    var isPrimary = (info.dwFlags & MonitorInfoPrimaryFlag) != 0;
                    var deviceName = string.IsNullOrWhiteSpace(info.szDevice)
                        ? $"DISPLAY{index + 1}"
                        : info.szDevice.TrimEnd('\0');

                    monitors.Add(new MonitorBounds(
                        Index: index++,
                        DeviceName: deviceName,
                        Left: info.rcMonitor.Left,
                        Top: info.rcMonitor.Top,
                        Width: width,
                        Height: height,
                        IsPrimary: isPrimary));
                }
            }

            return true;
        }

        try
        {
            EnumDisplayMonitors(nint.Zero, nint.Zero, Callback, nint.Zero);
        }
        catch
        {
            return new List<MonitorBounds>();
        }

        // Ordena colocando o monitor primário primeiro (índice 0) para experiência consistente
        if (monitors.Count > 1)
        {
            monitors = monitors
                .OrderByDescending(m => m.IsPrimary)
                .ThenBy(m => m.Left)
                .ThenBy(m => m.Top)
                .Select((m, i) => m with { Index = i })
                .ToList();
        }

        return monitors;
    }

    public List<RemoteMonitorInfoDto> GetMonitors() =>
        GetMonitorBounds()
            .Select(m => new RemoteMonitorInfoDto(
                Index: m.Index,
                DeviceName: m.DeviceName,
                Width: m.Width,
                Height: m.Height,
                IsPrimary: m.IsPrimary))
            .ToList();

    public VirtualScreenBounds GetVirtualScreenBounds()
    {
        var left = GetSystemMetrics(SmXVirtualScreen);
        var top = GetSystemMetrics(SmYVirtualScreen);
        var width = GetSystemMetrics(SmCxVirtualScreen);
        var height = GetSystemMetrics(SmCyVirtualScreen);

        if (width <= 0 || height <= 0)
        {
            var monitors = GetMonitorBounds();
            if (monitors.Count > 0)
            {
                var minLeft = monitors.Min(m => m.Left);
                var minTop = monitors.Min(m => m.Top);
                var maxRight = monitors.Max(m => m.Left + m.Width);
                var maxBottom = monitors.Max(m => m.Top + m.Height);
                return new VirtualScreenBounds(minLeft, minTop, maxRight - minLeft, maxBottom - minTop);
            }
        }

        return new VirtualScreenBounds(left, top, width, height);
    }

    public List<MonitorBounds> GetMonitorBoundsCached()
    {
        var nowTicks = Stopwatch.GetTimestamp();
        lock (_monitorCacheLock)
        {
            if (_cachedMonitors is not null &&
                _cachedMonitors.Count > 0 &&
                (nowTicks - _monitorCacheTimestampTicks) / (double)Stopwatch.Frequency < MonitorCacheTtlSeconds)
            {
                return _cachedMonitors;
            }
        }

        var fresh = GetMonitorBounds();
        lock (_monitorCacheLock)
        {
            _cachedMonitors = fresh;
            _monitorCacheTimestampTicks = Stopwatch.GetTimestamp();
        }

        return fresh;
    }

    public void ResetFrameDeduplication()
    {
        lock (_captureLock)
        {
            _lastSessionId = Guid.Empty;
            _lastJpegLength = 0;
            _lastFrameHash = 0;
            _lastSentTimestampTicks = 0;

            _lastVp8SessionId = Guid.Empty;
            _lastVp8Width = 0;
            _lastVp8Height = 0;
            _lastVp8MonitorIndex = -1;
            _lastVp8BgraHash = 0;
            _lastVp8SentTimestampTicks = 0;
        }
    }

    public Vp8ScreenCaptureResult CaptureVp8Frame(
        Guid sessionId,
        RemoteStreamSettingsDto settings,
        bool forceKeyFrame)
    {
        var monitors = GetMonitorBoundsCached();
        if (monitors.Count == 0)
        {
            return new Vp8ScreenCaptureResult(
                Success: false,
                Vp8Payload: null,
                Width: 0,
                Height: 0,
                MonitorIndex: settings.MonitorIndex,
                ErrorMessage: "Nenhum monitor interativo disponível para captura (possível Session 0 ou desktop inacessível).");
        }

        var selectedMonitor = settings.MonitorIndex >= 0 && settings.MonitorIndex < monitors.Count
            ? monitors[settings.MonitorIndex]
            : monitors.FirstOrDefault(m => m.IsPrimary) ?? monitors[0];

        var quality = Math.Clamp(settings.Quality, 30, 95);
        var scalePercent = Math.Clamp(settings.ScalePercent, 30, 100);
        var targetFps = Math.Clamp(settings.MaxFps, 1, 30);

        lock (_captureLock)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);

            try
            {
                EnsureRawBuffersLocked(selectedMonitor.Width, selectedMonitor.Height);

                _rawGraphics!.CopyFromScreen(
                    selectedMonitor.Left,
                    selectedMonitor.Top,
                    0,
                    0,
                    new Size(selectedMonitor.Width, selectedMonitor.Height),
                    CopyPixelOperation.SourceCopy);

                var desiredWidth = scalePercent < 100
                    ? (int)Math.Round(selectedMonitor.Width * (scalePercent / 100.0))
                    : selectedMonitor.Width;
                var desiredHeight = scalePercent < 100
                    ? (int)Math.Round(selectedMonitor.Height * (scalePercent / 100.0))
                    : selectedMonitor.Height;

                var targetWidth = Math.Max(16, desiredWidth & ~1);
                var targetHeight = Math.Max(16, desiredHeight & ~1);

                var targetBitmap = _rawBitmap!;
                if (targetWidth != selectedMonitor.Width || targetHeight != selectedMonitor.Height)
                {
                    EnsureScaledBuffersLocked(targetWidth, targetHeight);

                    if (_scaledGraphics!.CompositingMode != CompositingMode.SourceCopy)
                    {
                        _scaledGraphics.CompositingMode = CompositingMode.SourceCopy;
                        _scaledGraphics.CompositingQuality = CompositingQuality.HighSpeed;
                        _scaledGraphics.PixelOffsetMode = PixelOffsetMode.HighSpeed;
                    }

                    if (_scaledGraphics.InterpolationMode != InterpolationMode.NearestNeighbor)
                    {
                        _scaledGraphics.InterpolationMode = InterpolationMode.NearestNeighbor;
                    }

                    _scaledGraphics.DrawImage(_rawBitmap!, 0, 0, targetWidth, targetHeight);
                    targetBitmap = _scaledBitmap!;
                }

                var lockRect = new Rectangle(0, 0, targetWidth, targetHeight);
                var bmpData = targetBitmap.LockBits(lockRect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                try
                {
                    var bgraHash = ComputeFastBgraHash(
                        bmpData.Scan0,
                        bmpData.Stride,
                        targetWidth,
                        targetHeight,
                        selectedMonitor.Index);

                    var nowTicks = Stopwatch.GetTimestamp();
                    var elapsedSinceLastSend = _lastVp8SentTimestampTicks == 0
                        ? double.MaxValue
                        : (nowTicks - _lastVp8SentTimestampTicks) / (double)Stopwatch.Frequency;

                    var effectiveForceKeyFrame =
                        forceKeyFrame ||
                        sessionId != _lastVp8SessionId ||
                        (_lastVp8MonitorIndex >= 0 && selectedMonitor.Index != _lastVp8MonitorIndex);

                    if (!effectiveForceKeyFrame &&
                        sessionId == _lastVp8SessionId &&
                        targetWidth == _lastVp8Width &&
                        targetHeight == _lastVp8Height &&
                        selectedMonitor.Index == _lastVp8MonitorIndex &&
                        bgraHash == _lastVp8BgraHash &&
                        elapsedSinceLastSend < Vp8KeepAliveIntervalSeconds)
                    {
                        return new Vp8ScreenCaptureResult(
                            Success: true,
                            Vp8Payload: null,
                            Width: targetWidth,
                            Height: targetHeight,
                            MonitorIndex: selectedMonitor.Index,
                            IsKeyFrame: false,
                            ErrorMessage: null,
                            SkippedUnchanged: true);
                    }

                    // Bitrate otimizado para conteúdo de tela VP8 (SCREEN_CONTENT_MODE = 1):
                    // Ex.: 1280x720@20fps Q68 -> ~660 kbps; 1920x1080@25fps Q68 -> ~1850 kbps (evita rajadas UDP em links de internet/TURN)
                    var baseKbps = ((long)targetWidth * targetHeight * targetFps) / 28000.0;
                    var targetKbps = Math.Clamp((int)Math.Round(baseKbps * (quality / 68.0)), 600, 2200);

                    _vp8Encoder ??= new RealtimeVp8ScreenEncoder();
                    var vp8Payload = _vp8Encoder.EncodeBgra(
                        bmpData.Scan0,
                        bmpData.Stride,
                        targetWidth,
                        targetHeight,
                        targetKbps,
                        effectiveForceKeyFrame,
                        out var isKeyFrame);

                    if (vp8Payload.Length == 0)
                    {
                        return new Vp8ScreenCaptureResult(
                            Success: false,
                            Vp8Payload: null,
                            Width: targetWidth,
                            Height: targetHeight,
                            MonitorIndex: selectedMonitor.Index,
                            ErrorMessage: "Encoder VP8 retornou frame vazio.");
                    }

                    _lastVp8SessionId = sessionId;
                    _lastVp8Width = targetWidth;
                    _lastVp8Height = targetHeight;
                    _lastVp8MonitorIndex = selectedMonitor.Index;
                    _lastVp8BgraHash = bgraHash;
                    _lastVp8SentTimestampTicks = nowTicks;

                    return new Vp8ScreenCaptureResult(
                        Success: true,
                        Vp8Payload: vp8Payload,
                        Width: targetWidth,
                        Height: targetHeight,
                        MonitorIndex: selectedMonitor.Index,
                        IsKeyFrame: isKeyFrame,
                        ErrorMessage: null,
                        SkippedUnchanged: false);
                }
                finally
                {
                    targetBitmap.UnlockBits(bmpData);
                }
            }
            catch (Win32Exception ex)
            {
                ResetBuffersLocked();
                return new Vp8ScreenCaptureResult(
                    Success: false,
                    Vp8Payload: null,
                    Width: 0,
                    Height: 0,
                    MonitorIndex: selectedMonitor.Index,
                    ErrorMessage: $"Captura bloqueada pelo Windows (tela bloqueada, UAC ou desktop seguro): {ex.Message} (0x{ex.NativeErrorCode:X}).");
            }
            catch (ExternalException ex)
            {
                ResetBuffersLocked();
                return new Vp8ScreenCaptureResult(
                    Success: false,
                    Vp8Payload: null,
                    Width: 0,
                    Height: 0,
                    MonitorIndex: selectedMonitor.Index,
                    ErrorMessage: $"Falha GDI+ ao capturar tela para VP8: {ex.Message}");
            }
            catch (Exception ex)
            {
                ResetBuffersLocked();
                return new Vp8ScreenCaptureResult(
                    Success: false,
                    Vp8Payload: null,
                    Width: 0,
                    Height: 0,
                    MonitorIndex: selectedMonitor.Index,
                    ErrorMessage: $"Erro inesperado na captura/codificação VP8: {ex.Message}");
            }
        }
    }

    public ScreenCaptureResult CaptureFrame(
        Guid sessionId,
        RemoteStreamSettingsDto settings,
        long sequenceNumber)
    {
        var monitors = GetMonitorBoundsCached();
        if (monitors.Count == 0)
        {
            return new ScreenCaptureResult(
                Success: false,
                Frame: null,
                ErrorMessage: "Nenhum monitor interativo disponível para captura (possível Session 0 ou desktop inacessível).");
        }

        var selectedMonitor = settings.MonitorIndex >= 0 && settings.MonitorIndex < monitors.Count
            ? monitors[settings.MonitorIndex]
            : monitors.FirstOrDefault(m => m.IsPrimary) ?? monitors[0];

        var quality = Math.Clamp(settings.Quality, 30, 95);
        var scalePercent = Math.Clamp(settings.ScalePercent, 30, 100);

        var jpegCodec = JpegCodec.Value;
        if (jpegCodec is null)
        {
            return new ScreenCaptureResult(
                Success: false,
                Frame: null,
                ErrorMessage: "Codec JPEG do GDI+ não encontrado no sistema.");
        }

        lock (_captureLock)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);

            try
            {
                EnsureRawBuffersLocked(selectedMonitor.Width, selectedMonitor.Height);

                _rawGraphics!.CopyFromScreen(
                    selectedMonitor.Left,
                    selectedMonitor.Top,
                    0,
                    0,
                    new Size(selectedMonitor.Width, selectedMonitor.Height),
                    CopyPixelOperation.SourceCopy);

                var targetBitmap = _rawBitmap!;
                if (scalePercent < 100)
                {
                    var scaledWidth = Math.Max(1, (int)Math.Round(selectedMonitor.Width * (scalePercent / 100.0)));
                    var scaledHeight = Math.Max(1, (int)Math.Round(selectedMonitor.Height * (scalePercent / 100.0)));

                    EnsureScaledBuffersLocked(scaledWidth, scaledHeight);

                    if (_scaledGraphics!.CompositingMode != CompositingMode.SourceCopy)
                    {
                        _scaledGraphics.CompositingMode = CompositingMode.SourceCopy;
                        _scaledGraphics.CompositingQuality = CompositingQuality.HighSpeed;
                        _scaledGraphics.PixelOffsetMode = PixelOffsetMode.HighSpeed;
                    }

                    if (_scaledGraphics.InterpolationMode != InterpolationMode.NearestNeighbor)
                    {
                        _scaledGraphics.InterpolationMode = InterpolationMode.NearestNeighbor;
                    }

                    _scaledGraphics.DrawImage(_rawBitmap!, 0, 0, scaledWidth, scaledHeight);
                    targetBitmap = _scaledBitmap!;
                }

                _jpegStream ??= new MemoryStream(capacity: 256 * 1024);
                _jpegStream.Position = 0;
                _jpegStream.SetLength(0);

                var encoderParams = EnsureEncoderParamsLocked(quality);
                targetBitmap.Save(_jpegStream, jpegCodec, encoderParams);

                var jpegBuffer = _jpegStream.GetBuffer();
                var jpegLength = (int)_jpegStream.Length;

                var frameHash = ComputeFastFrameHash(
                    jpegBuffer,
                    jpegLength,
                    selectedMonitor.Index,
                    targetBitmap.Width,
                    targetBitmap.Height,
                    quality);

                var nowTicks = Stopwatch.GetTimestamp();
                var elapsedSinceLastSend = _lastSentTimestampTicks == 0
                    ? double.MaxValue
                    : (nowTicks - _lastSentTimestampTicks) / (double)Stopwatch.Frequency;

                if (sessionId == _lastSessionId &&
                    jpegLength == _lastJpegLength &&
                    frameHash == _lastFrameHash &&
                    elapsedSinceLastSend < KeepAliveIntervalSeconds)
                {
                    return new ScreenCaptureResult(
                        Success: true,
                        Frame: null,
                        ErrorMessage: null,
                        SkippedUnchanged: true);
                }

                _lastSessionId = sessionId;
                _lastJpegLength = jpegLength;
                _lastFrameHash = frameHash;
                _lastSentTimestampTicks = nowTicks;

                var base64 = Convert.ToBase64String(jpegBuffer, 0, jpegLength);

                var frame = new RemoteFrameDto(
                    SessionId: sessionId,
                    Width: targetBitmap.Width,
                    Height: targetBitmap.Height,
                    MonitorIndex: selectedMonitor.Index,
                    Format: "jpeg",
                    Quality: quality,
                    ImageBase64: base64,
                    TimestampUtc: DateTimeOffset.UtcNow,
                    SequenceNumber: sequenceNumber);

                return new ScreenCaptureResult(true, frame, SkippedUnchanged: false);
            }
            catch (Win32Exception ex)
            {
                ResetBuffersLocked();
                return new ScreenCaptureResult(
                    Success: false,
                    Frame: null,
                    ErrorMessage: $"Captura bloqueada pelo Windows (tela bloqueada, UAC ou desktop seguro): {ex.Message} (0x{ex.NativeErrorCode:X}).");
            }
            catch (ExternalException ex)
            {
                ResetBuffersLocked();
                return new ScreenCaptureResult(
                    Success: false,
                    Frame: null,
                    ErrorMessage: $"Falha GDI+ ao capturar/codificar tela: {ex.Message}");
            }
            catch (Exception ex)
            {
                ResetBuffersLocked();
                return new ScreenCaptureResult(
                    Success: false,
                    Frame: null,
                    ErrorMessage: $"Erro inesperado na captura de tela: {ex.Message}");
            }
        }
    }

    public void Dispose()
    {
        lock (_captureLock)
        {
            if (_disposed)
            {
                return;
            }

            _disposed = true;
            ResetBuffersLocked();

            _vp8Encoder?.Dispose();
            _vp8Encoder = null;

            _jpegStream?.Dispose();
            _jpegStream = null;

            _encoderParams?.Dispose();
            _encoderParams = null;
            _cachedQuality = -1;
        }
    }

    private void EnsureRawBuffersLocked(int width, int height)
    {
        if (_rawBitmap is not null && _rawGraphics is not null && _rawWidth == width && _rawHeight == height)
        {
            return;
        }

        _rawGraphics?.Dispose();
        _rawBitmap?.Dispose();

        _rawBitmap = new Bitmap(width, height, PixelFormat.Format32bppArgb);
        _rawGraphics = Graphics.FromImage(_rawBitmap);
        _rawGraphics.CompositingMode = CompositingMode.SourceCopy;
        _rawGraphics.CompositingQuality = CompositingQuality.HighSpeed;
        _rawGraphics.SmoothingMode = SmoothingMode.HighSpeed;
        _rawGraphics.PixelOffsetMode = PixelOffsetMode.HighSpeed;
        _rawWidth = width;
        _rawHeight = height;
    }

    private void EnsureScaledBuffersLocked(int width, int height)
    {
        if (_scaledBitmap is not null && _scaledGraphics is not null && _scaledWidth == width && _scaledHeight == height)
        {
            return;
        }

        _scaledGraphics?.Dispose();
        _scaledBitmap?.Dispose();

        _scaledBitmap = new Bitmap(width, height, PixelFormat.Format32bppArgb);
        _scaledGraphics = Graphics.FromImage(_scaledBitmap);
        _scaledGraphics.CompositingMode = CompositingMode.SourceCopy;
        _scaledGraphics.CompositingQuality = CompositingQuality.HighSpeed;
        _scaledGraphics.SmoothingMode = SmoothingMode.HighSpeed;
        _scaledGraphics.PixelOffsetMode = PixelOffsetMode.HighSpeed;
        _scaledGraphics.InterpolationMode = InterpolationMode.Low;
        _scaledWidth = width;
        _scaledHeight = height;
    }

    private EncoderParameters EnsureEncoderParamsLocked(int quality)
    {
        if (_encoderParams is not null && _cachedQuality == quality)
        {
            return _encoderParams;
        }

        _encoderParams?.Dispose();
        _encoderParams = new EncoderParameters(1);
        _encoderParams.Param[0] = new EncoderParameter(Encoder.Quality, (long)quality);
        _cachedQuality = quality;
        return _encoderParams;
    }

    private void ResetBuffersLocked()
    {
        _rawGraphics?.Dispose();
        _rawGraphics = null;
        _rawBitmap?.Dispose();
        _rawBitmap = null;
        _rawWidth = 0;
        _rawHeight = 0;

        _scaledGraphics?.Dispose();
        _scaledGraphics = null;
        _scaledBitmap?.Dispose();
        _scaledBitmap = null;
        _scaledWidth = 0;
        _scaledHeight = 0;

        _vp8Encoder?.Dispose();
        _vp8Encoder = null;
    }

    /// <summary>
    /// Hash FNV-1a 64-bit ultra-rápido por amostragem de linhas BGRA32 diretamente do LockBits.
    /// Compatível com stride positivo, com padding ou negativo.
    /// </summary>
    private static unsafe ulong ComputeFastBgraHash(
        nint scan0,
        int stride,
        int width,
        int height,
        int monitorIndex)
    {
        const ulong offsetBasis = 14695981039346656037UL;
        const ulong prime = 1099511628211UL;

        var hash = offsetBasis;
        hash = (hash ^ (ulong)monitorIndex) * prime;
        hash = (hash ^ (ulong)width) * prime;
        hash = (hash ^ (ulong)height) * prime;

        if (scan0 == nint.Zero || width <= 0 || height <= 0)
        {
            return hash;
        }

        var rowStep = Math.Max(1, height / 64);
        var colStep = Math.Max(1, width / 32);
        var basePtr = (byte*)scan0;

        for (var y = 0; y < height; y += rowStep)
        {
            var rowPtr = basePtr + (long)y * stride;
            for (var x = 0; x < width; x += colStep)
            {
                var pixel = *(uint*)(rowPtr + x * 4) & 0x00FFFFFFu;
                hash = (hash ^ pixel) * prime;
            }
        }

        var lastRowPtr = basePtr + (long)(height - 1) * stride;
        var lastPixel = *(uint*)(lastRowPtr + (width - 1) * 4) & 0x00FFFFFFu;
        hash = (hash ^ lastPixel) * prime;
        return hash;
    }

    /// <summary>
    /// Hash FNV-1a 64-bit ultra-rápido amostrando 256 pontos distribuídos pelo buffer JPEG
    /// + metadados de geometria/qualidade. Custo típico &lt; 0.01 ms.
    /// </summary>
    private static ulong ComputeFastFrameHash(
        byte[] buffer,
        int length,
        int monitorIndex,
        int width,
        int height,
        int quality)
    {
        const ulong offsetBasis = 14695981039346656037UL;
        const ulong prime = 1099511628211UL;

        var hash = offsetBasis;
        hash = (hash ^ (ulong)length) * prime;
        hash = (hash ^ (ulong)monitorIndex) * prime;
        hash = (hash ^ (ulong)width) * prime;
        hash = (hash ^ (ulong)height) * prime;
        hash = (hash ^ (ulong)quality) * prime;

        if (length <= 0)
        {
            return hash;
        }

        if (length <= 256)
        {
            for (var i = 0; i < length; i++)
            {
                hash = (hash ^ buffer[i]) * prime;
            }

            return hash;
        }

        var step = length / 256;
        if (step < 1)
        {
            step = 1;
        }

        var idx = 0;
        for (var sample = 0; sample < 256 && idx < length; sample++, idx += step)
        {
            hash = (hash ^ buffer[idx]) * prime;
        }

        // Também inclui o último byte útil do JPEG
        hash = (hash ^ buffer[length - 1]) * prime;
        return hash;
    }

    private static ImageCodecInfo? ResolveJpegCodec() =>
        ImageCodecInfo.GetImageEncoders()
            .FirstOrDefault(c => string.Equals(c.MimeType, "image/jpeg", StringComparison.OrdinalIgnoreCase));

    private delegate bool MonitorEnumProc(nint hMonitor, nint hdcMonitor, ref RECT lprcMonitor, nint dwData);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool EnumDisplayMonitors(
        nint hdc,
        nint lprcClip,
        MonitorEnumProc lpfnEnum,
        nint dwData);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool GetMonitorInfoW(nint hMonitor, ref MONITORINFOEXW lpmi);

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int nIndex);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetProcessDpiAwarenessContext(nint value);

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct MONITORINFOEXW
    {
        public uint cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
        public string szDevice;
    }
}
