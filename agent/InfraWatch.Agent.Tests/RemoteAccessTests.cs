using System.Diagnostics;
using System.Runtime.Versioning;
using InfraWatch.Agent.Remote.Capture;
using InfraWatch.Agent.Remote.Input;
using InfraWatch.Contracts.Remote;
using Xunit;
using Xunit.Abstractions;

namespace InfraWatch.Agent.Tests;

[SupportedOSPlatform("windows")]
public sealed class RemoteAccessTests
{
    private readonly ITestOutputHelper _output;

    public RemoteAccessTests(ITestOutputHelper output)
    {
        _output = output;
    }

    [Fact]
    public void WindowsScreenCapture_EnumeratesMonitors_AndCapturesValidJpegFrame()
    {
        using var capture = new WindowsScreenCapture();

        var monitors = capture.GetMonitors();
        Assert.NotEmpty(monitors);
        Assert.Contains(monitors, m => m.Width > 0 && m.Height > 0);

        var sessionId = Guid.NewGuid();
        var settings = new RemoteStreamSettingsDto(Quality: 65, MaxFps: 10, ScalePercent: 50, MonitorIndex: 0);
        var result = capture.CaptureFrame(sessionId, settings, sequenceNumber: 1);

        Assert.True(result.Success, result.ErrorMessage ?? "Captura falhou sem mensagem.");
        Assert.False(result.SkippedUnchanged);
        Assert.NotNull(result.Frame);
        Assert.Equal(sessionId, result.Frame!.SessionId);
        Assert.Equal("jpeg", result.Frame.Format);
        Assert.Equal(65, result.Frame.Quality);
        Assert.Equal(1, result.Frame.SequenceNumber);
        Assert.True(result.Frame.Width > 0);
        Assert.True(result.Frame.Height > 0);
        Assert.False(string.IsNullOrWhiteSpace(result.Frame.ImageBase64));

        var jpegBytes = Convert.FromBase64String(result.Frame.ImageBase64);
        Assert.True(jpegBytes.Length > 100);
        // Header SOI padrão JPEG: 0xFF 0xD8
        Assert.Equal(0xFF, jpegBytes[0]);
        Assert.Equal(0xD8, jpegBytes[1]);
    }

    [Fact]
    public void WindowsScreenCapture_ClampsQualityAndScalePercent()
    {
        using var capture = new WindowsScreenCapture();
        var monitors = capture.GetMonitors();
        Assert.NotEmpty(monitors);

        var sessionId = Guid.NewGuid();
        var extremeSettings = new RemoteStreamSettingsDto(Quality: 120, MaxFps: 99, ScalePercent: 10, MonitorIndex: 0);
        var result = capture.CaptureFrame(sessionId, extremeSettings, sequenceNumber: 2);

        Assert.True(result.Success, result.ErrorMessage);
        Assert.NotNull(result.Frame);
        Assert.Equal(95, result.Frame!.Quality); // clamped to max 95

        var expectedWidth = Math.Max(1, (int)Math.Round(monitors[0].Width * 0.30)); // clamped to min 30%
        Assert.InRange(result.Frame.Width, expectedWidth - 1, expectedWidth + 1);
    }

    [Fact]
    public void WindowsScreenCapture_ReusesBuffers_AndMeasuresFrameCaptureLatency()
    {
        using var capture = new WindowsScreenCapture();
        var sessionId = Guid.NewGuid();
        var settings = new RemoteStreamSettingsDto(Quality: 65, MaxFps: 30, ScalePercent: 75, MonitorIndex: 0);

        // Warmup para inicializar buffers reutilizáveis e codec GDI+
        var warmup = capture.CaptureFrame(sessionId, settings, sequenceNumber: 1);
        Assert.True(warmup.Success, warmup.ErrorMessage);
        Assert.NotNull(warmup.Frame);

        const int iterations = 15;
        var skippedCount = 0;
        var sw = Stopwatch.StartNew();

        for (var i = 0; i < iterations; i++)
        {
            // Alterna ResetFrameDeduplication para medir captura + codificação completa em metade dos frames
            if (i % 2 == 0)
            {
                capture.ResetFrameDeduplication();
            }

            var res = capture.CaptureFrame(sessionId, settings, sequenceNumber: i + 2);
            Assert.True(res.Success, res.ErrorMessage);

            if (res.SkippedUnchanged)
            {
                skippedCount++;
                Assert.Null(res.Frame);
            }
            else
            {
                Assert.NotNull(res.Frame);
            }
        }

        sw.Stop();
        var avgMs = sw.Elapsed.TotalMilliseconds / iterations;
        _output.WriteLine($"[Benchmark] {iterations} frames (Scale=75%, Quality=65): avg={avgMs:F2} ms/frame, total={sw.Elapsed.TotalMilliseconds:F1} ms, skippedUnchanged={skippedCount}");

        // Também mede apenas frames completos (sem deduplicação)
        var fullSw = Stopwatch.StartNew();
        const int fullIterations = 10;
        for (var i = 0; i < fullIterations; i++)
        {
            capture.ResetFrameDeduplication();
            var res = capture.CaptureFrame(sessionId, settings, sequenceNumber: 100 + i);
            Assert.True(res.Success, res.ErrorMessage);
            Assert.False(res.SkippedUnchanged);
            Assert.NotNull(res.Frame);
        }

        fullSw.Stop();
        var avgFullMs = fullSw.Elapsed.TotalMilliseconds / fullIterations;
        _output.WriteLine($"[Benchmark] {fullIterations} full JPEG+Base64 frames (Scale=75%, Quality=65): avg={avgFullMs:F2} ms/frame, theoreticalMaxFps={1000.0 / Math.Max(0.1, avgFullMs):F1}");
    }

