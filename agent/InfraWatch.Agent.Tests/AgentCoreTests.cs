using System.Net;
using System.Security.Cryptography;
using System.Text;
using InfraWatch.Agent.Collectors.Events;
using InfraWatch.Agent.Core.Configuration;
using InfraWatch.Agent.Core.Models;
using InfraWatch.Agent.Core.Normalization;
using InfraWatch.Agent.Storage.Credentials;
using InfraWatch.Agent.Storage.Queue;
using InfraWatch.Agent.Storage.Status;
using InfraWatch.Agent.Transport.Http;
using InfraWatch.Agent.Transport.Update;
using InfraWatch.Contracts.Agent;
using InfraWatch.Contracts.Enums;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit;

namespace InfraWatch.Agent.Tests;

public sealed class SensorNormalizationTests
{
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("To be filled by O.E.M.")]
    [InlineData("Default string")]
    [InlineData("00000000")]
    [InlineData("FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF")]
    [InlineData("None")]
    public void NormalizeSerialNumber_ShouldReturnNullForGenericOrEmptyValues(string? raw)
    {
        Assert.Null(SensorNormalization.NormalizeSerialNumber(raw));
    }

    [Fact]
    public void NormalizeSerialNumber_ShouldKeepValidSerial()
    {
        Assert.Equal("SN-987654321", SensorNormalization.NormalizeSerialNumber("  SN-987654321  "));
    }

    [Fact]
    public void CreateReading_ShouldNeverSubstituteZeroForMissingOrInvalidValue()
    {
        var missing = SensorNormalization.CreateReading("k1", null);
        Assert.Null(missing.NumericValue);
        Assert.NotEqual(SensorAvailabilityState.Available, missing.AvailabilityState);

        var nan = SensorNormalization.CreateReading("k2", double.NaN);
        Assert.Null(nan.NumericValue);
        Assert.Equal(SensorAvailabilityState.InvalidReading, nan.AvailabilityState);

        var inf = SensorNormalization.CreateReading("k3", double.PositiveInfinity);
        Assert.Null(inf.NumericValue);
        Assert.Equal(SensorAvailabilityState.InvalidReading, inf.AvailabilityState);

        var validZero = SensorNormalization.CreateReading("k4", 0.0);
        Assert.Equal(0.0, validZero.NumericValue);
        Assert.Equal(SensorAvailabilityState.Available, validZero.AvailabilityState);
    }

    [Fact]
    public void BuildKeys_ShouldBeDeterministic()
    {
        var k1 = SensorNormalization.BuildSensorKey("LibreHardwareMonitor", "/intelcpu/0", "Temperature", "CPU Package");
        var k2 = SensorNormalization.BuildSensorKey("LibreHardwareMonitor", "/intelcpu/0", "Temperature", "CPU Package");
        Assert.Equal(k1, k2);
        Assert.Contains("librehardwaremonitor", k1);
    }
}

public sealed class StorageAndSecurityTests : IDisposable
{
    private readonly string _tempDir;

