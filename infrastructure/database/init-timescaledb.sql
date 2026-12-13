-- =============================================================================
-- InfraWatch Enterprise — Inicialização PostgreSQL + TimescaleDB
-- =============================================================================
-- Executado automaticamente na primeira inicialização do volume PostgreSQL
-- via /docker-entrypoint-initdb.d/01-init-timescaledb.sql.
--
-- Políticas de retenção corporativas padrão:
--   * Métricas brutas (raw):         30 dias   (chunk: 1 dia, compressão após 7d)
--   * Métricas agregadas (5 min):    180 dias  (chunk: 7 dias, compressão após 30d)
--   * Métricas agregadas (horário):  5 anos / 1825 dias (chunk: 30 dias)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS timescaledb;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Schema utilitário para funções administrativas de séries temporais
CREATE SCHEMA IF NOT EXISTS infrawatch_ts;

-- -----------------------------------------------------------------------------
-- Converte tabela existente em hypertable de forma idempotente
-- Uso pós-migration EF Core:
--   SELECT infrawatch_ts.ensure_hypertable('public.telemetry_samples', 'captured_at', INTERVAL '1 day');
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION infrawatch_ts.ensure_hypertable(
    p_table REGCLASS,
    p_time_column NAME,
    p_chunk_interval INTERVAL DEFAULT INTERVAL '1 day'
) RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM create_hypertable(
        p_table,
        p_time_column,
        chunk_time_interval => p_chunk_interval,
        if_not_exists => TRUE,
        migrate_data => TRUE
    );
END;
$$;

-- -----------------------------------------------------------------------------
-- Aplica política de retenção de forma idempotente (substitui política anterior)
-- Uso pós-migration EF Core:
--   SELECT infrawatch_ts.configure_retention('public.telemetry_samples', INTERVAL '30 days');
--   SELECT infrawatch_ts.configure_retention('public.telemetry_5m', INTERVAL '180 days');
--   SELECT infrawatch_ts.configure_retention('public.telemetry_1h', INTERVAL '1825 days');
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION infrawatch_ts.configure_retention(
    p_table REGCLASS,
    p_drop_after INTERVAL
) RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM remove_retention_policy(p_table, if_exists => TRUE);
    PERFORM add_retention_policy(p_table, drop_after => p_drop_after, if_not_exists => TRUE);
END;
$$;

-- -----------------------------------------------------------------------------
-- Aplica políticas padrão do InfraWatch automaticamente caso as tabelas
-- convencionadas já tenham sido criadas pelas migrations da aplicação.
-- Pode ser chamada pelo Worker ou por migrations SQL após criação do schema.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION infrawatch_ts.apply_default_policies(
    p_raw_days INTEGER DEFAULT 30,
    p_5m_days INTEGER DEFAULT 180,
    p_1h_days INTEGER DEFAULT 1825
) RETURNS TABLE(table_name TEXT, status TEXT)
LANGUAGE plpgsql
AS $$
BEGIN
    -- 1. Métricas brutas (30 dias)
    IF to_regclass('public.telemetry_samples') IS NOT NULL THEN
        PERFORM infrawatch_ts.ensure_hypertable('public.telemetry_samples'::regclass, 'captured_at', INTERVAL '1 day');
        PERFORM infrawatch_ts.configure_retention('public.telemetry_samples'::regclass, make_interval(days => p_raw_days));
        table_name := 'public.telemetry_samples';
        status := format('hypertable + retention %s days', p_raw_days);
        RETURN NEXT;
    END IF;

    -- 2. Métricas agregadas 5 minutos (180 dias)
    IF to_regclass('public.telemetry_rollups_5m') IS NOT NULL THEN
        PERFORM infrawatch_ts.ensure_hypertable('public.telemetry_rollups_5m'::regclass, 'bucket', INTERVAL '7 days');
        PERFORM infrawatch_ts.configure_retention('public.telemetry_rollups_5m'::regclass, make_interval(days => p_5m_days));
        table_name := 'public.telemetry_rollups_5m';
        status := format('hypertable + retention %s days', p_5m_days);
        RETURN NEXT;
    END IF;

    -- 3. Métricas agregadas horárias (5 anos = 1825 dias)
    IF to_regclass('public.telemetry_rollups_1h') IS NOT NULL THEN
        PERFORM infrawatch_ts.ensure_hypertable('public.telemetry_rollups_1h'::regclass, 'bucket', INTERVAL '30 days');
        PERFORM infrawatch_ts.configure_retention('public.telemetry_rollups_1h'::regclass, make_interval(days => p_1h_days));
        table_name := 'public.telemetry_rollups_1h';
        status := format('hypertable + retention %s days', p_1h_days);
        RETURN NEXT;
    END IF;
END;
$$;

COMMENT ON SCHEMA infrawatch_ts IS 'Funções auxiliares TimescaleDB para hypertables e retenção do InfraWatch Enterprise (30d bruto, 180d 5min, 5 anos horário).';
