using System.Runtime.Versioning;
using Microsoft.Win32;

namespace InfraWatch.Agent.Core.Security;

/// <summary>
/// Gerencia políticas nativas do Windows para bloqueio/liberação exclusiva de armazenamento removível USB (pendrives).
/// Nunca altera dispositivos HID (mouse, teclado), webcams ou impressoras.
/// </summary>
[SupportedOSPlatform("windows")]
public static class UsbStoragePolicyManager
{
    private const string UsbStorServiceKey = @"SYSTEM\CurrentControlSet\Services\USBSTOR";
    private const string RemovableStoragePolicyKey =
        @"SOFTWARE\Policies\Microsoft\Windows\RemovableStorageDevices\{53f5630d-b6bf-11d0-94f2-00a0c91efb8b}";

    /// <summary>
    /// Aplica a política de bloqueio ou liberação de armazenamento removível USB.
    /// </summary>
    /// <param name="blocked">True para bloquear pendrives; false para permitir.</param>
    /// <returns>Tupla indicando sucesso e eventual mensagem de erro.</returns>
    public static (bool Success, string? Error) ApplyUsbStoragePolicy(bool blocked)
    {
        try
        {
            using (var usbStorKey = Registry.LocalMachine.OpenSubKey(UsbStorServiceKey, writable: true))
            {
                if (usbStorKey is null)
                {
                    return (false, $"Chave de registro não encontrada: HKLM\\{UsbStorServiceKey}");
                }

                // 4 = Disabled (bloqueado), 3 = Manual/Demand (habilitado)
                usbStorKey.SetValue("Start", blocked ? 4 : 3, RegistryValueKind.DWord);
            }

            using (var policyKey = Registry.LocalMachine.CreateSubKey(RemovableStoragePolicyKey, writable: true))
            {
                if (policyKey is null)
                {
                    return (false, $"Não foi possível abrir/criar a chave: HKLM\\{RemovableStoragePolicyKey}");
                }

                // 1 = Deny_All (bloqueado), 0 = permitido
                policyKey.SetValue("Deny_All", blocked ? 1 : 0, RegistryValueKind.DWord);
            }

            return (true, null);
        }
        catch (UnauthorizedAccessException)
        {
            return (false, "Permissão negada ao alterar o registro do Windows. Execute como Administrador (elevação UAC).");
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }
}
