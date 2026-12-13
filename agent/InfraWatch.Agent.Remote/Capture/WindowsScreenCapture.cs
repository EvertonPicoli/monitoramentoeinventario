using System.ComponentModel;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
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
    string? ErrorMessage = null
);

[SupportedOSPlatform("windows")]
public sealed class WindowsScreenCapture
{
    private const uint MonitorInfoPrimaryFlag = 0x00000001;
    private const int SmXVirtualScreen = 76;
    private const int SmYVirtualScreen = 77;
    private const int SmCxVirtualScreen = 78;
    private const int SmCyVirtualScreen = 79;

    private static readonly nint DpiAwarenessContextPerMonitorAwareV2 = new(-4);
    private static readonly Lazy<ImageCodecInfo?> JpegCodec = new(ResolveJpegCodec);
    private static int _dpiInitialized;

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

    public ScreenCaptureResult CaptureFrame(
        Guid sessionId,
        RemoteStreamSettingsDto settings,
        long sequenceNumber)
    {
        var monitors = GetMonitorBounds();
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

        var quality = Math.Clamp(settings.Quality, 30, 90);
        var scalePercent = Math.Clamp(settings.ScalePercent, 30, 100);

        var jpegCodec = JpegCodec.Value;
        if (jpegCodec is null)
        {
            return new ScreenCaptureResult(
                Success: false,
                Frame: null,
                ErrorMessage: "Codec JPEG do GDI+ não encontrado no sistema.");
        }

        try
        {
            using var rawBitmap = new Bitmap(selectedMonitor.Width, selectedMonitor.Height, PixelFormat.Format24bppRgb);
            using (var graphics = Graphics.FromImage(rawBitmap))
            {
                graphics.CopyFromScreen(
                    selectedMonitor.Left,
                    selectedMonitor.Top,
                    0,
                    0,
                    new Size(selectedMonitor.Width, selectedMonitor.Height),
                    CopyPixelOperation.SourceCopy);
            }

            Bitmap? scaledBitmap = null;
            try
            {
                var targetBitmap = rawBitmap;
                if (scalePercent < 100)
                {
                    var scaledWidth = Math.Max(1, (int)Math.Round(selectedMonitor.Width * (scalePercent / 100.0)));
                    var scaledHeight = Math.Max(1, (int)Math.Round(selectedMonitor.Height * (scalePercent / 100.0)));

                    scaledBitmap = new Bitmap(scaledWidth, scaledHeight, PixelFormat.Format24bppRgb);
                    using var resizeGraphics = Graphics.FromImage(scaledBitmap);
                    resizeGraphics.InterpolationMode = InterpolationMode.Bilinear;
                    resizeGraphics.CompositingQuality = CompositingQuality.HighSpeed;
                    resizeGraphics.SmoothingMode = SmoothingMode.HighSpeed;
                    resizeGraphics.PixelOffsetMode = PixelOffsetMode.Half;
                    resizeGraphics.DrawImage(rawBitmap, 0, 0, scaledWidth, scaledHeight);

                    targetBitmap = scaledBitmap;
                }

                using var ms = new MemoryStream();
                using var encoderParams = new EncoderParameters(1);
                encoderParams.Param[0] = new EncoderParameter(Encoder.Quality, (long)quality);
                targetBitmap.Save(ms, jpegCodec, encoderParams);

                var base64 = Convert.ToBase64String(ms.GetBuffer(), 0, (int)ms.Length);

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

                return new ScreenCaptureResult(true, frame);
            }
            finally
            {
                scaledBitmap?.Dispose();
            }
        }
        catch (Win32Exception ex)
        {
            return new ScreenCaptureResult(
                Success: false,
                Frame: null,
                ErrorMessage: $"Captura bloqueada pelo Windows (tela bloqueada, UAC ou desktop seguro): {ex.Message} (0x{ex.NativeErrorCode:X}).");
        }
        catch (ExternalException ex)
        {
            return new ScreenCaptureResult(
                Success: false,
                Frame: null,
                ErrorMessage: $"Falha GDI+ ao capturar/codificar tela: {ex.Message}");
        }
        catch (Exception ex)
        {
            return new ScreenCaptureResult(
                Success: false,
                Frame: null,
                ErrorMessage: $"Erro inesperado na captura de tela: {ex.Message}");
        }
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
