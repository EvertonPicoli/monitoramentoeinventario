-- InfraWatch Enterprise — Otimizações PostgreSQL / TimescaleDB
-- Execute após a criação inicial do schema via EF Core.
-- Mantém inventário patrimonial, aprovações e auditoria sem expiração automática.

CREATE EXTENSION IF NOT EXISTS timescaledb CASCADE;

-- Índices adicionais para séries temporais e consultas de dashboard
CREATE INDEX IF NOT EXISTS ix_sensor_readings_sensor_time_desc
    ON "SensorReadings" ("TenantId", "SensorId", "CollectedAtUtc" DESC);

CREATE INDEX IF NOT EXISTS ix_sensor_aggregates_bucket_desc
    ON "SensorAggregates" ("TenantId", "SensorId", "Granularity", "BucketStartUtc" DESC);

CREATE INDEX IF NOT EXISTS ix_device_heartbeats_device_time_desc
    ON "DeviceHeartbeats" ("TenantId", "DeviceId", "ReceivedAtUtc" DESC);

CREATE INDEX IF NOT EXISTS ix_device_events_device_time_desc
    ON "DeviceEvents" ("TenantId", "DeviceId", "OccurredAtUtc" DESC);

CREATE INDEX IF NOT EXISTS ix_audit_logs_tenant_time_desc
    ON "AuditLogs" ("TenantId", "OccurredAtUtc" DESC);
