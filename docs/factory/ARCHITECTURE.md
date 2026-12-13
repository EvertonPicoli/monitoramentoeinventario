# ARCHITECTURE.md — Arquitetura do Sistema InfraWatch Enterprise

## 1. Visão Geral

O **InfraWatch Enterprise** é uma plataforma modular multi-tenant composta por quatro blocos principais conectados por contratos compartilhados (`InfraWatch.Contracts`):

```mermaid
flowchart LR
    subgraph WindowsEndpoint["Endpoint Windows (Estação / Servidor)"]
        Agent["InfraWatch.Agent (.NET 8 Windows Service)"]
        LocalDb[("SQLite Local\n(Buffer Offline)")]
        Agent <--> LocalDb
    end

    subgraph Platform["InfraWatch Platform"]
        Api["InfraWatch.Api (.NET 8 Web API)"]
        Worker["InfraWatch.Worker (.NET 8 Background Worker)"]
        Db[("PostgreSQL + TimescaleDB\n(ou SQLite em Dev Local)")]
        Web["InfraWatch.Web\n(React + TS + Vite + Tailwind + ECharts)"]
    end

    Agent -- "HTTPS + Agent Token\n(Enroll, Heartbeat, Telemetry, Inventory, Events)" --> Api
    Web -- "HTTPS + JWT (RBAC + TenantId)" --> Api
    Api <--> Db
    Worker <--> Db
```

## 2. Stack Tecnológica Validada

| Camada | Tecnologia | Observações |
|---|---|---|
| **Contratos Compartilhados** | .NET 8.0 LTS (`InfraWatch.Contracts`) | Enums e DTOs tipados usados por API, Worker e Agente |
| **Backend API** | ASP.NET Core 8.0, EF Core 8, JWT Bearer, Swagger/OpenAPI | Autenticação de usuários (JWT + RBAC) e agentes (Token/Credencial por dispositivo) |
| **Worker** | .NET 8 Worker Service | Detecção de offline, avaliação de alertas, confirmação de mudanças de hardware, retenção |
| **Banco de Dados (Produção)** | PostgreSQL 16 + TimescaleDB | Hypertables para `SensorReadings` e `DeviceEvents`, políticas de compressão e retenção |
| **Banco de Dados (Dev Local)** | SQLite (EF Core Sqlite) | Execução sem Docker com seed automático e suporte completo a testes de integração |
| **Frontend Web** | React 18, TypeScript, Vite, Tailwind CSS, Apache ECharts | SPA responsiva com gráficos de séries temporais, filtros por tenant e auditoria |
| **Agente Windows** | .NET 8 Worker Service (`UseWindowsService`) + SQLite | Coleta WMI/CIM, contadores de desempenho, SMART/sensores, software, Event Log, postura de segurança |
| **Instalador Windows** | WiX Toolset v4/v5 SDK via NuGet | Geração de MSI corporativo silencioso (`msiexec /i ... TENANT_KEY=... SERVER_URL=...`) |

## 3. Estrutura de Diretórios da Solução

```text
InfraWatch.sln
├── shared/
│   └── contracts/
│       └── InfraWatch.Contracts/        # Enums, Agent DTOs, API DTOs
├── backend/
│   ├── src/
│   │   ├── InfraWatch.Domain/           # Entidades de domínio multi-tenant
│   │   ├── InfraWatch.Infrastructure/   # EF Core DbContext, PostgreSQL/SQLite, Migrations
│   │   ├── InfraWatch.Api/              # Controllers, Auth, Middleware Tenant, Services
│   │   └── InfraWatch.Worker/           # Jobs recorrentes (offline, alertas, retenção)
│   └── tests/
│       └── InfraWatch.Api.Tests/        # Testes unitários e de integração
├── agent/
│   ├── src/
│   │   └── InfraWatch.Agent/            # Windows Service, Coletores, Fila SQLite, Sync
│   ├── installer/
│   │   └── InfraWatch.Agent.Installer/  # Projeto WiX MSI
│   └── tests/
│       └── InfraWatch.Agent.Tests/      # Testes unitários dos coletores e buffer offline
├── frontend/                            # React + TypeScript + Vite + Tailwind + ECharts
├── deploy/                              # Dockerfiles, docker-compose.yml, scripts TimescaleDB
└── docs/                                # Documentação técnica e memória da fábrica
```

## 4. Modelagem de Dados e Multi-Tenancy

