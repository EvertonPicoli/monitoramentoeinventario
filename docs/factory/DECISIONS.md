# DECISIONS.md — Architecture Decision Records (ADRs)

---

## ADR-001 — Adoção do .NET 8.0.421 LTS em vez de .NET 10

- **Status:** Aceito
- **Data:** 2026-12-13
- **Contexto:** O ambiente de desenvolvimento e build possui o SDK `.NET 8.0.421` (LTS) instalado e validado. Projetos corporativos com agentes Windows Service e backends de longa duração demandam estabilidade, suporte de longo prazo e total compatibilidade com bibliotecas de produção (EF Core 8, Npgsql, Microsoft.Data.Sqlite, WiX SDK).
- **Decisão:** Adotar `net8.0` (e `net8.0-windows` onde aplicável no agente Windows) em toda a solução `InfraWatch.sln`.
- **Consequências:**
  - Compilação imediata e determinística no ambiente atual sem exigir instalação de SDKs preview ou não instalados.
  - Suporte LTS garantido para API, Worker e Agente Windows.
  - Compatibilidade estável com ferramentas de CI/CD, Docker (`mcr.microsoft.com/dotnet/aspnet:8.0` / `sdk:8.0`) e pacotes NuGet maduros.

---

## ADR-002 — PostgreSQL + TimescaleDB em Produção/Docker e SQLite Opcional em Desenvolvimento Local

- **Status:** Aceito
- **Data:** 2026-12-13
- **Contexto:** A plataforma armazena grandes volumes de séries temporais (`SensorReadings`, `DeviceEvents`) que se beneficiam de particionamento automático, compressão e retenção do TimescaleDB sobre PostgreSQL. Contudo, em estações de desenvolvimento e pipelines leves sem Docker disponível, exigir PostgreSQL/TimescaleDB impede execução rápida e testes imediatos.
- **Decisão:** Suportar dois provedores configuráveis via `Database:Provider` (`PostgreSql` ou `Sqlite`) no `InfraWatchDbContext`:
  - **Produção / Docker:** PostgreSQL + TimescaleDB (com scripts SQL dedicados para criação de hypertables e políticas de retenção).
  - **Desenvolvimento Local / Testes:** SQLite com inicialização automática e seed de dados realistas.
- **Consequências:**
  - Paridade de modelo relacional no EF Core (evitando tipos proprietários sem fallback).
  - Permite rodar e validar 100% da API, Worker e Frontend localmente sem Docker.
  - Mantém escalabilidade enterprise de séries temporais quando implantado com PostgreSQL + TimescaleDB.

---

## ADR-003 — Empacotamento MSI via WiX Toolset v4/v5 SDK (NuGet)

- **Status:** Aceito
- **Data:** 2026-12-13
- **Contexto:** A implantação corporativa de agentes Windows via GPO, Intune ou SCCM exige um instalador `.msi` padronizado, silencioso e integrável ao `dotnet build` sem depender de instalação manual de binários legados do WiX v3 na máquina de build.
- **Decisão:** Utilizar `WixToolset.Sdk` (v4/v5) via pacote NuGet (`<Project Sdk="WixToolset.Sdk/...">`) para empacotar o `InfraWatch.Agent`, registrar o Windows Service, configurar recovery actions e aceitar propriedades MSI (`SERVER_URL`, `ENROLLMENT_TOKEN`, `MONITORING_PROFILE`).
- **Consequências:**
  - Build reproduzível do MSI com `dotnet build` em qualquer máquina ou pipeline CI Windows.
  - Instalação silenciosa nativa (`msiexec /i InfraWatch.Agent.msi /qn SERVER_URL=... ENROLLMENT_TOKEN=...`).
  - Facilidade de upgrade major/minor e desinstalação limpa.

---

## ADR-004 — Multi-Tenancy com TenantId Obrigatório, EF Core Global Query Filters e Isolamento por JWT / AgentCredential

