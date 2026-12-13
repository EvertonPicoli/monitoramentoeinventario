# CHANGELOG.md — Histórico de Alterações

## [1.0.0] - 2026-12-13
### Adicionado
- **Contratos Compartilhados (`InfraWatch.Contracts`):** enums e DTOs completos de telemetria, sensores, inventário, alterações de hardware, eventos, alertas, segurança e operações em `.NET 8.0.421` LTS (ADR-001).
- **Backend Enterprise (`InfraWatch.Api` e `InfraWatch.Worker`):**
  - 12 controllers REST (`/api/v1/*`) e SignalR Hub (`/hubs/telemetry`).
  - Suporte dual a PostgreSQL 16 + TimescaleDB (Docker/produção) e SQLite (desenvolvimento local e testes) — ADR-002.
  - Autenticação JWT, bootstrap inicial único, RBAC multi-empresa (`TenantId` + `CompanyId`) e MFA (TOTP) com lockout.
  - Motor de governança de inventário oficial (aprovação inicial, proteção contra coletas parciais, versionamento otimista, aprovação e contestação).
  - Motor de regras de alerta, relatórios CSV com neutralização de CSV Injection e diagnóstico assistido por IA opcional.
- **Painel Web NOC/Enterprise (`apps/web`):** 23 páginas em React 18, TypeScript, Vite `6.4.6`, Tailwind CSS, Apache ECharts, TanStack Query/Table, `@microsoft/signalr` e Lucide Icons.
- **Agente Nativo Windows (`InfraWatch.Agent`):**
  - Windows Service (`InfraWatch Agent`) e modo CLI (`--diagnose`, `--enroll`, `--run-once`).
  - Coletores reais via `LibreHardwareMonitorLib` `0.9.3` (MPL-2.0), WMI/CIM (`System.Management`), `PerformanceCounter`, `EventLog`, `ServiceController` e Registro de software, preservando sensores sem permissão como `Unavailable` (`null`).
  - Fila offline resiliente em SQLite (`Microsoft.Data.Sqlite`), compressão GZip na telemetria e credenciais protegidas via Windows DPAPI com ACL restritiva.
  - Instalador MSI x64 gerado com WiX Toolset v5 (`WixToolset.Sdk/5.0.2`) em `agent/InfraWatch.Agent.Installer/bin/Release/InfraWatchAgent.msi` utilizando `<IniFile>` nativo (sem PowerShell).
- **Infraestrutura e Operações:** `docker-compose.yml`, Dockerfiles multi-stage, Nginx `1.27-alpine` (`access_log off` em `/hubs/`), `init-timescaledb.sql`, `.env.example`, GitHub Actions CI e scripts `scripts/start.*`, `stop.ps1`, `backup.*`, `restore.ps1`, `update.ps1`.
- **Testes e Qualidade:** 16 testes unitários (`InfraWatch.Agent.Tests`), 8 testes de integração (`InfraWatch.IntegrationTests`) — total **24/24 aprovados** — e validação ao vivo ponta a ponta em Windows 11 Pro (`DESKTOP-UCCE0N1`, 222 sensores reais).
- **Documentação Final:** `FINAL_DELIVERY.md`, `README.md`, `docs/MANUAL_ADMINISTRADOR.md`, `docs/MANUAL_TECNICO.md`, `docs/MANUAL_OPERACOES.md`, `docs/LICENCAS_E_DEPENDENCIAS.md` e atualização completa de `docs/factory/*.md`.

### Corrigido (Ciclo de QA e Auditoria de Segurança)
- Isolamento intra-tenant obrigatório por `CompanyId` no `InfraWatchDbContext` e nos controllers + validação de FKs (ALTA-02 / teste `CrossCompanyIsolation`).
- Restrição de `AgentVersion` exclusivamente a `SuperAdmin` com exigência de HTTPS (CRÍTICA-01).
- Substituição de custom action PowerShell no `Package.wxs` por `<IniFile>` nativo com consumo único de `bootstrap.ini` (CRÍTICA-02).
- Proteção anti-SSRF (`AllowAutoRedirect = false`), allowlist de canal e limite de 200 MB no updater (ALTA-01, MÉDIA-02).
- Lockout em MFA e proteção contra sobrescrita de MFA ativo (ALTA-03).
- Rejeição de `BatchId == Guid.Empty` (MÉDIA-01), ACL restritiva em `DpapiCredentialStore` (MÉDIA-03), permissão `ChangesApprove` em `Investigate` (MÉDIA-06), `x-goog-api-key` + escape `</telemetry_data>` (MÉDIA-07), neutralização de CSV Injection, `Swagger:Enabled = false` em produção, `Cache-Control: no-store` e `access_log off` em `/hubs/` no Nginx (MÉDIA-08).

## [0.1.0] - 2026-12-13
### Adicionado
- Infraestrutura multiagentes **AI SOFTWARE FACTORY** configurada no workspace (`AGENTS.md`, `.agents/agents/`, `.agents/skills/`, `docs/factory/`).
