# InfraWatch Enterprise

Plataforma corporativa multi-tenant de **monitoramento de hardware em tempo real**, **inventário de ativos (hardware e software)**, **auditoria inteligente de alterações de hardware**, **gestão de eventos/alertas** e **operações de TI**, com agente nativo para Windows.

---

## Principais Funcionalidades

- **Monitoramento de Hardware em Tempo Real:** coleta de sensores reais (CPU, RAM, GPU, discos/SMART, temperaturas, ventoinhas, tensões, energia e rede) via `LibreHardwareMonitorLib`, WMI/CIM e Performance Counters, preservando sensores sem permissão como `Unavailable` (nunca convertendo valores ausentes em `0`).
- **Inventário Oficial & Governança de Alterações:** snapshot estruturado de hardware e software (Registro Windows), aprovação formal de inventário inicial, versionamento otimista, detecção de substituições/remoções resistente a coletas parciais e fluxo de aprovação/contestação auditável.
- **Multi-Tenancy e RBAC Corporativo:** isolamento por `TenantId` e `CompanyId` (intra-tenant), perfis granulares (`SuperAdmin`, `CompanyAdmin`, `Operator`, `Viewer`), autenticação JWT e suporte a MFA (TOTP) com proteção contra força bruta.
- **Agente Windows Resiliente:** executado como Windows Service (`InfraWatch Agent`) ou CLI, com fila offline em SQLite, compressão GZip na telemetria, credenciais protegidas via Windows DPAPI com ACL restritiva e instalador corporativo MSI (WiX Toolset v5).
- **Painel NOC/Enterprise:** interface React 18 + TypeScript + Apache ECharts + TanStack Query/Table + SignalR com 23 telas operacionais, relatórios CSV seguros contra CSV Injection e suporte opcional a diagnóstico assistido por IA.

---

## Stack Tecnológica

| Camada | Tecnologias |
|---|---|
| **Backend API & Worker** | .NET `8.0.421` LTS, ASP.NET Core 8, EF Core `8.0.11`, SignalR, Swashbuckle |
| **Banco de Dados** | PostgreSQL 16 + TimescaleDB (Docker/Produção) e SQLite (Dev Local / Testes) |
| **Frontend Web** | Node.js `v22.23.4`, React `18.3.1`, TypeScript `5.7.2`, Vite `6.4.6`, Tailwind CSS `3.4.17`, Apache ECharts `5.6.0`, TanStack Query/Table, `@microsoft/signalr`, Lucide Icons |
| **Agente Windows** | `net8.0-windows`, `LibreHardwareMonitorLib` `0.9.3` (MPL-2.0), `System.Management`, `PerformanceCounter`, `EventLog`, `Microsoft.Data.Sqlite`, `ProtectedData` (DPAPI) |
| **Instalador & Infra** | WiX Toolset v5 (`WixToolset.Sdk/5.0.2`), Docker Compose, Nginx `1.27-alpine`, GitHub Actions |

---

## Estrutura do Repositório

```text
├── agent/                          # Agente Windows (.NET 8) + Testes + Instalador WiX v5 MSI
├── apps/web/                       # Portal Web SPA (React 18 + Vite + ECharts)
├── docs/                           # Manuais técnicos, operacionais, licenças e registros da fábrica
├── infrastructure/                 # Dockerfiles, Nginx reverse proxy e script TimescaleDB
├── scripts/                        # Scripts operacionais (start, stop, backup, restore, update)
├── services/
│   ├── api/InfraWatch.Api/         # API REST + SignalR Hub
│   └── worker/InfraWatch.Worker/   # Worker de alertas, offline e retenção
├── shared/contracts/               # DTOs e enums compartilhados (InfraWatch.Contracts)
├── tests/integration/              # Testes de integração da API (InfraWatch.IntegrationTests)
├── docker-compose.yml              # Stack completa (TimescaleDB + API + Worker + Web + Nginx)
├── InfraWatch.sln                  # Solução .NET (11 projetos)
└── FINAL_DELIVERY.md               # Relatório completo de entrega e validação
```

---

## Início Rápido

### Opção 1 — Execução Local (Desenvolvimento com SQLite)

```powershell
# 1. Compilar e rodar testes (24/24)
dotnet build InfraWatch.sln
dotnet test InfraWatch.sln

# 2. Subir a API (Terminal 1)
dotnet run --project services/api/InfraWatch.Api/InfraWatch.Api.csproj --urls http://127.0.0.1:5050

# 3. Subir o Frontend (Terminal 2)
cd apps/web
npm install
npm run dev
```

Acesse o painel em **`http://127.0.0.1:5173`** e conclua o **Bootstrap do Administrador Inicial**.

### Opção 2 — Docker Compose (PostgreSQL 16 + TimescaleDB)

```powershell
# 1. Copie .env.example para .env e substitua TODOS os placeholders CHANGE_ME_*
Copy-Item .env.example .env

# 2. Suba a stack completa (requer Docker Desktop/Engine ativo)
.\scripts\start.ps1
```

Acesse o painel em **`http://127.0.0.1:8080`**.

### Instalação do Agente Windows

**Via MSI (produção / GPO / Intune — requer privilégio administrativo):**
```powershell
msiexec /i "agent\InfraWatch.Agent.Installer\bin\Release\InfraWatchAgent.msi" /qn SERVER_URL="https://seu-servidor:8443" ENROLLMENT_TOKEN="SEU_TOKEN"
```

**Via CLI (diagnóstico e execução pontual):**
```powershell
InfraWatch.Agent.exe --diagnose
InfraWatch.Agent.exe --enroll --server http://127.0.0.1:5050 --token SEU_TOKEN
InfraWatch.Agent.exe --run-once
```

---

## Documentação Completa

- **[FINAL_DELIVERY.md](FINAL_DELIVERY.md)** — Relatório completo de entrega, testes reais, segurança e limitações.
- **[docs/MANUAL_ADMINISTRADOR.md](docs/MANUAL_ADMINISTRADOR.md)** — Uso do painel, bootstrap, empresas, usuários, MFA, alertas, governança de inventário e relatórios.
- **[docs/MANUAL_TECNICO.md](docs/MANUAL_TECNICO.md)** — Arquitetura, projetos, endpoints, contratos, banco de dados e build.
- **[docs/MANUAL_OPERACOES.md](docs/MANUAL_OPERACOES.md)** — Implantação Docker/local, atualização, backup, restauração e troubleshooting.
- **[docs/LICENCAS_E_DEPENDENCIAS.md](docs/LICENCAS_E_DEPENDENCIAS.md)** — Inventário de dependências e orientações sobre licenças (incluindo MPL-2.0 do `LibreHardwareMonitorLib`).
- **[docs/factory/](docs/factory/)** — Registros da AI SOFTWARE FACTORY (`ARCHITECTURE.md`, `DECISIONS.md`, `TASKS.md`, `PROGRESS.md`, `TEST_REPORT.md`, `SECURITY_REPORT.md`, `CHANGELOG.md`).
