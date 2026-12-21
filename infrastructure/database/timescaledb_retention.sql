-- =============================================================================
-- InfraWatch Enterprise — TimescaleDB Hypertable, Compressão e Retenção
-- Dimensionado para produção: 100 a 200 computadores
-- =============================================================================
-- Script 100% idempotente. Execute após as migrations do EF Core criarem
-- a tabela "SensorReadings".
--
-- Estratégia de armazenamento:
--   * Hypertable:   chunks de 1 dia (otimizado para ingestão contínua)
--   * Compressão:   nativa TimescaleDB após 24 horas (segmentby DeviceId, SensorId)
--                   -> redução típica de 90% a 95% no espaço em disco
--   * Retenção:     7 dias para dados brutos (raw)
--   * Índices:      compostos para consultas rápidas de dashboard e alertas
-- =============================================================================

-- 1. Garantir extensão TimescaleDB habilitada
CREATE EXTENSION IF NOT EXISTS timescaledb;

-- 2. Converter "SensorReadings" em hypertable (idempotente)
DO $$
BEGIN
    IF to_regclass('public."SensorReadings"') IS NULL THEN
        RAISE NOTICE 'Tabela public."SensorReadings" ainda não existe. Execute as migrations antes deste script.';
        RETURN;
    END IF;

    -- Verifica se já é hypertable antes de chamar create_hypertable
    IF NOT EXISTS (
        SELECT 1
        FROM timescaledb_information.hypertables
        WHERE hypertable_schema = 'public'
          AND hypertable_name = 'SensorReadings'
    ) THEN
        PERFORM create_hypertable(
            'public."SensorReadings"',
            'CollectedAtUtc',
            chunk_time_interval => INTERVAL '1 day',
            if_not_exists => TRUE,
            migrate_data => TRUE
        );
        RAISE NOTICE 'Hypertable public."SensorReadings" criada com sucesso (chunk: 1 day).';
    ELSE
        RAISE NOTICE 'public."SensorReadings" já é uma hypertable.';
    END IF;
END
$$;

-- 3. Habilitar compressão nativa (segmentby = 'DeviceId, SensorId')
DO $$
BEGIN
    IF to_regclass('public."SensorReadings"') IS NULL THEN
        RETURN;
    END IF;

    EXECUTE $sql$
        ALTER TABLE public."SensorReadings" SET (
            timescaledb.compress,
            timescaledb.compress_segmentby = '"DeviceId", "SensorId"',
            timescaledb.compress_orderby = '"CollectedAtUtc" DESC'
        )
    $sql$;

    RAISE NOTICE 'Compressão nativa habilitada em public."SensorReadings".';
END
$$;

-- 4. Política automática de compressão após 24 horas (idempotente)
DO $$
BEGIN
    IF to_regclass('public."SensorReadings"') IS NULL THEN
        RETURN;
    END IF;

    PERFORM remove_compression_policy('public."SensorReadings"', if_exists => TRUE);
    PERFORM add_compression_policy(
        'public."SensorReadings"',
        compress_after => INTERVAL '24 hours',
        if_not_exists => TRUE
    );

    RAISE NOTICE 'Política de compressão configurada: após 24 horas.';
END
$$;

-- 5. Política automática de retenção de 7 dias para dados brutos (idempotente)
DO $$
BEGIN
    IF to_regclass('public."SensorReadings"') IS NULL THEN
        RETURN;
    END IF;

    PERFORM remove_retention_policy('public."SensorReadings"', if_exists => TRUE);
    PERFORM add_retention_policy(
        'public."SensorReadings"',
        drop_after => INTERVAL '7 days',
        if_not_exists => TRUE
    );

    RAISE NOTICE 'Política de retenção configurada: 7 dias para dados brutos.';
END
$$;

-- 6. Índices compostos otimizados para consultas de dashboard (idempotentes)
DO $$
BEGIN
    IF to_regclass('public."SensorReadings"') IS NULL THEN
        RETURN;
    END IF;

    -- Consulta de série temporal de um sensor específico de um dispositivo
    CREATE INDEX IF NOT EXISTS "IX_SensorReadings_DeviceId_SensorId_CollectedAtUtc_Desc"
        ON public."SensorReadings" ("DeviceId", "SensorId", "CollectedAtUtc" DESC);

    -- Consulta recente por dispositivo (painel de detalhes do host)
    CREATE INDEX IF NOT EXISTS "IX_SensorReadings_DeviceId_CollectedAtUtc_Desc"
        ON public."SensorReadings" ("DeviceId", "CollectedAtUtc" DESC);

    -- Consulta recente global / janelas de alerta e agregação
    CREATE INDEX IF NOT EXISTS "IX_SensorReadings_CollectedAtUtc_Desc"
        ON public."SensorReadings" ("CollectedAtUtc" DESC);

    RAISE NOTICE 'Índices compostos de dashboard verificados/criados em public."SensorReadings".';
END
$$;
