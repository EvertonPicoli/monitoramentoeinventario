using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Agent.Core.Configuration;
using InfraWatch.Agent.Core.Models;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Processes;
using InfraWatch.Contracts.Storage;
using InfraWatch.Contracts.Tickets;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace InfraWatch.Agent.Transport.Http;

public sealed class HttpAgentTransport : IAgentTransport
{
    public const string AgentIdHeader = "X-Agent-Id";
    public const string AgentCredentialHeader = "X-Agent-Credential";
    public const string IdempotencyKeyHeader = "X-Idempotency-Key";

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly HttpClient _httpClient;
    private readonly AgentOptions _options;
    private readonly ILogger<HttpAgentTransport> _logger;

    public HttpAgentTransport(
        HttpClient httpClient,
        IOptions<AgentOptions> options,
        ILogger<HttpAgentTransport> logger)
    {
        _httpClient = httpClient;
        _options = options.Value;
        _logger = logger;
    }

    public Task<AgentEnrollResponse> EnrollAsync(AgentEnrollRequest request, CancellationToken cancellationToken = default) =>
        SendJsonAsync<AgentEnrollRequest, AgentEnrollResponse>(
            HttpMethod.Post,
            "enroll",
            request,
            identity: null,
            idempotencyKey: null,
            useGzip: false,
            cancellationToken);

    public Task<AgentHeartbeatResponse> SendHeartbeatAsync(AgentIdentity identity, AgentHeartbeatRequest request, CancellationToken cancellationToken = default) =>
        SendJsonAsync<AgentHeartbeatRequest, AgentHeartbeatResponse>(
            HttpMethod.Post,
            "heartbeat",
            request,
            identity,
            idempotencyKey: null,
            useGzip: false,
            cancellationToken);

    public Task SendTelemetryAsync(AgentIdentity identity, TelemetryBatchRequest request, CancellationToken cancellationToken = default) =>
        SendJsonNoContentAsync(
            HttpMethod.Post,
            "telemetry",
            request,
            identity,
            idempotencyKey: request.BatchId.ToString("D"),
            useGzip: true,
            cancellationToken);

    public Task SendInventoryAsync(AgentIdentity identity, InventorySnapshotRequest request, CancellationToken cancellationToken = default) =>
        SendJsonNoContentAsync(
            HttpMethod.Post,
            "inventory",
            request,
            identity,
            idempotencyKey: request.SnapshotId.ToString("D"),
            useGzip: true,
            cancellationToken);

    public Task SendEventsAsync(AgentIdentity identity, EventsBatchRequest request, CancellationToken cancellationToken = default) =>
        SendJsonNoContentAsync(
            HttpMethod.Post,
            "events",
            request,
            identity,
            idempotencyKey: request.BatchId.ToString("D"),
            useGzip: true,
            cancellationToken);

    public Task<AgentConfigurationResponse> GetConfigurationAsync(AgentIdentity identity, CancellationToken cancellationToken = default) =>
        SendGetJsonAsync<AgentConfigurationResponse>("configuration", identity, cancellationToken);

    public Task SendDiagnosticsAsync(AgentIdentity identity, AgentDiagnosticsRequest request, CancellationToken cancellationToken = default) =>
        SendJsonNoContentAsync(
            HttpMethod.Post,
            "diagnostics",
            request,
            identity,
            idempotencyKey: null,
            useGzip: true,
            cancellationToken);

    public Task SendDiskHealthAsync(DiskHealthBatchRequest request, AgentIdentity identity, CancellationToken cancellationToken = default) =>
        SendJsonNoContentAsync(
            HttpMethod.Post,
            "disk-health",
            request,
            identity,
            idempotencyKey: request.BatchId.ToString("D"),
            useGzip: true,
            cancellationToken);

