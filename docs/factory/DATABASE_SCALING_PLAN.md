# Plano de Escalonamento de Banco de Dados — InfraWatch Enterprise

**Autor:** Agente `DATABASE` (AI SOFTWARE FACTORY)  
**Data:** 2026-12-21  
**Escopo:** Dimensionamento, arquitetura de séries temporais, retenção e otimização de coleta para **100 a 200 computadores**.

---

## 1. Linha de Base Real Medida no Ambiente

Medição extraída do ambiente atual de desenvolvimento com **1 único PC de teste** (`DESKTOP-UCCE0N1`, **588 sensores** ativos) em aproximadamente **3 dias** de coleta:

| Métrica | Valor Medido (1 PC) | Observação |
| :--- | ---: | :--- |
| Sensores ativos | **588** | Todos enviados na mesma cadência |
| `SensorReadings` | **8.664.263 linhas** | ~2.888.088 linhas/dia (~33,4 inserts/s por PC) |
| Tamanho do SQLite (`infrawatch-dev.db`) | **6.358,74 MB (6,36 GB)** | ~770 bytes/linha (dados + índices + overhead) |
| `SensorAggregates` | **0 linhas** | Rollups não estavam sendo materializados |
| `AlertInstances` | **23.839 linhas** | Crescimento acelerado sem deduplicação/expurgo |
| `SoftwareInventoryItems` | **15.385 linhas** | Estado de inventário por endpoint |

> [!NOTE]
> O cálculo de taxa diária abaixo utiliza a base conservadora de **3 dias** de teste (`8.664.263 / 3 = 2.888.088 linhas/dia/PC` e `6.358,74 MB / 3 = 2.119,58 MB/dia/PC` ≈ **2,12 GB/dia/PC**). Se o teste durou menos de 3 dias, os valores reais de ingestão são ainda maiores.

---

## 2. Cálculo Exato de Volume (1, 100 e 200 PCs)

### 2.1 Sem Retenção e Sem Otimização (Cenário Atual)

| Escala | Linhas / Dia | Linhas / Mês (30d) | GB / Dia | **GB / Mês (30d)** | **TB / Ano (365d)** |
| :--- | ---: | ---: | ---: | ---: | ---: |
| **1 PC** | 2.888.088 | 86.642.630 | 2,12 GB | **63,59 GB** | 0,77 TB |
| **100 PCs** | 288.808.767 | 8.664.263.000 | 211,96 GB | **6.358,74 GB (6,36 TB)** | **77,36 TB** |
| **200 PCs** | 577.617.533 | 17.328.526.000 | 423,92 GB | **12.717,48 GB (12,72 TB)** | **154,73 TB** |

### 2.2 Com PostgreSQL 16 + TimescaleDB (Retenção + Compressão 90%)

Comparando o uso **sem otimização no agente** versus **com otimização no agente (-80% volume)**:

| Camada / Cenário | 1 PC | 100 PCs | 200 PCs |
| :--- | ---: | ---: | ---: |
| **Quente (7d bruto + compressão 90% após 24h)** — *Sem otimizar agente* | 3,39 GB | **339,13 GB** | **678,27 GB** |
| **Quente (7d bruto + compressão 90% após 24h)** — *Com otimização (-80%)* | **0,68 GB** | **67,83 GB** | **135,65 GB** |
| **Morna (`5m` rollup, 90d, comprimido 90%)** | 0,18 GB | **18,29 GB** | **36,58 GB** |
| **Fria (`1h` rollup, 1 ano, comprimido 90%)** | 0,06 GB | **6,18 GB** | **12,36 GB** |
| **Fria (`1h` rollup, 5 anos, comprimido 90%)** | 0,31 GB | **30,90 GB** | **61,80 GB** |
| **TOTAL EM DISCO (Otimizado: 7d + 90d + 1a)** | **0,92 GB** | **~92,3 GB** | **~184,6 GB** |
| **TOTAL EM DISCO (Otimizado: 7d + 90d + 5a)** | **1,17 GB** | **~117,0 GB** | **~234,0 GB** |

