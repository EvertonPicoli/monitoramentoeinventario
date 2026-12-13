using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;

namespace InfraWatch.Agent.Core.Normalization;

public static partial class SensorNormalization
{
    private static readonly HashSet<string> GenericPlaceholders = new(StringComparer.OrdinalIgnoreCase)
    {
        "to be filled by o.e.m.",
        "to be filled by oem",
        "default string",
        "none",
        "n/a",
        "na",
        "not specified",
        "not available",
        "unknown",
        "system serial number",
        "chassis serial number",
        "baseboard serial number",
        "00000000",
        "00000000-0000-0000-0000-000000000000",
        "ffffffff-ffff-ffff-ffff-ffffffffffff",
        "123456789",
        "0123456789",
        "empty",
        "null",
        "-"
    };

    /// <summary>
    /// Normaliza números de série ausentes ou genéricos de OEM para null, evitando falsos positivos no inventário.
    /// </summary>
    public static string? NormalizeSerialNumber(string? rawSerial)
    {
        if (string.IsNullOrWhiteSpace(rawSerial))
        {
            return null;
        }

        var trimmed = WhitespaceRegex().Replace(rawSerial.Trim(), " ");
        if (trimmed.Length == 0 || GenericPlaceholders.Contains(trimmed))
        {
            return null;
        }

        // Rejeita strings compostas apenas por zeros, 'F's ou pontuação
        var alphanumeric = NonAlphanumericRegex().Replace(trimmed, string.Empty);
        if (alphanumeric.Length == 0 ||
            alphanumeric.All(c => c == '0') ||
            alphanumeric.All(c => c is 'f' or 'F'))
        {
            return null;
        }

        return trimmed;
    }

    public static string? NormalizeText(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        var trimmed = WhitespaceRegex().Replace(value.Trim(), " ");
        if (GenericPlaceholders.Contains(trimmed))
        {
            return null;
        }

        return trimmed;
    }

    /// <summary>
    /// Gera uma chave estável e determinística para um sensor.
    /// </summary>
    public static string BuildSensorKey(string provider, string hardwarePath, string sensorType, string sensorName)
    {
        var normalized = string.Join(
            ":",
            Slugify(provider),
            Slugify(hardwarePath),
            Slugify(sensorType),
            Slugify(sensorName));

        if (normalized.Length <= 180)
        {
            return normalized;
        }

        var hash = ComputeShortHash(normalized);
        return $"{normalized[..160]}:{hash}";
    }

    /// <summary>
    /// Gera uma chave estável e determinística para um componente de hardware.
    /// </summary>
    public static string BuildComponentKey(
        HardwareComponentCategory category,
        string? slotOrLocation,
        string? serialNumber,
        string? modelOrName)
    {
        var serial = NormalizeSerialNumber(serialNumber);
        var identityPart = serial ?? NormalizeText(modelOrName) ?? "unknown";
        var slotPart = NormalizeText(slotOrLocation) ?? "default";

        var raw = $"{category.ToString().ToLowerInvariant()}:{Slugify(slotPart)}:{Slugify(identityPart)}";
        if (raw.Length <= 180)
        {
            return raw;
        }

        return $"{raw[..160]}:{ComputeShortHash(raw)}";
    }

    /// <summary>
    /// Constrói uma leitura de sensor garantindo que leituras indisponíveis ou inválidas NUNCA virem zero.
    /// </summary>
    public static SensorReadingDto CreateReading(
        string sensorKey,
        double? rawValue,
        DateTimeOffset? collectedAtUtc = null,
        SensorAvailabilityState availabilityWhenMissing = SensorAvailabilityState.Unavailable,
        string? statusMessage = null)
    {
        var timestamp = collectedAtUtc ?? DateTimeOffset.UtcNow;

        if (!rawValue.HasValue)
        {
            var state = availabilityWhenMissing == SensorAvailabilityState.Available
                ? SensorAvailabilityState.Unavailable
                : availabilityWhenMissing;

            return new SensorReadingDto
            {
                SensorKey = sensorKey,
                CollectedAtUtc = timestamp,
                NumericValue = null,
                AvailabilityState = state,
                Quality = SensorQuality.Unknown,
                StatusMessage = statusMessage ?? "Leitura indisponível no hardware ou sistema operacional."
            };
        }

        if (double.IsNaN(rawValue.Value) || double.IsInfinity(rawValue.Value))
        {
            return new SensorReadingDto
            {
                SensorKey = sensorKey,
                CollectedAtUtc = timestamp,
                NumericValue = null,
                AvailabilityState = SensorAvailabilityState.InvalidReading,
                Quality = SensorQuality.Bad,
                StatusMessage = statusMessage ?? "Valor numérico inválido (NaN/Infinity) descartado."
            };
        }

        return new SensorReadingDto
        {
            SensorKey = sensorKey,
            CollectedAtUtc = timestamp,
            NumericValue = Math.Round(rawValue.Value, 4),
            AvailabilityState = SensorAvailabilityState.Available,
            Quality = SensorQuality.Good,
            StatusMessage = statusMessage
        };
    }

    /// <summary>
    /// Cria leitura explicitamente indisponível (garante NumericValue = null e AvailabilityState != Available).
    /// </summary>
    public static SensorReadingDto CreateUnavailableReading(
        string sensorKey,
        SensorAvailabilityState state,
        string? statusMessage = null,
        DateTimeOffset? collectedAtUtc = null)
    {
        if (state == SensorAvailabilityState.Available)
        {
            state = SensorAvailabilityState.Unavailable;
        }

        return new SensorReadingDto
        {
            SensorKey = sensorKey,
            CollectedAtUtc = collectedAtUtc ?? DateTimeOffset.UtcNow,
            NumericValue = null,
            AvailabilityState = state,
            Quality = state == SensorAvailabilityState.ReadError ? SensorQuality.Bad : SensorQuality.Unknown,
            StatusMessage = statusMessage
        };
    }

    public static string ComputeMachineFingerprint(params string?[] components)
    {
        var normalized = components
            .Select(NormalizeText)
            .Where(x => !string.IsNullOrWhiteSpace(x))
            .Select(x => x!.ToUpperInvariant());

        var payload = string.Join("|", normalized);
        if (string.IsNullOrWhiteSpace(payload))
        {
            payload = $"{Environment.MachineName}|{Environment.OSVersion.VersionString}";
        }

        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(payload));
        return Convert.ToHexString(bytes).ToLowerInvariant();
    }

    private static string Slugify(string input)
    {
        if (string.IsNullOrWhiteSpace(input))
        {
            return "unknown";
        }

        var lower = input.Trim().ToLowerInvariant();
        var slug = InvalidSlugCharsRegex().Replace(lower, "_").Trim('_');
        return string.IsNullOrEmpty(slug) ? "unknown" : slug;
    }

    private static string ComputeShortHash(string input)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        return Convert.ToHexString(bytes)[..12].ToLowerInvariant();
    }

    [GeneratedRegex(@"\s+")]
    private static partial Regex WhitespaceRegex();

    [GeneratedRegex(@"[^a-zA-Z0-9]")]
    private static partial Regex NonAlphanumericRegex();

    [GeneratedRegex(@"[^a-z0-9\-/\.]+")]
    private static partial Regex InvalidSlugCharsRegex();
}
