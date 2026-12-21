using System.Globalization;
using InfraWatch.Agent.Core.Abstractions;
using InfraWatch.Agent.Core.Configuration;
using InfraWatch.Agent.Core.Models;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace InfraWatch.Agent.Storage.Queue;

public sealed class SqliteOfflineQueue : IAgentStorage
{
    private const string DroppedCounterKey = "dropped_items_count";

    private readonly AgentOptions _options;
    private readonly ILogger<SqliteOfflineQueue> _logger;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly string _dbPath;
    private readonly string _connectionString;
    private bool _initialized;
    private bool _disposed;

    public SqliteOfflineQueue(IOptions<AgentOptions> options, ILogger<SqliteOfflineQueue> logger)
    {
        _options = options.Value;
        _logger = logger;
        try
        {
            Directory.CreateDirectory(_options.DataDirectory);
        }
        catch (UnauthorizedAccessException)
        {
            // Diretório protegido (ex.: diagnóstico local sem elevação)
        }
        _dbPath = Path.Combine(_options.DataDirectory, "offline-queue.db");
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = _dbPath,
            Mode = SqliteOpenMode.ReadWriteCreate,
            Cache = SqliteCacheMode.Shared,
            DefaultTimeout = 10
        }.ToString();
    }

    public async Task InitializeAsync(CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            if (_initialized) return;

            await using var conn = new SqliteConnection(_connectionString);
            await conn.OpenAsync(cancellationToken);

            await using var cmd = conn.CreateCommand();
            cmd.CommandText = """
                PRAGMA journal_mode = WAL;
                PRAGMA synchronous = NORMAL;
                PRAGMA busy_timeout = 5000;

                CREATE TABLE IF NOT EXISTS queued_items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    batch_id TEXT NOT NULL,
                    kind INTEGER NOT NULL,
                    priority INTEGER NOT NULL,
                    payload_json TEXT NOT NULL,
                    created_at_utc TEXT NOT NULL,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    next_retry_utc TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_queued_items_priority_retry
                    ON queued_items (priority ASC, next_retry_utc ASC, id ASC);

                CREATE INDEX IF NOT EXISTS idx_queued_items_created
                    ON queued_items (created_at_utc ASC);

                CREATE TABLE IF NOT EXISTS agent_state (
                    state_key TEXT PRIMARY KEY,
                    state_value TEXT NOT NULL,
                    updated_at_utc TEXT NOT NULL
                );
                """;
            await cmd.ExecuteNonQueryAsync(cancellationToken);
            _initialized = true;
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task EnqueueAsync(QueueItemKind kind, Guid batchId, string payloadJson, CancellationToken cancellationToken = default)
    {
        await EnsureInitializedAsync(cancellationToken);

        var priority = GetPriority(kind);
        var nowIso = DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture);

        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var conn = new SqliteConnection(_connectionString);
            await conn.OpenAsync(cancellationToken);

            await using var cmd = conn.CreateCommand();
            cmd.CommandText = """
                INSERT INTO queued_items (batch_id, kind, priority, payload_json, created_at_utc, attempts, next_retry_utc)
                VALUES ($batchId, $kind, $priority, $payload, $createdAt, 0, $nextRetry);
                """;
            cmd.Parameters.AddWithValue("$batchId", batchId.ToString("D"));
            cmd.Parameters.AddWithValue("$kind", (int)kind);
            cmd.Parameters.AddWithValue("$priority", priority);
            cmd.Parameters.AddWithValue("$payload", payloadJson);
            cmd.Parameters.AddWithValue("$createdAt", nowIso);
            cmd.Parameters.AddWithValue("$nextRetry", nowIso);
            await cmd.ExecuteNonQueryAsync(cancellationToken);
        }
        finally
        {
            _gate.Release();
        }

        await EnforceLimitsAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<QueuedItem>> DequeueBatchAsync(int maxCount, CancellationToken cancellationToken = default)
    {
        await EnsureInitializedAsync(cancellationToken);
        var items = new List<QueuedItem>();
        var nowIso = DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture);

        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var conn = new SqliteConnection(_connectionString);
            await conn.OpenAsync(cancellationToken);

            await using var cmd = conn.CreateCommand();
            cmd.CommandText = """
                SELECT id, batch_id, kind, priority, payload_json, created_at_utc, attempts, next_retry_utc
                FROM queued_items
                WHERE next_retry_utc <= $now
                ORDER BY priority ASC, id ASC
                LIMIT $limit;
                """;
            cmd.Parameters.AddWithValue("$now", nowIso);
            cmd.Parameters.AddWithValue("$limit", Math.Max(1, maxCount));

            await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                items.Add(new QueuedItem
                {
                    Id = reader.GetInt64(0),
                    BatchId = Guid.Parse(reader.GetString(1)),
                    Kind = (QueueItemKind)reader.GetInt32(2),
                    Priority = reader.GetInt32(3),
                    PayloadJson = reader.GetString(4),
                    CreatedAtUtc = DateTimeOffset.Parse(reader.GetString(5), CultureInfo.InvariantCulture),
                    Attempts = reader.GetInt32(6),
                    NextRetryUtc = DateTimeOffset.Parse(reader.GetString(7), CultureInfo.InvariantCulture)
                });
            }
        }
        finally
        {
            _gate.Release();
        }

        return items;
    }

    public async Task MarkDeliveredAsync(long itemId, CancellationToken cancellationToken = default)
    {
        await EnsureInitializedAsync(cancellationToken);

        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var conn = new SqliteConnection(_connectionString);
            await conn.OpenAsync(cancellationToken);

            await using var cmd = conn.CreateCommand();
            cmd.CommandText = "DELETE FROM queued_items WHERE id = $id;";
            cmd.Parameters.AddWithValue("$id", itemId);
            await cmd.ExecuteNonQueryAsync(cancellationToken);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task MarkFailedAsync(long itemId, DateTimeOffset nextRetryUtc, CancellationToken cancellationToken = default)
    {
        await EnsureInitializedAsync(cancellationToken);

        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var conn = new SqliteConnection(_connectionString);
            await conn.OpenAsync(cancellationToken);

            await using var cmd = conn.CreateCommand();
            cmd.CommandText = """
                UPDATE queued_items
                SET attempts = attempts + 1,
                    next_retry_utc = $nextRetry
                WHERE id = $id;
                """;
            cmd.Parameters.AddWithValue("$id", itemId);
            cmd.Parameters.AddWithValue("$nextRetry", nextRetryUtc.ToString("O", CultureInfo.InvariantCulture));
            await cmd.ExecuteNonQueryAsync(cancellationToken);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<int> EnforceLimitsAsync(CancellationToken cancellationToken = default)
    {
        await EnsureInitializedAsync(cancellationToken);
        var droppedTotal = 0;

        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var conn = new SqliteConnection(_connectionString);
            await conn.OpenAsync(cancellationToken);

            // 1. Retenção por tempo
            var cutoffIso = DateTimeOffset.UtcNow
                .AddHours(-Math.Max(1, _options.RetentionHours))
                .ToString("O", CultureInfo.InvariantCulture);

            await using (var delOld = conn.CreateCommand())
            {
                delOld.CommandText = "DELETE FROM queued_items WHERE created_at_utc < $cutoff;";
                delOld.Parameters.AddWithValue("$cutoff", cutoffIso);
                droppedTotal += await delOld.ExecuteNonQueryAsync(cancellationToken);
            }

            // 2. Limite de tamanho em MB (remove itens menos prioritários: maior priority DESC, mais antigos ASC)
            var maxBytes = Math.Max(1L, _options.MaxOfflineStorageMb) * 1024L * 1024L;
            var currentSize = GetDatabaseTotalBytes();
            if (currentSize > maxBytes)
            {
                await using var delLowPrio = conn.CreateCommand();
                delLowPrio.CommandText = """
                    DELETE FROM queued_items
                    WHERE id IN (
                        SELECT id FROM queued_items
                        ORDER BY priority DESC, id ASC
                        LIMIT 50
                    );
                    """;
                droppedTotal += await delLowPrio.ExecuteNonQueryAsync(cancellationToken);

                await using var walCheckpoint = conn.CreateCommand();
                walCheckpoint.CommandText = "PRAGMA wal_checkpoint(TRUNCATE);";
                await walCheckpoint.ExecuteNonQueryAsync(cancellationToken);
            }

            if (droppedTotal > 0)
            {
                await IncrementDroppedCounterInternalAsync(conn, droppedTotal, cancellationToken);
                _logger.LogWarning("Fila offline SQLite descartou {Count} itens antigos/menos prioritários devido a retenção ou limite de tamanho.", droppedTotal);
            }
        }
        finally
        {
            _gate.Release();
        }

        return droppedTotal;
    }

    public async Task<QueueStats> GetStatsAsync(CancellationToken cancellationToken = default)
    {
        await EnsureInitializedAsync(cancellationToken);

        int events = 0, inventory = 0, telemetry = 0, diagnostics = 0, diskHealth = 0, processes = 0;
        long dropped = 0;

        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var conn = new SqliteConnection(_connectionString);
            await conn.OpenAsync(cancellationToken);

            await using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = "SELECT kind, COUNT(*) FROM queued_items GROUP BY kind;";
                await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
                while (await reader.ReadAsync(cancellationToken))
                {
                    var kind = (QueueItemKind)reader.GetInt32(0);
                    var count = reader.GetInt32(1);
                    switch (kind)
                    {
                        case QueueItemKind.Events: events = count; break;
                        case QueueItemKind.Inventory: inventory = count; break;
                        case QueueItemKind.Telemetry: telemetry = count; break;
                        case QueueItemKind.Diagnostics: diagnostics = count; break;
                        case QueueItemKind.DiskHealth: diskHealth = count; break;
                        case QueueItemKind.Processes: processes = count; break;
                    }
                }
            }

            var droppedStr = await GetStateInternalAsync(conn, DroppedCounterKey, cancellationToken);
            if (long.TryParse(droppedStr, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed))
            {
                dropped = parsed;
            }
        }
        finally
        {
            _gate.Release();
        }

        return new QueueStats
        {
            PendingEvents = events,
            PendingInventory = inventory,
            PendingTelemetry = telemetry,
            PendingDiagnostics = diagnostics,
            PendingDiskHealth = diskHealth,
            PendingProcesses = processes,
            DatabaseSizeBytes = GetDatabaseTotalBytes(),
            DroppedItemsCount = dropped
        };
    }

    public async Task<string?> GetStateAsync(string key, CancellationToken cancellationToken = default)
    {
        await EnsureInitializedAsync(cancellationToken);

        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var conn = new SqliteConnection(_connectionString);
            await conn.OpenAsync(cancellationToken);
            return await GetStateInternalAsync(conn, key, cancellationToken);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task SetStateAsync(string key, string value, CancellationToken cancellationToken = default)
    {
        await EnsureInitializedAsync(cancellationToken);

        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var conn = new SqliteConnection(_connectionString);
            await conn.OpenAsync(cancellationToken);
            await SetStateInternalAsync(conn, key, value, cancellationToken);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task EnsureInitializedAsync(CancellationToken cancellationToken)
    {
        if (!_initialized)
        {
            await InitializeAsync(cancellationToken);
        }
    }

    private static int GetPriority(QueueItemKind kind) => kind switch
    {
        QueueItemKind.Events => 1,
        QueueItemKind.Inventory => 2,
        QueueItemKind.DiskHealth => 2,
        QueueItemKind.Telemetry => 3,
        QueueItemKind.Processes => 3,
        QueueItemKind.Diagnostics => 4,
        _ => 5
    };

    private static async Task<string?> GetStateInternalAsync(SqliteConnection conn, string key, CancellationToken cancellationToken)
    {
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT state_value FROM agent_state WHERE state_key = $key;";
        cmd.Parameters.AddWithValue("$key", key);
        var result = await cmd.ExecuteScalarAsync(cancellationToken);
        return result?.ToString();
    }

    private static async Task SetStateInternalAsync(SqliteConnection conn, string key, string value, CancellationToken cancellationToken)
    {
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            INSERT INTO agent_state (state_key, state_value, updated_at_utc)
            VALUES ($key, $value, $updatedAt)
            ON CONFLICT(state_key) DO UPDATE SET
                state_value = excluded.state_value,
                updated_at_utc = excluded.updated_at_utc;
            """;
        cmd.Parameters.AddWithValue("$key", key);
        cmd.Parameters.AddWithValue("$value", value);
        cmd.Parameters.AddWithValue("$updatedAt", DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture));
        await cmd.ExecuteNonQueryAsync(cancellationToken);
    }

    private static async Task IncrementDroppedCounterInternalAsync(SqliteConnection conn, int delta, CancellationToken cancellationToken)
    {
        var currentStr = await GetStateInternalAsync(conn, DroppedCounterKey, cancellationToken);
        long current = 0;
        if (long.TryParse(currentStr, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed))
        {
            current = parsed;
        }
        await SetStateInternalAsync(conn, DroppedCounterKey, (current + delta).ToString(CultureInfo.InvariantCulture), cancellationToken);
    }

    private long GetDatabaseTotalBytes()
    {
        long total = 0;
        foreach (var path in new[] { _dbPath, _dbPath + "-wal", _dbPath + "-shm" })
        {
            if (File.Exists(path))
            {
                total += new FileInfo(path).Length;
            }
        }
        return total;
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        _gate.Dispose();
        SqliteConnection.ClearAllPools();
    }
}