> **Fórmula da Camada Quente (7 dias, compressão após 24h):**  
> `1 dia descomprimido + (6 dias × 0,10 comprimido) = 1,6 dia equivalente`.  
> **Economia total vs. cenário atual (6,36 TB/mês para 100 PCs):** redução superior a **98%**.

---

## 3. Por que o SQLite Atual Não Serve para 100–200 PCs

1. **Escrita *single-writer*:** O SQLite bloqueia o arquivo inteiro em operações de escrita simultâneas. Com 100–200 agentes enviando lotes continuamente (~6.680 inserts/s no cenário bruto ou ~1.336 inserts/s otimizado), ocorrerão erros `SQLITE_BUSY` / *database is locked* e filas de timeout.
2. **Sincronização em pasta do Google Drive:** Manter um banco de 6,36 GB dentro do Google Drive provoca corrupção silenciosa, travamentos de I/O, locks externos do cliente de sync e upload constante de gigabytes a cada commit WAL.
3. **Ausência de compressão colunar nativa:** Cada linha ocupa ~770 bytes com índices B-Tree. Não há *hypertables*, particionamento automático por tempo nem políticas nativas de retenção/compressão.
4. **Sem rollups materializados automáticos:** Como evidenciado por `SensorAggregates = 0 linhas`, o banco acumula dados brutos indefinidamente, degradando consultas de gráficos históricos.

> **Uso correto do SQLite:** Apenas no **Agente Windows local** como buffer offline (store-and-forward) de curta duração quando o servidor central estiver inacessível.

---

## 4. Arquitetura Recomendada: PostgreSQL 16 + TimescaleDB

```mermaid
flowchart LR
    A["Agentes Windows (100-200 PCs)"] -->|"Batch HTTPS / gRPC"| B["API de Ingestao (COPY / Batch Insert)"]
    B --> C["Camada Quente: sensor_readings (7 dias, compressao 90% apos 24h)"]
    C -->|"Continuous Aggregate 5m"| D["Camada Morna: sensor_agg_5m (90 dias)"]
    D -->|"Continuous Aggregate 1h"| E["Camada Fria: sensor_agg_1h (1 a 5 anos)"]
    B --> F["Tabelas Relacionais: inventario, usuarios, auditoria, alertas"]
```

### 4.1 Políticas por Camada

| Camada | Tabela / View | Granularidade | Retenção | Compressão |
| :--- | :--- | :--- | :--- | :--- |
| **Quente** | `sensor_readings` (hypertable) | Bruto (10–60s) | **7 dias** | Nativa após **24h** (~90%) |
| **Morna** | `sensor_agg_5m` (continuous agg) | 5 minutos (`min/max/avg`) | **90 dias** | Nativa após **7 dias** (~90%) |
| **Fria** | `sensor_agg_1h` (continuous agg) | 1 hora (`min/max/avg`) | **1 a 5 anos** | Nativa após **30 dias** (~90%) |
| **Inventário** | `software_inventory_items` | Snapshot / diff | Último estado + histórico 180d | N/A (relacional) |
| **Alertas** | `alert_instances` | Evento | 180d resolvidos / indefinido abertos | Deduplicação obrigatória |
| **Auditoria / Usuários** | `audit_logs`, `users` | Evento | **1 a 5 anos** (compliance) | Particionamento anual |

### 4.2 DDL de Referência (TimescaleDB)