    public StorageAndSecurityTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), "InfraWatchTests_" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(_tempDir);
    }

    [Fact]
    public async Task SqliteOfflineQueue_ShouldPrioritizeEventsOverInventoryOverTelemetry()
    {
        var opts = Options.Create(new AgentOptions
        {
            DataDirectory = _tempDir,
            MaxOfflineStorageMb = 10,
            RetentionHours = 24
        });

        using var queue = new SqliteOfflineQueue(opts, NullLogger<SqliteOfflineQueue>.Instance);
        await queue.InitializeAsync();

        await queue.EnqueueAsync(QueueItemKind.Telemetry, Guid.NewGuid(), "{\"t\":1}");
        await queue.EnqueueAsync(QueueItemKind.Inventory, Guid.NewGuid(), "{\"i\":1}");
        await queue.EnqueueAsync(QueueItemKind.Events, Guid.NewGuid(), "{\"e\":1}");

        var batch = await queue.DequeueBatchAsync(10);
        Assert.Equal(3, batch.Count);
        Assert.Equal(QueueItemKind.Events, batch[0].Kind);
        Assert.Equal(QueueItemKind.Inventory, batch[1].Kind);
        Assert.Equal(QueueItemKind.Telemetry, batch[2].Kind);

        await queue.SetStateAsync("event_bookmark:System", "4242");
        Assert.Equal("4242", await queue.GetStateAsync("event_bookmark:System"));

        await queue.MarkDeliveredAsync(batch[0].Id);
        var stats = await queue.GetStatsAsync();
        Assert.Equal(0, stats.PendingEvents);
        Assert.Equal(1, stats.PendingInventory);
        Assert.Equal(1, stats.PendingTelemetry);
    }

    [Fact]
    public async Task DpapiCredentialStore_ShouldEncryptIdentityOnDisk()
    {
        var opts = Options.Create(new AgentOptions { DataDirectory = _tempDir });
        var store = new DpapiCredentialStore(opts, NullLogger<DpapiCredentialStore>.Instance);

        var original = new AgentIdentity
        {
            AgentId = Guid.NewGuid(),
            InstallationId = Guid.NewGuid(),
            DeviceId = Guid.NewGuid(),
            TenantId = Guid.NewGuid(),
            Credential = "super-secret-agent-token-xyz",
            ServerUrl = "https://infrawatch.local"
        };

        await store.SaveAsync(original);

        var rawOnDisk = await File.ReadAllTextAsync(Path.Combine(_tempDir, "agent.identity.dpapi"));
        Assert.DoesNotContain("super-secret-agent-token-xyz", rawOnDisk);

        var loaded = await store.LoadAsync();
        Assert.NotNull(loaded);
        Assert.Equal(original.DeviceId, loaded!.DeviceId);
        Assert.Equal(original.TenantId, loaded.TenantId);
        Assert.Equal(original.Credential, loaded.Credential);
    }

    [Fact]
    public async Task AgentUpdaterService_ShouldValidateOriginAndSha256()
    {
        var payload = Encoding.UTF8.GetBytes("fake-msi-binary-content-for-hash-test");
        var validHash = Convert.ToHexString(SHA256.HashData(payload)).ToLowerInvariant();

        var handler = new StubHttpMessageHandler(payload);
        using var httpClient = new HttpClient(handler);
        var opts = Options.Create(new AgentOptions
        {
            DataDirectory = _tempDir,
            ServerUrl = "https://updates.infrawatch.local"
        });

        var updater = new AgentUpdaterService(httpClient, opts, NullLogger<AgentUpdaterService>.Instance);

        // 1. Rejeita origem não autorizada
        var badOrigin = await updater.DownloadAndVerifyAsync(new AgentUpdateManifestDto
        {
            Version = "1.1.0",
            DownloadUrl = "https://evil.example.com/agent.msi",
            Sha256Checksum = validHash,
            FileSizeBytes = payload.Length
        });
        Assert.False(badOrigin.IsValid);

        // 2. Rejeita SHA-256 divergente
        var badHash = await updater.DownloadAndVerifyAsync(new AgentUpdateManifestDto
        {
            Version = "1.1.0",
            DownloadUrl = "https://updates.infrawatch.local/agent.msi",
            Sha256Checksum = new string('a', 64),
            FileSizeBytes = payload.Length
        });
        Assert.False(badHash.IsValid);

        // 3. Aceita origem + tamanho + SHA-256 válidos
        var ok = await updater.DownloadAndVerifyAsync(new AgentUpdateManifestDto
        {
            Version = "1.1.0",
            DownloadUrl = "https://updates.infrawatch.local/agent.msi",
            Sha256Checksum = validHash,
            FileSizeBytes = payload.Length
        });
        Assert.True(ok.IsValid);
        Assert.Equal(validHash, ok.ComputedSha256);
        Assert.True(File.Exists(ok.DownloadedFilePath));
    }

    [Fact]
    public async Task AgentUpdaterService_ShouldRejectRedirectsAndOversizedStreams()
    {
        // 1. Handler padrão de transporte/updater deve desabilitar AllowAutoRedirect
        using var secureHandler = HttpAgentTransport.CreateSecureHandler(new AgentOptions(), allowAutoRedirect: false);
        Assert.False(secureHandler.AllowAutoRedirect);

        // 2. Rejeita resposta 302 Redirect (evita bypass de allowlist/HTTPS)
        var redirectHandler = new CustomStatusHttpMessageHandler(HttpStatusCode.Found, Array.Empty<byte>());
        using var redirectClient = new HttpClient(redirectHandler);
        var opts = Options.Create(new AgentOptions
        {
            DataDirectory = _tempDir,
            ServerUrl = "https://updates.infrawatch.local"
        });
        var updaterRedirect = new AgentUpdaterService(redirectClient, opts, NullLogger<AgentUpdaterService>.Instance);

        var redirectResult = await updaterRedirect.DownloadAndVerifyAsync(new AgentUpdateManifestDto
        {
            Version = "1.2.0",
            DownloadUrl = "https://updates.infrawatch.local/agent.msi",
            Sha256Checksum = new string('b', 64),
            FileSizeBytes = 100
        });
        Assert.False(redirectResult.IsValid);
        Assert.Contains("Redirecionamento", redirectResult.FailureReason, StringComparison.OrdinalIgnoreCase);

        // 3. Aborta stream que excede tamanho declarado e remove arquivo temporário
        var oversizedPayload = new byte[4096];
        RandomNumberGenerator.Fill(oversizedPayload);
        var validHash = Convert.ToHexString(SHA256.HashData(oversizedPayload)).ToLowerInvariant();
        var streamHandler = new StubHttpMessageHandler(oversizedPayload);
        using var streamClient = new HttpClient(streamHandler);
        var updaterSize = new AgentUpdaterService(streamClient, opts, NullLogger<AgentUpdaterService>.Instance);

        var oversizedResult = await updaterSize.DownloadAndVerifyAsync(new AgentUpdateManifestDto
        {
            Version = "1.2.1",
            DownloadUrl = "https://updates.infrawatch.local/agent.msi",
            Sha256Checksum = validHash,
            FileSizeBytes = 512 // menor que oversizedPayload (4096)
        });
        Assert.False(oversizedResult.IsValid);

        var updatesDir = Path.Combine(_tempDir, "updates");
        if (Directory.Exists(updatesDir))
        {
            var leftoverFiles = Directory.GetFiles(updatesDir, "*1.2.1*.msi");
            Assert.Empty(leftoverFiles);
        }
    }

    [Fact]
    public void AgentPublicStatusStore_ShouldPersistNonSensitiveStatusJson()
    {
        var opts = Options.Create(new AgentOptions { DataDirectory = _tempDir });
        var store = new AgentPublicStatusStore(opts, NullLogger<AgentPublicStatusStore>.Instance);

        var deviceId = Guid.NewGuid();
        var heartbeatUtc = DateTimeOffset.UtcNow;

        store.SetEnrolled(deviceId, "http://127.0.0.1:5050/");
        store.SetHeartbeat(heartbeatUtc);
        store.SetRemoteConnected(true);

        var statusPath = Path.Combine(_tempDir, AgentPublicStatusStore.StatusFileName);
        Assert.True(File.Exists(statusPath));

        var rawJson = File.ReadAllText(statusPath);
        Assert.DoesNotContain("credential", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("token", rawJson, StringComparison.OrdinalIgnoreCase);

        var readBack = AgentPublicStatusStore.TryRead(_tempDir);
        Assert.NotNull(readBack);
        Assert.True(readBack!.Enrolled);
        Assert.Equal(deviceId, readBack.DeviceId);
        Assert.Equal("http://127.0.0.1:5050", readBack.ServerUrl);
        Assert.True(readBack.RemoteConnected);
        Assert.NotNull(readBack.LastHeartbeatUtc);
    }

    [Fact]
    public void EventLogSanitizer_ShouldRedactCredentials()
    {
        var sanitized = WindowsEventLogCollector.SanitizeMessage("Service failed with password=MySecret123\r\nand token: abc999");
        Assert.NotNull(sanitized);
        Assert.DoesNotContain("MySecret123", sanitized);
        Assert.DoesNotContain("abc999", sanitized);
        Assert.Contains("[REDACTED]", sanitized);
    }

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_tempDir))
            {
                Directory.Delete(_tempDir, recursive: true);
            }
        }
        catch
        {
            // Ignora lock temporário de SQLite no teardown
        }
    }

    private sealed class StubHttpMessageHandler(byte[] content) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var resp = new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new ByteArrayContent(content)
            };
            return Task.FromResult(resp);
        }
    }

    private sealed class CustomStatusHttpMessageHandler(HttpStatusCode statusCode, byte[] content) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var resp = new HttpResponseMessage(statusCode)
            {
                Content = new ByteArrayContent(content)
            };
            if (statusCode == HttpStatusCode.Found)
            {
                resp.Headers.Location = new Uri("http://evil.example.com/malicious.msi");
            }
            return Task.FromResult(resp);
        }
    }
}
