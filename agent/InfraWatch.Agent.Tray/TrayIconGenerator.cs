using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;

namespace InfraWatch.Agent.Tray;

/// <summary>
/// Gera dinamicamente os ícones do InfraWatch Agent na bandeja do sistema (System Tray)
/// usando System.Drawing, sem depender de arquivos .ico externos.
/// </summary>
[SupportedOSPlatform("windows")]
public static class TrayIconGenerator
{
    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool DestroyIcon(IntPtr hIcon);

    public static Icon CreateStatusIcon(TrayVisualState state)
    {
        var indicatorColor = state switch
        {
            TrayVisualState.Connected => Color.FromArgb(22, 163, 74),           // Verde corporativo (#16A34A)
            TrayVisualState.AwaitingEnrollment => Color.FromArgb(245, 158, 11), // Âmbar (#F59E0B)
            _ => Color.FromArgb(220, 38, 38)                                    // Vermelho (#DC2626)
        };

        using var bitmap = new Bitmap(32, 32);
        using (var g = Graphics.FromImage(bitmap))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.Clear(Color.Transparent);

            // Escudo corporativo azul-ardósia escuro
            using var shieldPath = CreateShieldPath();
            using var shieldBrush = new LinearGradientBrush(
                new Rectangle(2, 2, 24, 26),
                Color.FromArgb(30, 41, 59),   // #1E293B
                Color.FromArgb(15, 23, 42),   // #0F172A
                LinearGradientMode.Vertical);
            g.FillPath(shieldBrush, shieldPath);

            using var shieldBorderPen = new Pen(Color.FromArgb(148, 163, 184), 1.6f); // #94A3B8
            g.DrawPath(shieldBorderPen, shieldPath);

            // Linha de pulso/telemetria no centro do escudo
            using var pulsePen = new Pen(Color.FromArgb(226, 232, 240), 2.0f)
            {
                LineJoin = LineJoin.Round,
                StartCap = LineCap.Round,
                EndCap = LineCap.Round
            };
            var pulsePoints = new[]
            {
                new PointF(6.5f, 15.5f),
                new PointF(10.0f, 15.5f),
                new PointF(12.2f, 10.5f),
                new PointF(15.2f, 19.5f),
                new PointF(17.5f, 14.0f),
                new PointF(21.0f, 14.0f)
            };
            g.DrawLines(pulsePen, pulsePoints);

            // Indicador circular de status no canto inferior direito
            var badgeRect = new RectangleF(17.5f, 17.5f, 12.5f, 12.5f);
            using var badgeBorderBrush = new SolidBrush(Color.White);
            g.FillEllipse(badgeBorderBrush, badgeRect.X - 1.5f, badgeRect.Y - 1.5f, badgeRect.Width + 3f, badgeRect.Height + 3f);

            using var badgeBrush = new SolidBrush(indicatorColor);
            g.FillEllipse(badgeBrush, badgeRect);
        }

        var hIcon = bitmap.GetHicon();
        try
        {
            using var tempIcon = Icon.FromHandle(hIcon);
            return (Icon)tempIcon.Clone();
        }
        finally
        {
            DestroyIcon(hIcon);
        }
    }

    private static GraphicsPath CreateShieldPath()
    {
        var path = new GraphicsPath();
        path.AddPolygon(new[]
        {
            new PointF(14f, 2.5f),
            new PointF(24.5f, 6.0f),
            new PointF(23.5f, 17.5f),
            new PointF(14f, 27.5f),
            new PointF(4.5f, 17.5f),
            new PointF(3.5f, 6.0f)
        });
        path.CloseFigure();
        return path;
    }
}