    public Task SendProcessesAsync(ProcessSnapshotBatchRequest request, AgentIdentity identity, CancellationToken cancellationToken = default) =>
        SendJsonNoContentAsync(
            HttpMethod.Post,
            "processes",
            request,
            identity,
            idempotencyKey: request.BatchId.ToString("D"),
            useGzip: true,
            cancellationToken);

    public Task SendUpdateStatusAsync(AgentIdentity identity, AgentUpdateStatusRequest request, CancellationToken cancellationToken = default) =>
        SendJsonNoContentAsync(
            HttpMethod.Post,
            "update-status",
            request,
            identity,
            idempotencyKey: null,
            useGzip: false,
            cancellationToken);

    public Task<SupportTicketDetailDto> OpenSupportTicketAsync(
        AgentIdentity identity,
        OpenSupportTicketRequest request,
        CancellationToken cancellationToken = default) =>
        SendJsonAsync<OpenSupportTicketRequest, SupportTicketDetailDto>(
            HttpMethod.Post,
            "tickets/open",
            request,
            identity,
            idempotencyKey: null,
            useGzip: false,
            cancellationToken);

    public async Task<SupportTicketDetailDto?> GetActiveSupportTicketAsync(
        AgentIdentity identity,
        CancellationToken cancellationToken = default)
    {
        var uri = BuildEndpointUri("tickets/active", identity);

        return await ExecuteWithRetryAsync(async ct =>
        {
            using var msg = new HttpRequestMessage(HttpMethod.Get, uri);
            AttachAgentHeaders(msg, identity, idempotencyKey: null);

            using var response = await _httpClient.SendAsync(msg, ct);
            if (response.StatusCode is HttpStatusCode.NoContent or HttpStatusCode.NotFound)
            {
                return null;
            }

            await EnsureSuccessOrThrowAsync(response, ct);

            await using var stream = await response.Content.ReadAsStreamAsync(ct);
            return await JsonSerializer.DeserializeAsync<SupportTicketDetailDto>(stream, JsonOptions, ct);
        }, cancellationToken);
    }

    public Task<SupportTicketDetailDto> GetSupportTicketDetailAsync(
        AgentIdentity identity,
        Guid ticketId,
        CancellationToken cancellationToken = default) =>
        SendGetJsonAsync<SupportTicketDetailDto>($"tickets/{ticketId:D}/messages", identity, cancellationToken);

    public Task<SupportTicketMessageDto> SendSupportTicketMessageAsync(
        AgentIdentity identity,
        Guid ticketId,
        SendTicketMessageRequest request,
        CancellationToken cancellationToken = default) =>
        SendJsonAsync<SendTicketMessageRequest, SupportTicketMessageDto>(
            HttpMethod.Post,
            $"tickets/{ticketId:D}/messages",
            request,
            identity,
            idempotencyKey: null,
            useGzip: false,
            cancellationToken);

    public async Task<bool> CheckConnectivityAsync(CancellationToken cancellationToken = default)
    {
        var baseUri = ResolveBaseUri();
        var healthUri = new Uri(baseUri, "/health/live");
        try
        {
            using var response = await _httpClient.GetAsync(healthUri, cancellationToken);
            return response.IsSuccessStatusCode;
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Teste de conectividade falhou para {Uri}", healthUri);
            return false;
        }
    }

    private async Task<TResponse> SendGetJsonAsync<TResponse>(
        string relativeEndpoint,
        AgentIdentity identity,
        CancellationToken cancellationToken)
    {
        var uri = BuildEndpointUri(relativeEndpoint, identity);

        return await ExecuteWithRetryAsync(async ct =>
        {
            using var msg = new HttpRequestMessage(HttpMethod.Get, uri);
            AttachAgentHeaders(msg, identity, idempotencyKey: null);

            using var response = await _httpClient.SendAsync(msg, ct);
            await EnsureSuccessOrThrowAsync(response, ct);

            await using var stream = await response.Content.ReadAsStreamAsync(ct);
            var parsed = await JsonSerializer.DeserializeAsync<TResponse>(stream, JsonOptions, ct);
            return parsed ?? throw new InvalidOperationException($"Resposta vazia recebida de {uri}.");
        }, cancellationToken);
    }