- **Status:** Aceito
- **Data:** 2026-12-13
- **Contexto:** O InfraWatch Enterprise atende múltiplos clientes/unidades (tenants) na mesma instância. Vazamento de dados entre tenants é um risco crítico de segurança.
- **Decisão:**
  - Toda entidade operacional implementa `ITenantEntity` com propriedade obrigatória `Guid TenantId`.
  - O `InfraWatchDbContext` aplica **EF Core Global Query Filters** automáticos filtrando por `TenantId` atual (`ITenantContext`).
  - Usuários autenticam-se via JWT contendo `tenant_id` e `role`; o middleware resolve o contexto do tenant exclusivamente a partir do token validado (nunca confiando em query string/body arbitrários).
  - Agentes autenticam-se via `AgentCredential` (token por dispositivo armazenado com hash no banco), cujo vínculo com `(TenantId, DeviceId)` é imposto no servidor em toda ingestão.
- **Consequências:**
  - Defesa em profundidade contra vazamento cross-tenant em consultas LINQ.
  - Índices compostos iniciados por `TenantId` garantem boa performance de leitura por cliente.
  - Operações administrativas globais (`SuperAdmin`) exigem bypass explícito (`IgnoreQueryFilters()`) e auditado.

---

## ADR-005 — Detecção Inteligente de Alterações de Hardware com Normalização e Confirmação por Coletas Independentes

- **Status:** Aceito
- **Data:** 2026-12-13
- **Contexto:** Leituras de hardware via WMI/CIM/SMBIOS no Windows podem sofrer falhas transitórias, retornar placeholders de fabricante (`To be filled by O.E.M.`, `Default string`) ou alterar a ordem de enumeração após reinicializações, gerando falsos positivos de troca/remoção de peças.
- **Decisão:** Implementar um pipeline de detecção em três estágios:
  1. **Normalização:** Higienização de fabricantes, modelos, capacidades e números de série (descartando placeholders conhecidos).
  2. **Matching por Fingerprint Estável:** Comparação por categoria + localização/slot + identificador estável.
  3. **Confirmação por Coletas Independentes:** Alterações recém-detectadas recebem status `Detected` / `AwaitingConfirmation` e só avançam para `AwaitingAnalysis` (com abertura de alerta e notificação) após serem observadas consistentemente em **2 snapshots independentes consecutivos**.
- **Consequências:**
  - Redução drástica de falsos positivos operacionais.
  - Histórico auditável completo de upgrades, substituições por defeito e alterações não autorizadas (`HardwareChangeReason` + `HardwareChangeStatus`).


## Checklist Obrigatório de Versão e Build do Agente Windows (`InfraWatchAgent.msi`)

Sempre que a versão do Agente Windows for alterada (ex.: `1.0.36`), **TODOS os 5 arquivos** abaixo devem ser atualizados juntos antes de compilar:

1. `agent/InfraWatch.Agent/appsettings.json` (`"AgentVersion"`)
2. `agent/InfraWatch.Agent.Core/Configuration/AgentOptions.cs` (`AgentVersion`)
3. `agent/InfraWatch.Agent.Installer/Package.wxs` (`Version="x.y.z.0"`)
4. `agent/InfraWatch.Agent/InfraWatch.Agent.csproj` (`<Version>`)
5. `agent/InfraWatch.Agent.Tray/InfraWatch.Agent.Tray.csproj` (`<Version>`)

**Regra crítica de publicação e build WiX:**
O `InfraWatch.Agent.Installer.wixproj` lê `$(AgentPublishDir)` = `agent\InfraWatch.Agent\bin\publish\win-x64` (e **NÃO** a pasta padrão `bin\Release\net8.0-windows\win-x64\publish\`). Portanto, sempre publique usando `-o "agent/InfraWatch.Agent/bin/publish/win-x64"` e force o rebuild limpo do MSI:

```powershell
dotnet publish "agent/InfraWatch.Agent/InfraWatch.Agent.csproj" -c Release -r win-x64 --no-restore -o "agent/InfraWatch.Agent/bin/publish/win-x64"
dotnet publish "agent/InfraWatch.Agent.Tray/InfraWatch.Agent.Tray.csproj" -c Release -r win-x64 --no-restore -o "agent/InfraWatch.Agent/bin/publish/win-x64"
Remove-Item "agent/InfraWatch.Agent.Installer/bin/Release/InfraWatchAgent.msi" -Force -ErrorAction SilentlyContinue
dotnet build "agent/InfraWatch.Agent.Installer/InfraWatch.Agent.Installer.wixproj" -c Release --no-restore --no-incremental
```

Sempre validar `LastWriteTime` e `Length` de `InfraWatchAgent.msi` e das DLLs em `bin/publish/win-x64` antes de entregar.
