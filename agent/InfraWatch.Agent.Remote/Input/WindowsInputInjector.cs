using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using InfraWatch.Agent.Remote.Capture;
using InfraWatch.Contracts.Remote;
using Microsoft.Extensions.Logging;

namespace InfraWatch.Agent.Remote.Input;

[SupportedOSPlatform("windows")]
public sealed class WindowsInputInjector
{
    private const uint InputMouse = 0;
    private const uint InputKeyboard = 1;

    private const uint MouseEventfMove = 0x0001;
    private const uint MouseEventfLeftDown = 0x0002;
    private const uint MouseEventfLeftUp = 0x0004;
    private const uint MouseEventfRightDown = 0x0008;
    private const uint MouseEventfRightUp = 0x0010;
    private const uint MouseEventfMiddleDown = 0x0020;
    private const uint MouseEventfMiddleUp = 0x0040;
    private const uint MouseEventfWheel = 0x0800;
    private const uint MouseEventfVirtualDesk = 0x4000;
    private const uint MouseEventfAbsolute = 0x8000;

    private const uint KeyEventfExtendedKey = 0x0001;
    private const uint KeyEventfKeyUp = 0x0002;

    private const uint MapVkToVsc = 0;

    private const ushort VkTab = 0x09;
    private const ushort VkEscape = 0x1B;
    private const ushort VkLWin = 0x5B;
    private const ushort VkLControl = 0xA2;
    private const ushort VkLShift = 0xA0;
    private const ushort VkLMenu = 0xA4; // Left Alt
    private const ushort VkF4 = 0x73;
    private const ushort VkD = 0x44;

    private readonly WindowsScreenCapture _screenCapture;
    private readonly ILogger<WindowsInputInjector>? _logger;

    public WindowsInputInjector(
        WindowsScreenCapture screenCapture,
        ILogger<WindowsInputInjector>? logger = null)
    {
        _screenCapture = screenCapture;
        _logger = logger;
    }

    public static (int AbsX, int AbsY) CalculateAbsoluteMouseCoordinates(
        double normalizedX,
        double normalizedY,
        MonitorBounds targetMonitor,
        VirtualScreenBounds virtualScreen)
    {
        var clampedX = Math.Clamp(normalizedX, 0.0, 1.0);
        var clampedY = Math.Clamp(normalizedY, 0.0, 1.0);

        var monitorSpanX = Math.Max(1, targetMonitor.Width - 1);
        var monitorSpanY = Math.Max(1, targetMonitor.Height - 1);

        var pixelX = targetMonitor.Left + (clampedX * monitorSpanX);
        var pixelY = targetMonitor.Top + (clampedY * monitorSpanY);

        var virtualSpanX = Math.Max(1, virtualScreen.Width - 1);
        var virtualSpanY = Math.Max(1, virtualScreen.Height - 1);

        var absX = (int)Math.Round(((pixelX - virtualScreen.Left) * 65535.0) / virtualSpanX);
        var absY = (int)Math.Round(((pixelY - virtualScreen.Top) * 65535.0) / virtualSpanY);

        return (Math.Clamp(absX, 0, 65535), Math.Clamp(absY, 0, 65535));
    }

    public static bool IsExtendedKey(ushort virtualKeyCode) =>
        virtualKeyCode switch
        {
            0x21 => true, // PageUp (VK_PRIOR)
            0x22 => true, // PageDown (VK_NEXT)
            0x23 => true, // End (VK_END)
            0x24 => true, // Home (VK_HOME)
            0x25 => true, // Left (VK_LEFT)
            0x26 => true, // Up (VK_UP)
            0x27 => true, // Right (VK_RIGHT)
            0x28 => true, // Down (VK_DOWN)
            0x2C => true, // PrintScreen (VK_SNAPSHOT)
            0x2D => true, // Insert (VK_INSERT)
            0x2E => true, // Delete (VK_DELETE)
            0x5B => true, // Left Win (VK_LWIN)
            0x5C => true, // Right Win (VK_RWIN)
            0x5D => true, // Context Menu (VK_APPS)
            0x6F => true, // Numpad Divide (VK_DIVIDE)
            0x90 => true, // NumLock (VK_NUMLOCK)
            0xA3 => true, // Right Ctrl (VK_RCONTROL)
            0xA5 => true, // Right Alt (VK_RMENU)
            _ => false
        };

    public bool Inject(RemoteInputEventDto input, int monitorIndex = 0)
    {
        return input.InputType switch
        {
            RemoteInputType.MouseMove => InjectMouseMove(input, monitorIndex),
            RemoteInputType.MouseDown => InjectMouseButton(input, monitorIndex, isDown: true),
            RemoteInputType.MouseUp => InjectMouseButton(input, monitorIndex, isDown: false),
            RemoteInputType.MouseWheel => InjectMouseWheel(input),
            RemoteInputType.KeyDown => InjectKey(input.VirtualKeyCode, isKeyUp: false),
            RemoteInputType.KeyUp => InjectKey(input.VirtualKeyCode, isKeyUp: true),
            RemoteInputType.SpecialKey => InjectSpecialKey(input.Key),
            _ => false
        };
    }

