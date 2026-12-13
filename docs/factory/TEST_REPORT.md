# TEST_REPORT.md — Relatório de Testes

Regra: nunca declarar um teste aprovado sem executá-lo e registrar o comando e saída real.

## 1. Resumo Consolidado (Ciclo Final — Após Correções)

| Data | Escopo / Tipo | Comando / Ambiente | Aprovados | Reprovados | Evidência / Observações |
|---|---|---|---|---|---|
| 2026-12-13 | Build da Solução .NET (11 projetos) | `dotnet build InfraWatch.sln` | 11/11 | 0 | **0 erros, 0 avisos** |
| 2026-12-13 | Unitários — Agente Windows (`InfraWatch.Agent.Tests`) | `dotnet test InfraWatch.sln` | **16** | **0** | 16/16 aprovados (Ciclo 1 tinha 15/15; +1 teste adicionado no ciclo de correção) |
| 2026-12-13 | Integração — API Enterprise (`InfraWatch.IntegrationTests`) | `dotnet test InfraWatch.sln` | **8** | **0** | **8/8 aprovados** (falha de `CrossCompanyIsolation` do Ciclo 1 corrigida e revalidada) |
| 2026-12-13 | Total Suíte .NET (`dotnet test`) | `dotnet test InfraWatch.sln` | **24** | **0** | **24/24 aprovados, 0 falhas** |
| 2026-12-13 | Frontend TypeScript + Vite Build (`apps/web`) | `npm run build` | OK | 0 | **0 erros TypeScript**, bundle produção Vite `6.4.6` gerado |
| 2026-12-13 | Instalador MSI WiX v5 (`InfraWatch.Agent.Installer`) | `dotnet build ...wixproj -c Release` | OK | 0 | **0 erros, 0 avisos** → `agent/InfraWatch.Agent.Installer/bin/Release/InfraWatchAgent.msi` |
| 2026-12-13 | Sintaxe Docker Compose | `docker compose --env-file .env.example config -q` | OK | 0 | **Exit code 0** (daemon Docker Desktop não estava ativo no host) |
| 2026-12-13 | **Teste Ao Vivo Ponta a Ponta (Windows 11 Pro real — `DESKTOP-UCCE0N1`)** | API `http://127.0.0.1:5050` + Vite `http://127.0.0.1:5173` + `InfraWatch.Agent.exe` | OK | 0 | Ver Seção 3 abaixo |
| 2026-12-13 | Inspeção Visual Automatizada (`BROWSER`) | Subagente `browser` (`eac8ff91-6841-4358-9d3c-cac3bb024f44`) | - | Bloqueado | Falhou por ausência do Chrome com DevTools remoto ativo (`DevToolsActivePort ENOENT`) |

---

## 2. Histórico do Ciclo 1 (QA) e Correção Aplicada

- No **Ciclo 1** (`f8cd8d79-80fd-4525-a985-ebf8ac2f5883`), a suíte registrou **15/15** em `InfraWatch.Agent.Tests` e **7/8** em `InfraWatch.IntegrationTests`, identificando um bug real em `MultiTenancyAndAgentSecurityTests.CrossCompanyIsolation_UserFromCompanyB_CannotSeeOrAccess_DevicesSensorsOrChangesFromCompanyA` (`Expected: 0, Actual: 1` em `GET /api/v1/devices`).
- **Correção:** o agente `BACKEND` (`46037280-7bc2-4ab1-bd2e-1fb99fc47ca4`) implementou o filtro obrigatório de `CompanyId` intra-tenant no `InfraWatchDbContext` e nos controllers + validação de FKs.
- **Revalidação Final:** todos os **8/8** testes de integração e **16/16** testes do agente passaram (**24/24 aprovados, 0 falhas**).

### Cenários Cobertos em `InfraWatch.IntegrationTests` (8/8 Aprovados)
1. `Auth_Lifecycle_Bootstrap_SecondBootstrapRejected_LoginValidAndInvalid_UnauthorizedWithoutToken` — **APROVADO**
2. `Rbac_ViewerUser_CanReadDevices_CannotManageCompanies` — **APROVADO**
3. `EnrollmentToken_InvalidOrAlreadyConsumed_IsRejectedWith401` — **APROVADO**
4. `AgentAuth_InvalidOrRevokedCredentialRejected_AndDuplicateBatchIdDeduplicated` — **APROVADO**
5. `HeartbeatAndTelemetry_PreservesUnavailableNullValue_AndPopulatesSensorsTreeAndDashboardSummary` — **APROVADO**
6. `InventoryGovernance_FullLifecycle_PartialSafe_RamReplacement_IdenticalSerialChange_ApprovalConcurrency_AndContestation` — **APROVADO**
7. `AlertRule_TriggersOnHighTelemetry_CanBeAcknowledged_AndInventoryCsvReportContainsDevice` — **APROVADO**
8. `CrossCompanyIsolation_UserFromCompanyB_CannotSeeOrAccess_DevicesSensorsOrChangesFromCompanyA` — **APROVADO** (corrigido no Ciclo 2)

---

## 3. Evidência do Teste Ao Vivo Ponta a Ponta (Windows 11 Pro — `DESKTOP-UCCE0N1`)

Executado pelo `ORCHESTRATOR` na estação real Windows 11 Pro:
1. API local (`http://127.0.0.1:5050`) e Frontend Vite (`http://127.0.0.1:5173`) iniciados.
2. Bootstrap do administrador inicial, criação de Empresa e geração de Token temporário de enrollment concluídos.
3. `InfraWatch.Agent.exe --diagnose`:
   - **23 componentes de hardware** coletados.
   - **300 softwares** identificados via Registro do Windows.
   - **207 sensores** via `LibreHardwareMonitorLib` (**132 disponíveis**, **75 `SemPermissão`** preservados sem virar zero).
   - **15 Performance Counters** coletados.
4. `InfraWatch.Agent.exe --enroll` + `--run-once`:
   - **HTTP 200** em `enroll`, `heartbeat`, `configuration`, `events`, `inventory` e `telemetry` (com compressão **GZip**).
   - **222 sensores reais** gravados em 6 categorias no banco de dados.
5. Aprovação inicial de inventário (`Version = 1`) e download de relatório CSV (`HTTP 200`) validados através do proxy do Vite (`http://127.0.0.1:5173`).

---

## 4. Testes Não Executados / Pendentes (Documentados Honestamente)

- Testes E2E visuais no navegador (Playwright / Chrome com DevTools remoto ativo).
- Execução real dos containers Docker Compose com PostgreSQL 16 + TimescaleDB (daemon Docker Desktop desligado no host).
- Instalação real do `InfraWatchAgent.msi` como Windows Service elevado (exige elevação administrativa).
- Testes de carga (1.000–10.000 dispositivos concorrentes).
