# TEST_REPORT.md — Relatório de Testes

Regra: nunca declarar um teste aprovado sem executá-lo e registrar o comando e saída real.

| Data | Escopo / Tipo | Comando Executado | Aprovados | Reprovados | Evidência / Observações |
|---|---|---|---|---|---|
| 2026-12-13 | Unitários — Agente Windows (`InfraWatch.Agent.Tests`) | `dotnet test InfraWatch.sln --nologo` | 15 | 0 | `Aprovado! – Com falha: 0, Aprovado: 15, Ignorado: 0, Total: 15, Duração: 242 ms - InfraWatch.Agent.Tests.dll (net8.0)` |
| 2026-12-13 | Integração — API Enterprise (`InfraWatch.IntegrationTests`) | `dotnet test InfraWatch.sln --nologo` | 7 | 1 | `Com falha! – Com falha: 1, Aprovado: 7, Ignorado: 0, Total: 8, Duração: 3 s - InfraWatch.IntegrationTests.dll (net8.0)` |

## Detalhamento dos Testes de Integração (`tests/integration/InfraWatch.IntegrationTests`)

Projeto adicionado à solução `InfraWatch.sln` executando a API real em memória via `WebApplicationFactory<AuthController>` com banco SQLite temporário isolado por teste.

### Cenários Aprovados (7/8)

1. **`AuthAndRbacIntegrationTests.Auth_Lifecycle_Bootstrap_SecondBootstrapRejected_LoginValidAndInvalid_UnauthorizedWithoutToken`** — **APROVADO**
   - `GET /api/v1/devices` sem token → `401 Unauthorized`.
   - `GET /api/v1/auth/status` antes do bootstrap (`HasAdminUser = false`, `MfaSupported = true`) e após bootstrap (`HasAdminUser = true`).
   - `POST /api/v1/auth/bootstrap-admin` → `201 Created` com JWT e `IsSuperAdmin = true`.
   - Segundo `POST /api/v1/auth/bootstrap-admin` → rejeitado com `409 Conflict`.
   - `POST /api/v1/auth/login` inválido → `401 Unauthorized`; válido → `200 OK` + acesso a `GET /api/v1/auth/me`.
2. **`AuthAndRbacIntegrationTests.Rbac_ViewerUser_CanReadDevices_CannotManageCompanies`** — **APROVADO**
   - Usuário `VIEWER` consegue consultar `GET /api/v1/devices` (`200 OK`) e recebe `403 Forbidden` ao tentar criar empresa (`POST /api/v1/companies`).
3. **`MultiTenancyAndAgentSecurityTests.EnrollmentToken_InvalidOrAlreadyConsumed_IsRejectedWith401`** — **APROVADO**
   - Token inválido rejeitado (`401 Unauthorized`).
   - Token com `MaxUses = 1` aceito no primeiro enrollment e rejeitado no reuso (`401 Unauthorized`).
4. **`MultiTenancyAndAgentSecurityTests.AgentAuth_InvalidOrRevokedCredentialRejected_AndDuplicateBatchIdDeduplicated`** — **APROVADO**
   - Credencial de agente inválida rejeitada (`401 Unauthorized`).
   - Envio duplicado de `BatchId` em `POST /api/v1/agents/telemetry` deduplicado (`deduplicated = true`), preservando apenas 1 leitura no banco.
   - Após revogação (`POST /api/v1/devices/{id}/revoke-agent`), credencial revogada rejeitada com `401 Unauthorized`.
5. **`TelemetryAndSensorsIntegrationTests.HeartbeatAndTelemetry_PreservesUnavailableNullValue_AndPopulatesSensorsTreeAndDashboardSummary`** — **APROVADO**
   - `POST /api/v1/agents/heartbeat` e `POST /api/v1/agents/telemetry` reais.
   - Sensor `Unavailable` com `NumericValue = null` preservado como `null` (não convertido para `0`) em `GET /api/v1/sensors/tree`.
   - `GET /api/v1/dashboard/summary` reflete frota online, servidores e `pendingReboot`.