    private bool InjectMouseMove(RemoteInputEventDto input, int monitorIndex)
    {
        if (!TryResolveAbsolutePosition(input.NormalizedX, input.NormalizedY, monitorIndex, out var absX, out var absY))
        {
            return false;
        }

        var ev = CreateMouseInput(
            absX,
            absY,
            mouseData: 0,
            flags: MouseEventfMove | MouseEventfAbsolute | MouseEventfVirtualDesk);

        return SendInputs(ev);
    }

    private bool InjectMouseButton(RemoteInputEventDto input, int monitorIndex, bool isDown)
    {
        var buttonFlag = (input.Button, isDown) switch
        {
            (RemoteMouseButton.Left, true) => MouseEventfLeftDown,
            (RemoteMouseButton.Left, false) => MouseEventfLeftUp,
            (RemoteMouseButton.Right, true) => MouseEventfRightDown,
            (RemoteMouseButton.Right, false) => MouseEventfRightUp,
            (RemoteMouseButton.Middle, true) => MouseEventfMiddleDown,
            (RemoteMouseButton.Middle, false) => MouseEventfMiddleUp,
            _ => 0u
        };

        if (buttonFlag == 0)
        {
            return false;
        }

        if (TryResolveAbsolutePosition(input.NormalizedX, input.NormalizedY, monitorIndex, out var absX, out var absY))
        {
            var moveAndClick = CreateMouseInput(
                absX,
                absY,
                mouseData: 0,
                flags: MouseEventfMove | MouseEventfAbsolute | MouseEventfVirtualDesk | buttonFlag);
            return SendInputs(moveAndClick);
        }

        var clickOnly = CreateMouseInput(0, 0, mouseData: 0, flags: buttonFlag);
        return SendInputs(clickOnly);
    }

    private bool InjectMouseWheel(RemoteInputEventDto input)
    {
        if (input.WheelDelta == 0)
        {
            return true;
        }

        var ev = CreateMouseInput(
            dx: 0,
            dy: 0,
            mouseData: unchecked((uint)input.WheelDelta),
            flags: MouseEventfWheel);

        return SendInputs(ev);
    }

    private bool InjectKey(int virtualKeyCode, bool isKeyUp)
    {
        if (virtualKeyCode is <= 0 or > 254)
        {
            return false;
        }

        var ev = CreateKeyboardInput((ushort)virtualKeyCode, isKeyUp);
        return SendInputs(ev);
    }

    private bool InjectSpecialKey(string? specialKey)
    {
        if (string.IsNullOrWhiteSpace(specialKey))
        {
            return false;
        }

        switch (specialKey.Trim().ToLowerInvariant())
        {
            case "win":
                return SendInputs(
                    CreateKeyboardInput(VkLWin, isKeyUp: false),
                    CreateKeyboardInput(VkLWin, isKeyUp: true));

            case "alttab":
                return SendInputs(
                    CreateKeyboardInput(VkLMenu, isKeyUp: false),
                    CreateKeyboardInput(VkTab, isKeyUp: false),
                    CreateKeyboardInput(VkTab, isKeyUp: true),
                    CreateKeyboardInput(VkLMenu, isKeyUp: true));

            case "esc":
                return SendInputs(
                    CreateKeyboardInput(VkEscape, isKeyUp: false),
                    CreateKeyboardInput(VkEscape, isKeyUp: true));

            case "ctrlshiftesc":
                return SendInputs(
                    CreateKeyboardInput(VkLControl, isKeyUp: false),
                    CreateKeyboardInput(VkLShift, isKeyUp: false),
                    CreateKeyboardInput(VkEscape, isKeyUp: false),
                    CreateKeyboardInput(VkEscape, isKeyUp: true),
                    CreateKeyboardInput(VkLShift, isKeyUp: true),
                    CreateKeyboardInput(VkLControl, isKeyUp: true));

            case "wind":
                return SendInputs(
                    CreateKeyboardInput(VkLWin, isKeyUp: false),
                    CreateKeyboardInput(VkD, isKeyUp: false),
                    CreateKeyboardInput(VkD, isKeyUp: true),
                    CreateKeyboardInput(VkLWin, isKeyUp: true));

            case "altf4":
                return SendInputs(
                    CreateKeyboardInput(VkLMenu, isKeyUp: false),
                    CreateKeyboardInput(VkF4, isKeyUp: false),
                    CreateKeyboardInput(VkF4, isKeyUp: true),
                    CreateKeyboardInput(VkLMenu, isKeyUp: true));

            case "ctrlaltdel":
                return TrySendSas();

            default:
                _logger?.LogWarning("SpecialKey não suportada: {SpecialKey}", specialKey);
                return false;
        }
    }

