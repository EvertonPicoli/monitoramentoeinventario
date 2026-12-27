using System.Buffers.Binary;
using System.Diagnostics;
using Microsoft.Extensions.Logging;

namespace InfraWatch.Agent.Remote;

/// <summary>
/// Captura a tela diretamente via FFmpeg (gdigrab) e codifica em VP8 realtime (-deadline realtime -cpu-used 8),
/// emitindo frames VP8 puros lidos do container IVF (stdout) para envio direto sobre WebRTC RTP/UDP.
/// Mesma filosofia de baixa latência do Chrome Remote Desktop, sem passar por JPEG/Base64.
/// </summary>
public sealed class FfmpegVp8Streamer : IDisposable
{
    private readonly ILogger _logger;
    private readonly Action<uint, byte[]> _onVp8Frame;
    private readonly int _fps;
    private Process? _process;
    private CancellationTokenSource? _cts;
    private Task? _readTask;

    public bool IsRunning => _process is { HasExited: false };

    public FfmpegVp8Streamer(ILogger logger, Action<uint, byte[]> onVp8Frame, int fps = 30)
    {
        _logger = logger;
        _onVp8Frame = onVp8Frame;
        _fps = Math.Clamp(fps, 10, 60);
    }

    public static string? FindFfmpegPath()
    {
        var baseDir = Path.Combine(AppContext.BaseDirectory, "ffmpeg.exe");
        if (File.Exists(baseDir)) return baseDir;

        var programData = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
            "InfraWatch", "bin", "ffmpeg.exe");
        if (File.Exists(programData)) return programData;

        var pathEnv = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
        foreach (var dir in pathEnv.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
        {
            var candidate = Path.Combine(dir.Trim(), "ffmpeg.exe");
            if (File.Exists(candidate)) return candidate;
        }

        return null;
    }

    public bool Start()
    {
        var ffmpegPath = FindFfmpegPath();
        if (ffmpegPath is null)
        {
            _logger.LogDebug("ffmpeg.exe não encontrado; usando fallback VP8/JPEG.");
            return false;
        }

        Stop();

        var args = string.Join(' ',
            "-hide_banner -loglevel error",
            "-f gdigrab",
            $"-framerate {_fps}",
            "-draw_mouse 1",
            "-i desktop",
            "-vf \"scale='min(1280,iw)':-2\"",
            "-c:v libvpx",
            "-deadline realtime",
            "-cpu-used 8",
            "-b:v 1500k -maxrate 2500k -bufsize 3000k",
            $"-g {_fps * 2} -keyint_min {_fps * 2}",
            "-error-resilient 1 -auto-alt-ref 0 -lag-in-frames 0",
            "-threads 4",
            "-f ivf pipe:1");

        var psi = new ProcessStartInfo
        {
            FileName = ffmpegPath,
            Arguments = args,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };

        try
        {
            _process = Process.Start(psi);
            if (_process is null) return false;

            _cts = new CancellationTokenSource();
            var ct = _cts.Token;
            var stdout = _process.StandardOutput.BaseStream;
            _readTask = Task.Run(() => ReadIvfLoopAsync(stdout, ct), ct);
            _logger.LogInformation("FfmpegVp8Streamer iniciado ({Path}, {Fps} FPS realtime).", ffmpegPath, _fps);
            return true;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Falha ao iniciar FfmpegVp8Streamer.");
            Stop();
            return false;
        }
    }

    private async Task ReadIvfLoopAsync(Stream stdout, CancellationToken ct)
    {
        try
        {
            // Cabeçalho IVF: 32 bytes
            var fileHeader = new byte[32];
            if (!await ReadExactAsync(stdout, fileHeader, ct))
                return;

            var frameHeader = new byte[12];
            var durationRtpUnits = (uint)(90000 / _fps);

            while (!ct.IsCancellationRequested)
            {
                if (!await ReadExactAsync(stdout, frameHeader, ct))
                    break;

                var frameSize = BinaryPrimitives.ReadUInt32LittleEndian(frameHeader.AsSpan(0, 4));
                if (frameSize == 0 || frameSize > 10 * 1024 * 1024)
                    continue;

                var payload = new byte[frameSize];
                if (!await ReadExactAsync(stdout, payload, ct))
                    break;

                _onVp8Frame(durationRtpUnits, payload);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // encerramento normal
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Loop IVF do FfmpegVp8Streamer encerrado.");
        }
    }

    private static async Task<bool> ReadExactAsync(Stream stream, byte[] buffer, CancellationToken ct)
    {
        int offset = 0;
        while (offset < buffer.Length)
        {
            int read = await stream.ReadAsync(buffer.AsMemory(offset, buffer.Length - offset), ct);
            if (read == 0) return false;
            offset += read;
        }
        return true;
    }

    public void Stop()
    {
        try { _cts?.Cancel(); } catch { }
        try
        {
            if (_process is { HasExited: false })
            {
                _process.Kill(entireProcessTree: true);
            }
        }
        catch { }
        try { _process?.Dispose(); } catch { }
        _process = null;
        try { _cts?.Dispose(); } catch { }
        _cts = null;
        _readTask = null;
    }

    public void Dispose() => Stop();
}