6. **`InventoryAndHardwareChangesIntegrationTests.InventoryGovernance_FullLifecycle_PartialSafe_RamReplacement_IdenticalSerialChange_ApprovalConcurrency_AndContestation`** — **APROVADO**
   - Inventário inicial + `POST /api/v1/inventory/devices/{id}/approve-initial` (versão 1).
   - Coleta parcial (`CollectionReason = "partial"`, `IsPartial = true`) sem módulo RAM B2 **não** gerou remoção falsa.
   - Substituição Kingston 16 GB Serial `ABC123` Slot A2 → Kingston 32 GB Serial `XYZ456` Slot A2 detectada (`hardwareChangeDetected = true`).
   - Aprovação exige motivo/justificativa/responsável (`400 Bad Request` quando inválidos); aprovação válida atualiza `OfficialInventory` para v2 e preserva v1 e v2 em `OfficialInventoryVersion`.
   - Concorrência otimista: reenvio com `ExpectedVersion = 1` rejeitado com `409 Conflict`.
   - Substituição por módulo idêntico (32 GB, mesmo modelo) com serial diferente (`XYZ456` → `IDENTICAL-999`) detectada.
   - Contestação (`POST /api/v1/changes/{id}/contest`) mantém divergência visível com status `Contested` sem sobrescrever o inventário oficial v2.
7. **`AlertsAndReportsIntegrationTests.AlertRule_TriggersOnHighTelemetry_CanBeAcknowledged_AndInventoryCsvReportContainsDevice`** — **APROVADO**
   - Regra de alerta `ThresholdUpper` criada (`POST /api/v1/alerts/rules`), disparada via telemetria (`92.4 °C >= 80 °C`) e reconhecida (`POST /api/v1/alerts/{id}/acknowledge`).
   - Relatório CSV (`GET /api/v1/reports/inventory?format=csv`) gerado com `Content-Type: text/csv`, cabeçalho esperado e hostname do equipamento (`SRV-ALERTA-01`).

### Falha Encontrada na API (1/8 — Bug Real de Isolamento Multi-Empresa)

- **Teste reprovado:** `MultiTenancyAndAgentSecurityTests.CrossCompanyIsolation_UserFromCompanyB_CannotSeeOrAccess_DevicesSensorsOrChangesFromCompanyA`
- **Erro real:** `Assert.Equal() Failure: Values differ — Expected: 0, Actual: 1` em `GET /api/v1/devices` (linha 157).
- **Descrição do defeito:** Quando existem **Empresa A** e **Empresa B** no mesmo tenant e um usuário está vinculado exclusivamente à **Empresa B** (`company_id = CompanyB`, perfil `COMPANY_ADMIN`, `IsSuperAdmin = false`), o usuário da Empresa B consegue listar/visualizar equipamento da **Empresa A**.
- **Causa raiz observada:** `InfraWatchDbContext` aplica *Global Query Filter* somente em `ITenantScoped.TenantId`. Embora `TenantContextMiddleware` preencha `ITenantContext.CompanyId`, nem o `DbContext` nem os controllers (`DevicesController`, `SensorsController`, `ChangesController`, `InventoryController`, `AlertsController`, `DashboardController`, `ReportsController`, `CompaniesController`) filtram os recursos por `tenantContext.CompanyId` quando o usuário autenticado possui `CompanyId != null` e `!IsSuperAdmin`.
- **Ação recomendada:** Aplicar isolamento obrigatório por `CompanyId` (via Global Query Filter adicional ou filtro centralizado em todas as queries/rotas de dispositivos, sensores, inventário, alterações, alertas, dashboard e relatórios) sempre que `tenantContext.CompanyId.HasValue && !tenantContext.IsSuperAdmin && !tenantContext.BypassTenantFilter`, e reexecutar `dotnet test InfraWatch.sln --nologo`.