### 4.1 Entidades Principais
- **Tenant & Identidade:** `Tenant`, `User`, `Role`, `EnrollmentToken`, `AuditLog`
- **Dispositivos & Agentes:** `Device`, `AgentCredential`, `DeviceConfiguration`, `AgentDiagnostic`, `AgentUpdateManifest`
- **Telemetria (Séries Temporais):** `SensorDescriptor`, `SensorReading` (hypertable TimescaleDB particionada por `CollectedAtUtc`)
- **Inventário:** `InventorySnapshot`, `HardwareComponent`, `SoftwareItem`
- **Detecção de Alterações de Hardware:** `HardwareChangeEvent`, `HardwareChangeAuditEntry`
- **Eventos & Segurança:** `DeviceEvent`, `SecurityPostureSnapshot`, `ServerRoleStatus`, `BackupJobStatus`
- **Alertas:** `AlertRule`, `Alert`

### 4.2 Isolamento Multi-Tenant
- Todas as entidades de negócio implementam `ITenantEntity` (`Guid TenantId`).
- `InfraWatchDbContext` aplica **Global Query Filters** automáticos usando o `ITenantContext` resolvido por requisição:
  - Requisições de usuários: extraído do claim `tenant_id` do JWT (com validação de permissão para SuperAdmin quando aplicável).
  - Requisições de agentes: extraído da credencial validada do dispositivo (`AgentCredential` -> `DeviceId` + `TenantId`).
- Chaves únicas e índices compostos sempre incluem `TenantId` como prefixo (`(TenantId, DeviceId, ...)`).

## 5. Contratos de Comunicação do Agente (`api/v1/agent/*`)

1. `POST /api/v1/agent/enroll` (`AgentEnrollRequest` -> `AgentEnrollResponse`): pareamento inicial via `EnrollmentToken` do tenant; retorna `DeviceId`, `TenantId`, credencial do agente e configuração inicial.
2. `POST /api/v1/agent/heartbeat` (`AgentHeartbeatRequest` -> `AgentHeartbeatResponse`): sinal de vida, estado operacional, versão do agente e detecção de mudança de configuração/atualização.
3. `POST /api/v1/agent/telemetry` (`TelemetryBatchRequest`): envio em lote de descritores de sensores e leituras com estado de disponibilidade (`SensorAvailabilityState`) e qualidade (`SensorQuality`).
4. `POST /api/v1/agent/inventory` (`InventorySnapshotRequest`): envio de snapshot completo de hardware, software, postura de segurança, papéis de servidor e status de backup.
5. `POST /api/v1/agent/events` (`EventsBatchRequest`): envio em lote de eventos relevantes do Windows Event Log e eventos internos do agente.
6. `GET /api/v1/agent/configuration` (`AgentConfigurationResponse`): intervalos de coleta, perfil de monitoramento e manifesto de atualização opcional.
7. `POST /api/v1/agent/diagnostics` (`AgentDiagnosticsRequest`): saúde interna do agente (fila offline, erros de coleta, uso de CPU/RAM do serviço).
8. `POST /api/v1/agent/update-status` (`AgentUpdateStatusRequest`): reporte do ciclo de auto-atualização do agente.

## 6. Detecção Inteligente de Alterações de Hardware

Para evitar falsos positivos (ex.: falha momentânea de WMI, variação de ordem de enumeração ou leitura transitória):
1. **Normalização:** Serial numbers vazios/genéricos (`To be filled by O.E.M.`, `Default string`, `None`) são sanitizados; strings são aparadas e normalizadas.
2. **Chave Estável (Fingerprint):** Cada componente recebe uma chave canônica baseada em categoria + slot/localização física + identificador estável (serial normalizado ou modelo+barramento).
3. **Confirmação por Coletas Independentes:** Uma alteração detectada inicialmente entra em `Detected` / `AwaitingConfirmation` e só é promovida para `AwaitingAnalysis` (gerando alerta) após confirmação em **2 coletas independentes consecutivas** (ou imediatamente para eventos críticos configurados).
4. **Ciclo de Auditoria:** Operadores podem classificar com `HardwareChangeReason` (ex.: `Upgrade`, `DefectReplacement`, `UnauthorizedChange`) e transitar status até `Approved`, `Contested`, `Resolved` ou `Cancelled`.

## 7. Segurança e Observabilidade

- **Transporte:** TLS obrigatório em produção; credenciais de agente armazenadas com hash seguro (SHA-256 com salt / segredo rotacionável).
- **Autorização:** RBAC (`SuperAdmin`, `TenantAdmin`, `Operator`, `Auditor`, `ReadOnly`).
- **Auditoria:** Registro imutável de ações administrativas, alterações de configuração e decisões sobre mudanças de hardware.
- **Health Checks:** `/health/live` e `/health/ready` para orquestração Docker/Kubernetes.
