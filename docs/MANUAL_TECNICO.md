# Manual Técnico — InfraWatch Enterprise

Este documento descreve a arquitetura, organização da solução, contratos de API, modelo de dados, funcionamento do agente Windows, diretrizes de segurança e procedimentos de build/testes do **InfraWatch Enterprise**.

---

## 1. Visão Geral da Solução (`InfraWatch.sln`)

A solução .NET (`net8.0` / `net8.0-windows`, SDK `8.0.421` LTS) contém **11 projetos** na solução principal mais o projeto WiX v5 do instalador MSI:

| Projeto | Caminho | Target | Responsabilidade |
|---|---|---|---|
| `InfraWatch.Contracts` | `shared/contracts/InfraWatch.Contracts` | `net8.0` | Enums e DTOs compartilhados entre API, Worker e Agente |
| `InfraWatch.Api` | `services/api/InfraWatch.Api` | `net8.0` | API REST (`/api/v1/*`), SignalR Hub (`/hubs/telemetry`), EF Core, RBAC, motor de inventário/alertas |
| `InfraWatch.Worker` | `services/worker/InfraWatch.Worker` | `net8.0` | Serviço de background (avaliação de alertas, detecção offline, agregação e retenção) |
| `InfraWatch.Agent.Core` | `agent/InfraWatch.Agent.Core` | `net8.0` | Configurações, modelos internos e abstrações do agente |
| `InfraWatch.Agent.Collectors` | `agent/InfraWatch.Agent.Collectors` | `net8.0-windows` | Coletores reais (LibreHardwareMonitor, WMI/CIM, PerfCounters, EventLog, Registro, Serviços) |
| `InfraWatch.Agent.Storage` | `agent/InfraWatch.Agent.Storage` | `net8.0-windows` | Fila offline SQLite (`Microsoft.Data.Sqlite`) e `DpapiCredentialStore` com ACL restritiva |
| `InfraWatch.Agent.Transport` | `agent/InfraWatch.Agent.Transport` | `net8.0` | Cliente HTTP com compressão GZip, retry, updater (limite 200 MB, `AllowAutoRedirect = false`) |
| `InfraWatch.Agent.Diagnostics` | `agent/InfraWatch.Agent.Diagnostics` | `net8.0-windows` | Modo `--diagnose` e verificação local de sensores/hardware |
| `InfraWatch.Agent` | `agent/InfraWatch.Agent` | `net8.0-windows` | Executável Windows Service (`InfraWatch Agent`) + CLI (`--diagnose`, `--enroll`, `--run-once`) |
| `InfraWatch.Agent.Tests` | `agent/InfraWatch.Agent.Tests` | `net8.0-windows` | 16 testes unitários xUnit do agente |
| `InfraWatch.IntegrationTests` | `tests/integration/InfraWatch.IntegrationTests` | `net8.0` | 8 testes de integração end-to-end da API via `WebApplicationFactory` + SQLite isolado |
| `InfraWatch.Agent.Installer` | `agent/InfraWatch.Agent.Installer` | WiX v5 (`5.0.2`) | Empacotamento `InfraWatchAgent.msi` (x64, serviço Windows + `<IniFile>` bootstrap) |

---

## 2. Backend API (`InfraWatch.Api`)

### 2.1. Controllers Implementados (`services/api/InfraWatch.Api/Controllers/`)
- `AuthController.cs` — `/api/v1/auth/*` (status, bootstrap-admin, login, me, setup/verificação MFA com lockout).
- `AgentIngressController.cs` — `/api/v1/agents/*` (enroll, heartbeat, configuration, telemetry com GZip e deduplicação por `BatchId`, inventory, events).
- `DevicesController.cs` — `/api/v1/devices/*` (listagem paginada, detalhe, revogação de credencial do agente).
- `SensorsController.cs` — `/api/v1/sensors/*` (árvore de sensores preservando `NumericValue = null` quando indisponível, séries temporais).
- `InventoryController.cs` — `/api/v1/inventory/*` (inventário coletado/oficial, aprovação inicial, histórico de versões).
- `ChangesController.cs` — `/api/v1/changes/*` (listagem de alterações de hardware, investigação com `ChangesApprove`, aprovação com concorrência otimista, contestação).
- `AlertsController.cs` — `/api/v1/alerts/*` (regras de alerta, disparos, reconhecimento/resolução).
- `DashboardController.cs` — `/api/v1/dashboard/*` (resumo executivo da frota).
- `CompaniesController.cs` — `/api/v1/companies/*` (empresas e unidades).
- `OperationsController.cs` — `/api/v1/operations/*` (manutenções, garantias, backups, serviços e diagnóstico assistido).
- `ReportsController.cs` — `/api/v1/reports/*` (relatórios CSV com neutralização de CSV Injection).
- `AdminController.cs` — `/api/v1/admin/*` (gestão de usuários, auditoria, `AgentVersion` restrito a `SuperAdmin` com HTTPS obrigatório).