```sql
-- 1. Hypertable de leituras brutas (chunks de 1 dia)
SELECT create_hypertable('sensor_readings', 'recorded_at', chunk_time_interval => INTERVAL '1 day');

-- 2. Compressão nativa após 24h (~90% menor)
ALTER TABLE sensor_readings SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'device_id, sensor_id',
  timescaledb.compress_orderby = 'recorded_at DESC'
);
SELECT add_compression_policy('sensor_readings', INTERVAL '24 hours');
SELECT add_retention_policy('sensor_readings', INTERVAL '7 days');

-- 3. Continuous Aggregate 5m (Camada Morna - 90 dias)
CREATE MATERIALIZED VIEW sensor_agg_5m
WITH (timescaledb.continuous) AS
SELECT
  time_bucket('5 minutes', recorded_at) AS bucket,
  device_id, sensor_id,
  AVG(value) AS avg_val, MIN(value) AS min_val, MAX(value) AS max_val, COUNT(*) AS samples
FROM sensor_readings
GROUP BY bucket, device_id, sensor_id;

SELECT add_retention_policy('sensor_agg_5m', INTERVAL '90 days');

-- 4. Continuous Aggregate 1h (Camada Fria - 1 a 5 anos)
CREATE MATERIALIZED VIEW sensor_agg_1h
WITH (timescaledb.continuous) AS
SELECT
  time_bucket('1 hour', recorded_at) AS bucket,
  device_id, sensor_id,
  AVG(value) AS avg_val, MIN(value) AS min_val, MAX(value) AS max_val, COUNT(*) AS samples
FROM sensor_readings
GROUP BY bucket, device_id, sensor_id;

SELECT add_retention_policy('sensor_agg_1h', INTERVAL '365 days'); -- ou '1825 days' (5 anos)
```

---

## 5. Otimizações de Coleta Recomendadas no Agente

Enviar 588 sensores na mesma frequência desperdiça CPU, rede e disco. Recomendação para **reduzir ~80% do volume sem perder qualidade diagnóstica**:

1. **Tier 1 — Sensores críticos (~40–60 sensores):** CPU %, RAM %, temperatura CPU/GPU, espaço livre em disco principal, latência/tráfego de rede → enviar a cada **10–15 segundos**.
2. **Tier 2 — Sensores secundários (~530 sensores):** voltagens, clocks por núcleo, ventiladores, contadores detalhados → enviar a cada **60 segundos** (ou apenas em **variação relevante / *deadband***).
3. **Deduplicação de inventário:** Enviar `SoftwareInventoryItems` por **diff/hash** (1x por dia ou quando houver alteração), não em todo heartbeat.
4. **Deduplicação de alertas:** Evitar gerar novas linhas em `AlertInstances` enquanto o mesmo alerta permanecer ativo (usar contador/estado + `last_seen_at`).
5. **Envio em lote (Batch):** Agrupar leituras no agente e enviar via `POST` compactado (gzip/zstd) + escrita no PostgreSQL via `COPY` (em vez de `INSERT` unitário).

---

## 6. Dimensionamento Mínimo de Servidor (VPS / On-Prem)

Considerando **PostgreSQL 16 + TimescaleDB**, coleta otimizada (-80%), retenção `7d quente / 90d morna / 1-5a fria` e margem de segurança de 2× para crescimento e backups:

| Recurso | **100 PCs (Mínimo / Recomendado)** | **200 PCs (Mínimo / Recomendado)** |
| :--- | :--- | :--- |
| **vCPU** | 4 vCPU / **8 vCPU** | 8 vCPU / **12–16 vCPU** |
| **RAM** | 8 GB / **16 GB** | 16 GB / **32 GB** |
| **Disco (SSD NVMe)** | **250 GB** / 500 GB NVMe | **500 GB** / 1 TB NVMe |
| **IOPS recomendados** | ≥ 3.000 IOPS | ≥ 6.000 IOPS |
| **Rede** | 1 Gbps | 1 Gbps |
| **Backup** | `pgBackRest` / snapshots diários fora do servidor | `pgBackRest` / snapshots diários fora do servidor |

> [!IMPORTANT]
> **Regra de ouro:** Nunca hospedar o PostgreSQL nem o SQLite de servidor dentro de pastas sincronizadas (Google Drive, OneDrive, Dropbox). Utilize volume local NVMe dedicado.