    private async Task<TResponse> SendJsonAsync<TRequest, TResponse>(
        HttpMethod method,
        string relativeEndpoint,
        TRequest payload,
        AgentIdentity? identity,
        string? idempotencyKey,
        bool useGzip,
        CancellationToken cancellationToken)
    {
        var uri = BuildEndpointUri(relativeEndpoint, identity);
        var jsonBytes = JsonSerializer.SerializeToUtf8Bytes(payload, JsonOptions);

        return await ExecuteWithRetryAsync(async ct =>
        {
            using var msg = new HttpRequestMessage(method, uri);
            AttachAgentHeaders(msg, identity, idempotencyKey);
            msg.Content = CreateHttpContent(jsonBytes, useGzip);

            using var response = await _httpClient.SendAsync(msg, ct);
            await EnsureSuccessOrThrowAsync(response, ct);

            await using var stream = await response.Content.ReadAsStreamAsync(ct);
            var parsed = await JsonSerializer.DeserializeAsync<TResponse>(stream, JsonOptions, ct);
            return parsed ?? throw new InvalidOperationException($"Resposta vazia recebida de {uri}.");
        }, cancellationToken);
    }

    private async Task SendJsonNoContentAsync<TRequest>(
        HttpMethod method,
        string relativeEndpoint,
        TRequest payload,
        AgentIdentity? identity,
        string? idempotencyKey,
        bool useGzip,
        CancellationToken cancellationToken)
    {
        var uri = BuildEndpointUri(relativeEndpoint, identity);
        var jsonBytes = JsonSerializer.SerializeToUtf8Bytes(payload, JsonOptions);

        await ExecuteWithRetryAsync(async ct =>
        {
            using var msg = new HttpRequestMessage(method, uri);
            AttachAgentHeaders(msg, identity, idempotencyKey);
            msg.Content = CreateHttpContent(jsonBytes, useGzip);

            using var response = await _httpClient.SendAsync(msg, ct);
            await EnsureSuccessOrThrowAsync(response, ct);
            return true;
        }, cancellationToken);
    }

    private static HttpContent CreateHttpContent(byte[] jsonBytes, bool useGzip)
    {
        if (useGzip && jsonBytes.Length >= 512)
        {
            using var ms = new MemoryStream();
            using (var gzip = new GZipStream(ms, CompressionLevel.Fastest, leaveOpen: true))
            {
                gzip.Write(jsonBytes, 0, jsonBytes.Length);
            }
            var compressed = ms.ToArray();
            var content = new ByteArrayContent(compressed);
            content.Headers.ContentType = new MediaTypeHeaderValue("application/json") { CharSet = "utf-8" };
            content.Headers.ContentEncoding.Add("gzip");
            return content;
        }

        var plain = new ByteArrayContent(jsonBytes);
        plain.Headers.ContentType = new MediaTypeHeaderValue("application/json") { CharSet = "utf-8" };
        return plain;
    }

    private static void AttachAgentHeaders(HttpRequestMessage request, AgentIdentity? identity, string? idempotencyKey)
    {
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

        if (identity is not null)
        {
            request.Headers.Add(AgentIdHeader, identity.DeviceId.ToString("D"));
            request.Headers.Add(AgentCredentialHeader, identity.Credential);
        }

        if (!string.IsNullOrWhiteSpace(idempotencyKey))
        {
            request.Headers.Add(IdempotencyKeyHeader, idempotencyKey);
        }
    }

    private Uri BuildEndpointUri(string relativeEndpoint, AgentIdentity? identity = null)
    {
        var baseUri = ResolveBaseUri(identity?.ServerUrl);
        var apiPrefix = _options.ApiBasePath.Trim('/');
        var path = $"/{apiPrefix}/{relativeEndpoint.TrimStart('/')}";
        return new Uri(baseUri, path);
    }