    private bool TryResolveAbsolutePosition(
        double normalizedX,
        double normalizedY,
        int monitorIndex,
        out int absX,
        out int absY)
    {
        var monitors = _screenCapture.GetMonitorBoundsCached();
        if (monitors.Count == 0)
        {
            absX = 0;
            absY = 0;
            return false;
        }

        var targetMonitor = monitorIndex >= 0 && monitorIndex < monitors.Count
            ? monitors[monitorIndex]
            : monitors.FirstOrDefault(m => m.IsPrimary) ?? monitors[0];

        var virtualScreen = _screenCapture.GetVirtualScreenBounds();
        (absX, absY) = CalculateAbsoluteMouseCoordinates(normalizedX, normalizedY, targetMonitor, virtualScreen);
        return true;
    }

    private static INPUT CreateMouseInput(int dx, int dy, uint mouseData, uint flags) =>
        new()
        {
            type = InputMouse,
            u = new INPUTUNION
            {
                mi = new MOUSEINPUT
                {
                    dx = dx,
                    dy = dy,
                    mouseData = mouseData,
                    dwFlags = flags,
                    time = 0,
                    dwExtraInfo = nint.Zero
                }
            }
        };

    private static INPUT CreateKeyboardInput(ushort vk, bool isKeyUp)
    {
        uint flags = 0;
        if (IsExtendedKey(vk))
        {
            flags |= KeyEventfExtendedKey;
        }

        if (isKeyUp)
        {
            flags |= KeyEventfKeyUp;
        }

        var scanCode = (ushort)MapVirtualKeyW(vk, MapVkToVsc);

        return new INPUT
        {
            type = InputKeyboard,
            u = new INPUTUNION
            {
                ki = new KEYBDINPUT
                {
                    wVk = vk,
                    wScan = scanCode,
                    dwFlags = flags,
                    time = 0,
                    dwExtraInfo = nint.Zero
                }
            }
        };
    }

    private bool TrySendSas()
    {
        try
        {
            SendSAS(asUser: false);
            _logger?.LogInformation("Ctrl+Alt+Del (SAS) enviado via sas.dll SendSAS(false).");
            return true;
        }
        catch (Exception ex)
        {
            _logger?.LogWarning(ex, "Falha ao chamar SendSAS(false). Verifique se SoftwareSASGeneration está habilitado e se o serviço roda como SYSTEM.");
            return false;
        }
    }

    private void AttachToInputDesktop()
    {
        nint hDesk = nint.Zero;
        try
        {
            hDesk = OpenInputDesktop(0, false, 0x01FF);
            if (hDesk != nint.Zero)
            {
                SetThreadDesktop(hDesk);
            }
        }
        catch
        {
            // Mantém desktop atual se não for possível alternar
        }
        finally
        {
            if (hDesk != nint.Zero)
            {
                CloseDesktop(hDesk);
            }
        }
    }

    private bool SendInputs(params INPUT[] inputs)
    {
        if (inputs.Length == 0)
        {
            return true;
        }

        AttachToInputDesktop();
        var sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf<INPUT>());
        if (sent == 0)
        {
            var err = Marshal.GetLastWin32Error();
            _logger?.LogDebug("SendInput retornou 0 (Win32Error={ErrorCode}).", err);
            return false;
        }

        return sent == inputs.Length;
    }

    [DllImport("sas.dll")]
    private static extern void SendSAS([MarshalAs(UnmanagedType.Bool)] bool asUser);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern nint OpenInputDesktop(uint dwFlags, [MarshalAs(UnmanagedType.Bool)] bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetThreadDesktop(nint hDesktop);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CloseDesktop(nint hDesktop);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint nInputs, [In] INPUT[] pInputs, int cbSize);

    [DllImport("user32.dll")]
    private static extern uint MapVirtualKeyW(uint uCode, uint uMapType);

    [StructLayout(LayoutKind.Sequential)]
    private struct INPUT
    {
        public uint type;
        public INPUTUNION u;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct INPUTUNION
    {
        [FieldOffset(0)]
        public MOUSEINPUT mi;

        [FieldOffset(0)]
        public KEYBDINPUT ki;

        [FieldOffset(0)]
        public HARDWAREINPUT hi;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MOUSEINPUT
    {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public nint dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KEYBDINPUT
    {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public nint dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct HARDWAREINPUT
    {
        public uint uMsg;
        public ushort wParamL;
        public ushort wParamH;
    }
}
