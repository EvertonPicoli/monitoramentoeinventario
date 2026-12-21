using System.Globalization;
using System.Text;
using System.Text.Json;
using InfraWatch.Api.Dtos;

namespace InfraWatch.Api.Services;

/// <summary>
/// Integração com VictoriaMetrics (single-node) como motor principal de séries temporais.
/// Utiliza o protocolo Prometheus import/query_range com fallback automático para o banco relacional.
/// </summary>
public sealed class VictoriaMetricsService
{
    public const string HttpClientName = "VictoriaMetricsClient";
    private const string DefaultUrl = "http://127.0.0.1:8428";

    private readonly IHttpClientFactory _httpClientFactory;
    private readonly ILogger<VictoriaMetricsService> _logger;
    private readonly string _baseUrl;

    public VictoriaMetricsService(
        IHttpClientFactory httpClientFactory,
        IConfiguration configuration,
        ILogger<VictoriaMetricsService> logger)
    {
        _httpClientFactory = httpClientFactory;
        _logger = logger;

        var configuredUrl = configuration["VictoriaMetrics:Url"];
        _baseUrl = (configuredUrl is null ? DefaultUrl : configuredUrl).Trim().TrimEnd('/');
    }

    public bool IsEnabled => !string.IsNullOrWhiteSpace(_baseUrl);

    public async Task<bool> WriteReadingsAsync(
        Guid deviceId,
        IReadOnlyList<(Guid SensorId, double Value, DateTimeOffset TimestampUtc)> points,
        CancellationToken ct = default)
    {
        if (!IsEnabled || points.Count == 0)
            return false;

        try
        {
            var sb = new StringBuilder(points.Count * 110);
            foreach (var (sensorId, value, timestampUtc) in points)
            {
                if (double.IsNaN(value) || double.IsInfinity(value))
                    continue;

                var timestampMs = timestampUtc.ToUnixTimeMilliseconds();
                sb.Append("infrawatch_sensor{device_id=\"")
                  .Append(deviceId)
                  .Append("\",sensor_id=\"")
                  .Append(sensorId)
                  .Append("\"} ")
                  .Append(value.ToString(CultureInfo.InvariantCulture))
                  .Append(' ')
                  .Append(timestampMs)
                  .Append('\n');
            }

            if (sb.Length == 0)
                return false;

            var client = _httpClientFactory.CreateClient(HttpClientName);
            using var content = new StringContent(sb.ToString(), Encoding.UTF8, "text/plain");
            using var response = await client.PostAsync($"{_baseUrl}/api/v1/import/prometheus", content, ct);

            if (!response.IsSuccessStatusCode)
            {
                _logger.LogDebug(
                    "VictoriaMetrics import retornou status {StatusCode} para o dispositivo {DeviceId}.",
                    (int)response.StatusCode,
                    deviceId);
                return false;
            }

            return true;
        }
        catch (Exception ex)
        {
            _logger.LogDebug(
                ex,
                "Falha ao enviar {Count} leituras para o VictoriaMetrics (dispositivo {DeviceId}).",
                points.Count,
                deviceId);
            return false;
        }
    }

    public async Task<List<TimeSeriesPointDto>?> QueryRangeAsync(
        Guid deviceId,
        Guid sensorId,
        DateTimeOffset fromUtc,
        DateTimeOffset toUtc,
        string step,
        CancellationToken ct = default)
    {
        if (!IsEnabled)
            return null;

        try
        {
            var promQl = $"infrawatch_sensor{{device_id=\"{deviceId}\",sensor_id=\"{sensorId}\"}}";
            var startUnix = fromUtc.ToUnixTimeSeconds();
            var endUnix = toUtc.ToUnixTimeSeconds();
            var url = $"{_baseUrl}/api/v1/query_range?query={Uri.EscapeDataString(promQl)}&start={startUnix}&end={endUnix}&step={Uri.EscapeDataString(step)}";

            var client = _httpClientFactory.CreateClient(HttpClientName);
            using var response = await client.GetAsync(url, ct);

            if (!response.IsSuccessStatusCode)
            {
                _logger.LogDebug(
                    "VictoriaMetrics query_range retornou status {StatusCode} para sensor {SensorId}.",
                    (int)response.StatusCode,
                    sensorId);
                return null;
            }

            await using var stream = await response.Content.ReadAsStreamAsync(ct);
            using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: ct);

            if (!doc.RootElement.TryGetProperty("data", out var dataEl) ||
                !dataEl.TryGetProperty("result", out var resultEl) ||
                resultEl.ValueKind != JsonValueKind.Array ||
                resultEl.GetArrayLength() == 0)
            {
                return null;
            }

            var firstSeries = resultEl[0];
            if (!firstSeries.TryGetProperty("values", out var valuesEl) ||
                valuesEl.ValueKind != JsonValueKind.Array)
            {
                return null;
            }

            var points = new List<TimeSeriesPointDto>(valuesEl.GetArrayLength());
            foreach (var entry in valuesEl.EnumerateArray())
            {
                if (entry.ValueKind != JsonValueKind.Array || entry.GetArrayLength() < 2)
                    continue;

                if (!entry[0].TryGetDouble(out var unixSeconds))
                    continue;

                double? numericValue = null;
                if (entry[1].ValueKind == JsonValueKind.String &&
                    double.TryParse(entry[1].GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed) &&
                    !double.IsNaN(parsed) &&
                    !double.IsInfinity(parsed))
                {
                    numericValue = parsed;
                }
                else if (entry[1].ValueKind == JsonValueKind.Number &&
                         entry[1].TryGetDouble(out var numParsed) &&
                         !double.IsNaN(numParsed) &&
                         !double.IsInfinity(numParsed))
                {
                    numericValue = numParsed;
                }

                if (!numericValue.HasValue)
                    continue;

                var ts = DateTimeOffset.FromUnixTimeMilliseconds((long)Math.Round(unixSeconds * 1000d));
                points.Add(new TimeSeriesPointDto(ts, numericValue.Value, numericValue.Value, numericValue.Value, 1));
            }

            return points.Count > 0 ? points : null;
        }
        catch (Exception ex)
        {
            _logger.LogDebug(
                ex,
                "Falha ao consultar séries temporais no VictoriaMetrics para o sensor {SensorId}.",
                sensorId);
            return null;
        }
    }
}
