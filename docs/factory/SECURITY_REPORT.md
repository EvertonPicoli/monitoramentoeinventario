# SECURITY_REPORT.md — Relatório de Auditoria de Segurança

Auditoria independente conduzida pelo agente `SECURITY` (`f6b392b7-a1dd-475a-8fd3-ce1245c44a15`) com remediações aplicadas nos ciclos de correção por `BACKEND` (`46037280-7bc2-4ab1-bd2e-1fb99fc47ca4`), `WINDOWS_AGENT` (`68819e2c-9025-422a-a44b-1a43c410b85a`) e `FRONTEND` (`f4e8a487-b027-4f40-b1a4-3468f782deac`).

## 1. Achados Corrigidos no Ciclo 1

| Data | ID | Severidade | Componente / Arquivo | Descrição | Remediação Aplicada | Status |
|---|---|---|---|---|---|---|
| 2026-12-13 | CRÍTICA-01 | Crítica | `AdminController` (`AgentVersion`) | Cadastro/gestão de versões do agente sem restrição exclusiva a `SuperAdmin` e sem exigência estrita de HTTPS | Restrito exclusivamente a `SuperAdmin` com validação obrigatória de URL HTTPS | CORRIGIDO |
| 2026-12-13 | CRÍTICA-02 | Crítica | `agent/InfraWatch.Agent.Installer/Package.wxs` | Uso de custom action PowerShell para bootstrap de token MSI (risco de injeção/exposição em linha de comando) | Substituído por `<IniFile>` nativo do WiX gravando `bootstrap.ini` com consumo único e deleção imediata pelo agente | CORRIGIDO |
| 2026-12-13 | ALTA-01 | Alta | `InfraWatch.Agent.Transport` / API | Risco de SSRF via redirecionamento HTTP automático e ausência de allowlist de canal | Aplicado `AllowAutoRedirect = false` + allowlist explícita de canais | CORRIGIDO |
| 2026-12-13 | ALTA-02 | Alta | `InfraWatchDbContext` e Controllers | Falta de isolamento intra-tenant por `CompanyId` e validação de FKs entre empresas | Aplicado filtro obrigatório por `CompanyId` (para usuários não-`SuperAdmin`) + validação de FKs; validado pelo teste `CrossCompanyIsolation` (8/8 aprovados) | CORRIGIDO |
| 2026-12-13 | ALTA-03 | Alta | `AuthController` (MFA) | Ausência de lockout contra força bruta em códigos MFA e risco de sobrescrita de MFA já ativo | Implementado lockout em tentativas falhas de MFA e proteção contra sobrescrita de MFA ativo | CORRIGIDO |
| 2026-12-13 | MÉDIA-01 | Média | `AgentIngressController` | Aceitação de `BatchId == Guid.Empty` na ingestão de telemetria | Rejeição explícita de `BatchId == Guid.Empty` | CORRIGIDO |
| 2026-12-13 | MÉDIA-02 | Média | `InfraWatch.Agent.Transport` (Updater) | Download de atualização sem limite de tamanho e com redirect automático | Aplicado `AllowAutoRedirect = false` e limite máximo de 200 MB no updater | CORRIGIDO |
| 2026-12-13 | MÉDIA-03 | Média | `DpapiCredentialStore` | Arquivo de credencial DPAPI sem ACL restritiva explícita | Aplicada ACL restritiva (`LocalSystem` + `Administrators`) no armazenamento DPAPI | CORRIGIDO |
| 2026-12-13 | MÉDIA-06 | Média | `ChangesController` (`Investigate`) | Endpoint `Investigate` sem exigência da permissão `ChangesApprove` | Adicionada exigência de permissão `ChangesApprove` em `Investigate` | CORRIGIDO |
| 2026-12-13 | MÉDIA-07 | Média | Integração IA (`OperationsController` / Serviço IA) | Chave de API e risco de prompt injection via fechamento de delimitador `</telemetry_data>` | Uso do cabeçalho `x-goog-api-key` e escape rigoroso de `</telemetry_data>` | CORRIGIDO |
| 2026-12-13 | MÉDIA-08 | Média | `ReportsController`, `Program.cs`, `nginx.conf` | Risco de CSV Injection, Swagger em produção, cache de respostas sensíveis e log de token em `/hubs/` | Neutralização de CSV Injection, `Swagger:Enabled = false` em produção, `Cache-Control: no-store` e `access_log off` em `/hubs/` no Nginx | CORRIGIDO |

## 2. Pendências de Hardening Pré-Produção (Documentadas Honestamente)

| ID | Prioridade | Componente | Pendência Recomendada antes de Produção Externa | Status |
|---|---|---|---|---|
| SEC-PEND-01 | Alta | `InfraWatch.Api` (Banco) | Implementar criptografia autenticada em repouso para `MfaSecretBase32` e `SystemSetting` marcados com `IsSecret = true` | PENDENTE |
| SEC-PEND-02 | Alta | `apps/web` + `AuthController` | Migrar JWT de `sessionStorage` para cookies `HttpOnly; Secure; SameSite=Strict` + endpoint dedicado de refresh/revogação | PENDENTE |
| SEC-PEND-03 | Média | `InfraWatchAgent.msi` | Assinar o instalador MSI com certificado comercial Authenticode (`signtool.exe`) antes do rollout corporativo | PENDENTE |