    [Fact]
    public void WindowsInputInjector_CalculatesSingleMonitorNormalizedCoordinates()
    {
        var monitor = new MonitorBounds(0, @"\\.\DISPLAY1", 0, 0, 1920, 1080, IsPrimary: true);
        var virtualScreen = new VirtualScreenBounds(0, 0, 1920, 1080);

        var topLeft = WindowsInputInjector.CalculateAbsoluteMouseCoordinates(0.0, 0.0, monitor, virtualScreen);
        Assert.Equal((0, 0), topLeft);

        var bottomRight = WindowsInputInjector.CalculateAbsoluteMouseCoordinates(1.0, 1.0, monitor, virtualScreen);
        Assert.Equal((65535, 65535), bottomRight);

        var center = WindowsInputInjector.CalculateAbsoluteMouseCoordinates(0.5, 0.5, monitor, virtualScreen);
        Assert.InRange(center.AbsX, 32767, 32768);
        Assert.InRange(center.AbsY, 32767, 32768);
    }

    [Fact]
    public void WindowsInputInjector_CalculatesMultiMonitorNormalizedCoordinatesWithNegativeOrigin()
    {
        // Monitor secundário à esquerda (-1920..0) e primário (0..1920), virtual screen 3840x1080
        var leftMonitor = new MonitorBounds(1, @"\\.\DISPLAY2", -1920, 0, 1920, 1080, IsPrimary: false);
        var primaryMonitor = new MonitorBounds(0, @"\\.\DISPLAY1", 0, 0, 1920, 1080, IsPrimary: true);
        var virtualScreen = new VirtualScreenBounds(-1920, 0, 3840, 1080);

        var leftEdge = WindowsInputInjector.CalculateAbsoluteMouseCoordinates(0.0, 0.5, leftMonitor, virtualScreen);
        Assert.Equal(0, leftEdge.AbsX);
        Assert.InRange(leftEdge.AbsY, 32767, 32768);

        var primaryLeftEdge = WindowsInputInjector.CalculateAbsoluteMouseCoordinates(0.0, 0.5, primaryMonitor, virtualScreen);
        Assert.InRange(primaryLeftEdge.AbsX, 32760, 32785);

        var primaryRightEdge = WindowsInputInjector.CalculateAbsoluteMouseCoordinates(1.0, 1.0, primaryMonitor, virtualScreen);
        Assert.Equal((65535, 65535), primaryRightEdge);
    }

    [Fact]
    public void WindowsInputInjector_ClampsOutOfRangeNormalizedCoordinates()
    {
        var monitor = new MonitorBounds(0, @"\\.\DISPLAY1", 0, 0, 1920, 1080, IsPrimary: true);
        var virtualScreen = new VirtualScreenBounds(0, 0, 1920, 1080);

        var under = WindowsInputInjector.CalculateAbsoluteMouseCoordinates(-0.5, -2.0, monitor, virtualScreen);
        Assert.Equal((0, 0), under);

        var over = WindowsInputInjector.CalculateAbsoluteMouseCoordinates(1.8, 3.0, monitor, virtualScreen);
        Assert.Equal((65535, 65535), over);
    }

    [Theory]
    [InlineData((ushort)0x25, true)]  // VK_LEFT
    [InlineData((ushort)0x26, true)]  // VK_UP
    [InlineData((ushort)0x27, true)]  // VK_RIGHT
    [InlineData((ushort)0x28, true)]  // VK_DOWN
    [InlineData((ushort)0x24, true)]  // VK_HOME
    [InlineData((ushort)0x23, true)]  // VK_END
    [InlineData((ushort)0x2D, true)]  // VK_INSERT
    [InlineData((ushort)0x2E, true)]  // VK_DELETE
    [InlineData((ushort)0x21, true)]  // VK_PRIOR (PageUp)
    [InlineData((ushort)0x22, true)]  // VK_NEXT (PageDown)
    [InlineData((ushort)0x5B, true)]  // VK_LWIN
    [InlineData((ushort)0x41, false)] // 'A'
    [InlineData((ushort)0x0D, false)] // Enter
    public void WindowsInputInjector_IdentifiesExtendedKeys(ushort vk, bool expected)
    {
        Assert.Equal(expected, WindowsInputInjector.IsExtendedKey(vk));
    }
}
