using System.Text.Json;
using InfraWatch.Api.Configuration;
using InfraWatch.Api.Data;
using InfraWatch.Api.Domain.Entities;
using InfraWatch.Api.Security;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace InfraWatch.Api.Services;

public sealed class HardwareChangeDetectionService(
    InfraWatchDbContext db,
    IOptions<ChangeDetectionOptions> options,
    AlertEngineService alertEngine)
{
    private readonly ChangeDetectionOptions _options = options.Value;

    private static readonly HashSet<string> GenericSerialValues = new(StringComparer.OrdinalIgnoreCase)
    {
        "", "none", "n/a", "na", "null", "unknown", "default string",
        "to be filled by o.e.m.", "to be filled by oem", "system serial number",
        "not specified", "not available", "0", "00000000", "000000000000",
        "123456789", "ffffffff", "xxxxxxxx", "chassis serial number", "oem"
    };

    private static readonly string[] VirtualKeywords =
    {
        "hyper-v", "vmware", "virtualbox", "virtio", "tap-windows", "wireguard",
        "vpn", "loopback", "wan miniport", "teredo", "isatap", "bluetooth", "microsoft wi-fi direct"
    };

    public static string? NormalizeSerial(string? serial)
    {
        if (string.IsNullOrWhiteSpace(serial))
            return null;

        var trimmed = serial.Trim();
        if (GenericSerialValues.Contains(trimmed))
            return null;

        // Se todos os caracteres forem zeros ou 'F' ou 'X'
        if (trimmed.All(c => c is '0' or 'f' or 'F' or 'x' or 'X' or '-' or '_'))
            return null;

        return trimmed.ToUpperInvariant();
    }

    public bool ShouldIgnoreComponent(HardwareComponentDto item)
    {
        if (_options.IgnoreRemovableUsb && item.Category == HardwareComponentCategory.UsbPeripheral)
            return true;

        if (_options.IgnoreVirtualAdapters && item.Category == HardwareComponentCategory.NetworkAdapter)
        {
            var combined = $"{item.Name} {item.Model} {item.Manufacturer}".ToLowerInvariant();
            if (VirtualKeywords.Any(k => combined.Contains(k, StringComparison.Ordinal)))
                return true;
        }

        if (item.Attributes is not null &&
            item.Attributes.TryGetValue("IsRemovable", out var rem) &&
            string.Equals(rem, "true", StringComparison.OrdinalIgnoreCase) &&
            _options.IgnoreRemovableUsb)
        {
            return true;
        }

        return false;
    }

    public async Task<InventoryChange?> DetectChangesAsync(
        Device device,
        HardwareSnapshot snapshot,
        IReadOnlyList<HardwareComponentDto> incomingRaw,
        CancellationToken ct = default)
    {
        var official = await db.OfficialInventories.FirstOrDefaultAsync(o => o.DeviceId == device.Id, ct);
        if (official is null)
            return null; // Ainda não existe baseline oficial aprovado

        var baseline = JsonSerializer.Deserialize<List<HardwareComponentDto>>(official.ComponentsJson)
                       ?? new List<HardwareComponentDto>();

        var baselineFiltered = baseline.Where(c => !ShouldIgnoreComponent(c)).ToList();
        var incomingFiltered = incomingRaw.Where(c => !ShouldIgnoreComponent(c)).ToList();

        var detectedItems = CompareComponents(baselineFiltered, incomingFiltered, snapshot.IsPartial);
        if (detectedItems.Count == 0)
            return null;

        // Fingerprint determinístico para evitar duplicação de ocorrências abertas
        var fingerprintPayload = string.Join("|", detectedItems
            .OrderBy(i => i.Category)
            .ThenBy(i => i.ComponentKey)
            .ThenBy(i => i.ChangeType)
            .Select(i => $"{i.Category}:{i.ChangeType}:{i.ComponentKey}:{i.Description}"));
        var fingerprint = PasswordHasher.ComputeSha256Hex(fingerprintPayload);

        var openStatuses = new[]
        {
            HardwareChangeStatus.Detected,
            HardwareChangeStatus.AwaitingConfirmation,
            HardwareChangeStatus.AwaitingAnalysis,
            HardwareChangeStatus.Investigating
        };

        var existingOpen = await db.InventoryChanges
            .Include(c => c.Items)
            .FirstOrDefaultAsync(c =>
                c.DeviceId == device.Id &&
                c.Fingerprint == fingerprint &&
                openStatuses.Contains(c.Status), ct);

        var now = DateTimeOffset.UtcNow;

        if (existingOpen is not null)
        {
            existingOpen.ConfirmationCount += 1;
            existingOpen.LastObservedAtUtc = now;
            existingOpen.HardwareSnapshotId = snapshot.Id;

            if (existingOpen.Status == HardwareChangeStatus.AwaitingConfirmation &&
                existingOpen.ConfirmationCount >= existingOpen.RequiredConfirmations)
            {
                existingOpen.Status = HardwareChangeStatus.AwaitingAnalysis;
            }

            await db.SaveChangesAsync(ct);
            return existingOpen;
        }

        var requiredConfirmations = Math.Max(1, _options.RequiredConfirmations);
        var avgConfidence = detectedItems.Average(i => i.ConfidenceScore);
        var initialStatus = requiredConfirmations > 1
            ? HardwareChangeStatus.AwaitingConfirmation
            : HardwareChangeStatus.AwaitingAnalysis;

        var summary = detectedItems.Count == 1
            ? detectedItems[0].Description
            : $"{detectedItems.Count} alterações de hardware detectadas em {device.Hostname}.";

        var change = new InventoryChange
        {
            TenantId = device.TenantId,
            DeviceId = device.Id,
            HardwareSnapshotId = snapshot.Id,
            Status = initialStatus,
            Summary = summary.Length > 300 ? summary[..300] : summary,
            ConfidenceScore = Math.Round(avgConfidence, 2),
            ConfirmationCount = 1,
            RequiredConfirmations = requiredConfirmations,
            DetectedAtUtc = now,
            LastObservedAtUtc = now,
            Fingerprint = fingerprint,
            Version = 1
        };

        foreach (var item in detectedItems)
        {
            item.TenantId = device.TenantId;
            item.InventoryChangeId = change.Id;
            change.Items.Add(item);
        }

        db.InventoryChanges.Add(change);
        await db.SaveChangesAsync(ct);

        await alertEngine.TriggerHardwareChangeAlertAsync(device, change, ct);
        return change;
    }

    private static List<InventoryChangeItem> CompareComponents(
        List<HardwareComponentDto> baseline,
        List<HardwareComponentDto> incoming,
        bool isPartial)
    {
        var results = new List<InventoryChangeItem>();
        var matchedBaseline = new HashSet<int>();
        var matchedIncoming = new HashSet<int>();

        // 1. Casamento por Serial normalizado (mais confiável)
        for (var i = 0; i < incoming.Count; i++)
        {
            var inc = incoming[i];
            var incSerial = NormalizeSerial(inc.SerialNumber);
            if (incSerial is null) continue;

            for (var b = 0; b < baseline.Count; b++)
            {
                if (matchedBaseline.Contains(b)) continue;
                var bas = baseline[b];
                if (bas.Category != inc.Category) continue;

                var basSerial = NormalizeSerial(bas.SerialNumber);
                if (basSerial is not null && string.Equals(basSerial, incSerial, StringComparison.OrdinalIgnoreCase))
                {
                    matchedBaseline.Add(b);
                    matchedIncoming.Add(i);
                    CheckInPlaceModifications(bas, inc, results, 0.98);
                    break;
                }
            }
        }

        // 2. Casamento por ComponentKey / SlotOrLocation
        for (var i = 0; i < incoming.Count; i++)
        {
            if (matchedIncoming.Contains(i)) continue;
            var inc = incoming[i];

            for (var b = 0; b < baseline.Count; b++)
            {
                if (matchedBaseline.Contains(b)) continue;
                var bas = baseline[b];
                if (bas.Category != inc.Category) continue;

                var sameKey = !string.IsNullOrWhiteSpace(inc.ComponentKey) &&
                              string.Equals(bas.ComponentKey, inc.ComponentKey, StringComparison.OrdinalIgnoreCase);
                var sameSlot = !string.IsNullOrWhiteSpace(inc.SlotOrLocation) &&
                               string.Equals(bas.SlotOrLocation, inc.SlotOrLocation, StringComparison.OrdinalIgnoreCase);

                if (sameKey || sameSlot)
                {
                    matchedBaseline.Add(b);
                    matchedIncoming.Add(i);

                    var basSerial = NormalizeSerial(bas.SerialNumber);
                    var incSerial = NormalizeSerial(inc.SerialNumber);

                    if (basSerial is not null && incSerial is not null &&
                        !string.Equals(basSerial, incSerial, StringComparison.OrdinalIgnoreCase))
                    {
                        var sameModelAndCap = string.Equals(bas.Model, inc.Model, StringComparison.OrdinalIgnoreCase) &&
                                              bas.CapacityBytes == inc.CapacityBytes;
                        results.Add(BuildChangeItem(
                            inc.Category,
                            sameModelAndCap ? HardwareChangeType.SerialChanged : HardwareChangeType.Replaced,
                            inc.ComponentKey,
                            inc.Name,
                            bas,
                            inc,
                            sameModelAndCap
                                ? $"Substituição detectada (mesmo modelo/capacidade com serial diferente: {basSerial} -> {incSerial}) em {inc.Name}."
                                : $"Componente substituído: {bas.Name} ({basSerial}) -> {inc.Name} ({incSerial}).",
                            0.97));
                    }
                    else if (!string.Equals(bas.Model, inc.Model, StringComparison.OrdinalIgnoreCase))
                    {
                        results.Add(BuildChangeItem(
                            inc.Category,
                            HardwareChangeType.Replaced,
                            inc.ComponentKey,
                            inc.Name,
                            bas,
                            inc,
                            $"Modelo alterado em {inc.SlotOrLocation ?? inc.ComponentKey}: {bas.Model ?? bas.Name} -> {inc.Model ?? inc.Name}.",
                            0.92));
                    }
                    else if (bas.CapacityBytes != inc.CapacityBytes && (bas.CapacityBytes.HasValue || inc.CapacityBytes.HasValue))
                    {
                        results.Add(BuildChangeItem(
                            inc.Category,
                            HardwareChangeType.CapacityChanged,
                            inc.ComponentKey,
                            inc.Name,
                            bas,
                            inc,
                            $"Capacidade alterada em {inc.Name}: {FormatBytes(bas.CapacityBytes)} -> {FormatBytes(inc.CapacityBytes)}.",
                            0.93));
                    }
                    else
                    {
                        CheckInPlaceModifications(bas, inc, results, 0.90);
                    }

                    break;
                }
            }
        }

        // 3. Casamento residual por Categoria + Modelo + Capacidade (quando serial ausente/genérico)
        for (var i = 0; i < incoming.Count; i++)
        {
            if (matchedIncoming.Contains(i)) continue;
            var inc = incoming[i];

            for (var b = 0; b < baseline.Count; b++)
            {
                if (matchedBaseline.Contains(b)) continue;
                var bas = baseline[b];
                if (bas.Category != inc.Category) continue;

                var sameModel = string.Equals(bas.Model ?? bas.Name, inc.Model ?? inc.Name, StringComparison.OrdinalIgnoreCase);
                var sameCap = bas.CapacityBytes == inc.CapacityBytes;
                if (sameModel && sameCap)
                {
                    matchedBaseline.Add(b);
                    matchedIncoming.Add(i);
                    CheckInPlaceModifications(bas, inc, results, 0.80);
                    break;
                }
            }
        }

        // 4. Não casados no incoming -> Adições
        for (var i = 0; i < incoming.Count; i++)
        {
            if (matchedIncoming.Contains(i)) continue;
            var inc = incoming[i];
            results.Add(BuildChangeItem(
                inc.Category,
                HardwareChangeType.Added,
                inc.ComponentKey,
                inc.Name,
                null,
                inc,
                $"Novo componente detectado ({inc.Category}): {inc.Name} {inc.Model}.".Trim(),
                NormalizeSerial(inc.SerialNumber) is not null ? 0.94 : 0.82));
        }

        // 5. Não casados no baseline -> Remoções (NUNCA em coleta parcial!)
        if (!isPartial)
        {
            for (var b = 0; b < baseline.Count; b++)
            {
                if (matchedBaseline.Contains(b)) continue;
                var bas = baseline[b];
                results.Add(BuildChangeItem(
                    bas.Category,
                    HardwareChangeType.Removed,
                    bas.ComponentKey,
                    bas.Name,
                    bas,
                    null,
                    $"Componente removido ({bas.Category}): {bas.Name} {bas.Model}.".Trim(),
                    NormalizeSerial(bas.SerialNumber) is not null ? 0.95 : 0.80));
            }
        }

        return results;
    }

    private static void CheckInPlaceModifications(
        HardwareComponentDto bas,
        HardwareComponentDto inc,
        List<InventoryChangeItem> results,
        double confidence)
    {
        // Monitores não possuem slot físico fixo — o Windows renumera DISPLAY-1..N de forma não determinística.
        if (inc.Category != HardwareComponentCategory.Monitor &&
            !string.IsNullOrWhiteSpace(bas.SlotOrLocation) &&
            !string.IsNullOrWhiteSpace(inc.SlotOrLocation) &&
            !string.Equals(bas.SlotOrLocation, inc.SlotOrLocation, StringComparison.OrdinalIgnoreCase))
        {
            results.Add(BuildChangeItem(
                inc.Category,
                HardwareChangeType.SlotChanged,
                inc.ComponentKey,
                inc.Name,
                bas,
                inc,
                $"Componente {inc.Name} mudou de slot/localização: {bas.SlotOrLocation} -> {inc.SlotOrLocation}.",
                confidence));
        }

        if (!string.IsNullOrWhiteSpace(bas.FirmwareVersion) &&
            !string.IsNullOrWhiteSpace(inc.FirmwareVersion) &&
            !string.Equals(bas.FirmwareVersion, inc.FirmwareVersion, StringComparison.OrdinalIgnoreCase))
        {
            var isBios = inc.Category is HardwareComponentCategory.Bios or HardwareComponentCategory.Motherboard;
            results.Add(BuildChangeItem(
                inc.Category,
                isBios ? HardwareChangeType.BiosUpdated : HardwareChangeType.FirmwareChanged,
                inc.ComponentKey,
                inc.Name,
                bas,
                inc,
                isBios
                    ? $"BIOS atualizada em {inc.Name}: {bas.FirmwareVersion} -> {inc.FirmwareVersion}."
                    : $"Firmware atualizado em {inc.Name}: {bas.FirmwareVersion} -> {inc.FirmwareVersion}.",
                0.96));
        }
    }

    private static InventoryChangeItem BuildChangeItem(
        HardwareComponentCategory category,
        HardwareChangeType type,
        string componentKey,
        string componentName,
        HardwareComponentDto? prev,
        HardwareComponentDto? next,
        string description,
        double confidence)
    {
        return new InventoryChangeItem
        {
            Category = category,
            ChangeType = type,
            ComponentKey = string.IsNullOrWhiteSpace(componentKey) ? componentName : componentKey,
            ComponentName = componentName,
            PreviousValueJson = prev is null ? null : JsonSerializer.Serialize(prev),
            NewValueJson = next is null ? null : JsonSerializer.Serialize(next),
            Description = description.Length > 500 ? description[..500] : description,
            ConfidenceScore = confidence
        };
    }

    private static string FormatBytes(long? bytes)
    {
        if (!bytes.HasValue || bytes.Value <= 0) return "N/D";
        double val = bytes.Value;
        string[] units = { "B", "KB", "MB", "GB", "TB" };
        var idx = 0;
        while (val >= 1024 && idx < units.Length - 1)
        {
            val /= 1024;
            idx++;
        }
        return $"{val:0.##} {units[idx]}";
    }
}