### 2.2. Banco de Dados e Multi-Tenancy
- **Provedores suportados:**
  - `PostgreSql` (produção/Docker): PostgreSQL 16 + TimescaleDB inicializado com `infrastructure/database/init-timescaledb.sql` (hypertables, compressão e políticas de retenção configuráveis: 30d bruto / 180d 5min / 1825d horário).
  - `Sqlite` (desenvolvimento local e `InfraWatch.IntegrationTests`): arquivo local automático sem necessidade de servidor externo.
- **Isolamento:** Global Query Filters no `InfraWatchDbContext` combinando `TenantId` e `CompanyId` (para usuários não-`SuperAdmin`), além de validação de chaves estrangeiras entre entidades para impedir referências cross-company.

---

## 3. Frontend Web (`apps/web`)

- **Stack:** React `18.3.1`, TypeScript `5.7.2`, Vite `6.4.6`, Tailwind CSS `3.4.17`, Apache ECharts `5.6.0`, TanStack Query `5.62.7`, TanStack Table `8.20.6`, React Router DOM `6.28.1`, React Hook Form + Zod, `@microsoft/signalr` `8.0.7`, Lucide React `0.468.0`.
- **Páginas (23 módulos em `apps/web/src/pages/`):** `LoginPage`, `DashboardPage`, `DevicesPage`, `DeviceDetailPage`, `MonitoringPage`, `SensorsPage`, `InventoryPage`, `SoftwarePage`, `ChangesPage`, `AlertsPage`, `EventsPage`, `ServicesPage`, `BackupsPage`, `MaintenancesPage`, `WarrantiesPage`, `DiagnosticsPage`, `ReportsPage`, `AgentsPage`, `CompaniesPage`, `SitesPage`, `UsersPage`, `AuditPage`, `SettingsPage`.
- **Proxy em Desenvolvimento (`vite.config.ts`):** encaminha `/api/v1` e `/hubs/telemetry` para a API local (`http://127.0.0.1:5050`).

---

## 4. Agente Windows (`InfraWatch.Agent`)

### 4.1. Coletores Reais (`InfraWatch.Agent.Collectors`)
- **Sensores de Hardware:** `LibreHardwareMonitorLib` `0.9.3` (CPU, GPU, placa-mãe, memória, armazenamento, ventoinhas, temperaturas, tensões, energia) + `PerformanceCounter`. Sensores sem permissão de leitura retornam estado explícito `Unavailable` / `SemPermissão` com valor nulo (`null`).
- **Inventário de Hardware:** WMI/CIM (`System.Management`) com normalização de strings OEM e fingerprint estável por componente/slot.
- **Inventário de Software:** leitura das chaves `Uninstall` do Registro Windows (x64 e WOW6432Node).
- **Eventos e Serviços:** `System.Diagnostics.EventLog` e `System.ServiceProcess.ServiceController`.

### 4.2. Resiliência, Transporte e Segurança
- **Fila Offline (`InfraWatch.Agent.Storage`):** banco SQLite local para armazenar lotes de telemetria/eventos em caso de queda de rede, com envio em lote e limpeza somente após confirmação do servidor.
- **Compressão e Deduplicação:** payload de telemetria enviado com `Content-Encoding: gzip` e `BatchId` único (`Guid` não vazio, rejeitado se `Guid.Empty`).
- **Credenciais DPAPI:** `DpapiCredentialStore` protege o token definitivo do agente usando Windows DPAPI (`DataProtectionScope.LocalMachine`) e aplica ACL restritiva (`LocalSystem` e `Administrators`).
- **Bootstrap MSI:** `Package.wxs` grava `C:\ProgramData\InfraWatch\Agent\bootstrap.ini` nativamente via `<IniFile>` do WiX (sem invocar PowerShell). Na primeira inicialização, o agente realiza enrollment, salva a credencial via DPAPI e apaga `bootstrap.ini` imediatamente.
- **Updater:** valida allowlist de canal, desabilita redirecionamentos automáticos (`AllowAutoRedirect = false`) contra SSRF e impõe limite máximo de 200 MB por download.

### 4.3. Flags de Linha de Comando (CLI)
- `--diagnose` `[--json]` — Executa diagnóstico local de hardware, software e sensores sem comunicar com o servidor.
- `--enroll --server <url> --token <token>` `[--allow-insecure-tls]` — Realiza enrollment manual e grava credencial DPAPI.
- `--run-once` — Executa um ciclo completo (heartbeat, configuração, eventos, inventário e telemetria) e encerra.

---

## 5. Comandos de Build e Testes Verificados

```powershell
# Build completo da solução .NET (11 projetos)
dotnet build InfraWatch.sln

# Execução de todos os testes unitários e de integração (24/24)
dotnet test InfraWatch.sln --nologo

# Publicação do Agente Windows x64 e compilação do MSI (WiX v5)
dotnet publish agent/InfraWatch.Agent/InfraWatch.Agent.csproj -c Release -r win-x64 --self-contained false
dotnet build agent/InfraWatch.Agent.Installer/InfraWatch.Agent.Installer.wixproj -c Release

# Build de produção do Frontend Web
cd apps/web
npm install
npm run build

# Validação de sintaxe do Docker Compose
docker compose --env-file .env.example config -q
```