    private Uri ResolveBaseUri(string? serverUrlOverride = null)
    {
        var targetUrl = !string.IsNullOrWhiteSpace(serverUrlOverride) ? serverUrlOverride : _options.ServerUrl;
        if (!Uri.TryCreate(targetUrl, UriKind.Absolute, out var uri))
        {
            throw new InvalidOperationException($"ServerUrl inválida: '{targetUrl}'.");
        }

        if (!_options.AllowInsecureTlsForLocalDev &&
            uri.Scheme.Equals("http", StringComparison.OrdinalIgnoreCase) &&
            !uri.IsLoopback)
        {
            throw new InvalidOperationException("Conexão HTTP não criptografada não é permitida fora de localhost.");
        }

        return uri;
    }

    private async Task<T> ExecuteWithRetryAsync<T>(Func<CancellationToken, Task<T>> operation, CancellationToken cancellationToken)
    {
        var maxAttempts = Math.Max(1, _options.MaxRetryAttempts);
        Exception? lastException = null;

        for (var attempt = 1; attempt <= maxAttempts; attempt++)
        {
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                return await operation(cancellationToken);
            }
            catch (HttpRequestException ex) when (attempt < maxAttempts && IsTransient(ex))
            {
                lastException = ex;
                var delay = ComputeBackoffWithJitter(attempt);
                _logger.LogWarning(ex, "Falha transitória HTTP (tentativa {Attempt}/{Max}). Nova tentativa em {DelayMs}ms.", attempt, maxAttempts, (int)delay.TotalMilliseconds);
                await Task.Delay(delay, cancellationToken);
            }
            catch (TaskCanceledException ex) when (!cancellationToken.IsCancellationRequested && attempt < maxAttempts)
            {
                lastException = ex;
                var delay = ComputeBackoffWithJitter(attempt);
                _logger.LogWarning(ex, "Timeout HTTP (tentativa {Attempt}/{Max}). Nova tentativa em {DelayMs}ms.", attempt, maxAttempts, (int)delay.TotalMilliseconds);
                await Task.Delay(delay, cancellationToken);
            }
        }

        throw lastException ?? new HttpRequestException("Falha ao executar requisição HTTP após múltiplas tentativas.");
    }

    private static bool IsTransient(HttpRequestException ex) =>
        ex.StatusCode is null
            or HttpStatusCode.RequestTimeout
            or HttpStatusCode.TooManyRequests
            or >= HttpStatusCode.InternalServerError;

    private static TimeSpan ComputeBackoffWithJitter(int attempt)
    {
        var baseMs = Math.Min(30_000, 500 * Math.Pow(2, attempt - 1));
        var jitterMs = Random.Shared.Next(0, 400);
        return TimeSpan.FromMilliseconds(baseMs + jitterMs);
    }

    private static async Task EnsureSuccessOrThrowAsync(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        if (response.IsSuccessStatusCode)
        {
            return;
        }

        var body = await response.Content.ReadAsStringAsync(cancellationToken);
        var preview = body.Length > 400 ? body[..400] : body;
        throw new HttpRequestException(
            $"Servidor retornou {(int)response.StatusCode} ({response.ReasonPhrase}): {preview}",
            inner: null,
            statusCode: response.StatusCode);
    }

    public static HttpClientHandler CreateSecureHandler(AgentOptions options, bool allowAutoRedirect = false)
    {
        var handler = new HttpClientHandler
        {
            AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate,
            AllowAutoRedirect = allowAutoRedirect
        };

        if (options.AllowInsecureTlsForLocalDev)
        {
            handler.ServerCertificateCustomValidationCallback = (req, _, _, errors) =>
            {
                if (errors == System.Net.Security.SslPolicyErrors.None)
                {
                    return true;
                }

                // Permite certificado autoassinado APENAS para localhost/loopback quando explicitamente habilitado
                return req.RequestUri is not null && req.RequestUri.IsLoopback;
            };
        }

        return handler;
    }
}
