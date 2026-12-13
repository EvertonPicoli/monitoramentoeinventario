# TASKS.md — Gerenciamento de Tarefas (30 Etapas — InfraWatch Enterprise)

Estados permitidos: `PENDENTE` | `PLANEJANDO` | `EM DESENVOLVIMENTO` | `EM REVISÃO` | `EM TESTES` | `EM CORREÇÃO` | `BLOQUEADO` | `APROVADO` | `CONCLUÍDO`

| ID | Descrição | Agente | Prioridade | Dependências | Status | Critérios de Aceitação | Resultado / Evidências |
|---|---|---|---|---|---|---|---|
| E-01 | Levantamento de requisitos e validação do ambiente (.NET 8, Node, Docker) | ORCHESTRATOR | Crítica | - | CONCLUÍDO | Stack e SDK validados (`net8.0` 8.0.421) | Validado pelo Orquestrador |
| E-02 | Documentação base da fábrica (`PROJECT.md`, `ARCHITECTURE.md`, `DECISIONS.md`, `TASKS.md`, `PROGRESS.md`) | ARCHITECT | Crítica | E-01 | CONCLUÍDO | Documentos completos e ADRs 001–005 registrados | `docs/factory/*` atualizados |
| E-03 | Criação da solução `InfraWatch.sln` e projeto `InfraWatch.Contracts` | ARCHITECT | Crítica | E-02 | CONCLUÍDO | `InfraWatch.sln` e `.csproj` `net8.0` criados | `InfraWatch.sln` e `InfraWatch.Contracts.csproj` criados e vinculados |
| E-04 | Implementação dos Enums compartilhados (`InfraWatchEnums.cs`) | ARCHITECT | Crítica | E-03 | CONCLUÍDO | Todos os enums de sensores, hardware, alertas, perfis e dispositivos definidos | `shared/contracts/InfraWatch.Contracts/Enums/InfraWatchEnums.cs` |
| E-05 | Implementação dos DTOs do Agente e API (`AgentContracts.cs`, `ApiContracts.cs`) | ARCHITECT | Crítica | E-04 | CONCLUÍDO | Contratos completos e `dotnet build InfraWatch.sln` com 0 erros | `dotnet build InfraWatch.sln`: 0 erros, 0 avisos |
| E-06 | Modelagem do domínio multi-tenant (`InfraWatch.Domain`) | DATABASE / BACKEND | Crítica | E-05 | PENDENTE | Entidades com `ITenantEntity` e relacionamentos válidos | - |
| E-07 | Camada de persistência EF Core (`InfraWatch.Infrastructure`) com suporte PostgreSQL/TimescaleDB e SQLite | DATABASE / BACKEND | Crítica | E-06 | PENDENTE | Global Query Filters por `TenantId`, índices compostos e seed dev | - |
| E-08 | Scripts TimescaleDB (hypertables, compressão e retenção) | DATABASE | Alta | E-07 | PENDENTE | SQL idempotente para `SensorReadings` e `DeviceEvents` | - |
| E-09 | Autenticação JWT, RBAC e resolução segura de `TenantContext` | BACKEND | Crítica | E-07 | PENDENTE | Login, refresh/claims `tenant_id` e isolamento validado | - |
| E-10 | Endpoints de Enrollment, Heartbeat e Credenciais de Agente | BACKEND | Crítica | E-09 | PENDENTE | Fluxo `enroll` -> credencial com hash -> `heartbeat` funcional | - |
| E-11 | Endpoints de Ingestão de Telemetria, Eventos, Diagnósticos e Update Status | BACKEND | Crítica | E-10 | PENDENTE | Lotes persistidos com validação de tenant e limites | - |
| E-12 | Endpoints de Ingestão de Inventário, Postura de Segurança, Servidores e Backup | BACKEND | Crítica | E-10 | PENDENTE | Snapshots de hardware/software e módulos enterprise persistidos | - |
| E-13 | Motor de Detecção Inteligente de Alterações de Hardware (normalização + confirmação em 2 coletas) | BACKEND | Crítica | E-12 | PENDENTE | Falsos positivos filtrados e ciclo de aprovação/auditoria funcional | - |
| E-14 | Motor de Alertas e Perfis de Monitoramento (`Eco`, `Standard`, `Intensive`, `Server`, `Custom`) | BACKEND | Alta | E-11 | PENDENTE | Regras avaliadas, abertura/reconhecimento/resolução/silenciamento | - |
| E-15 | Endpoints de Gestão Web (Dashboard, Dispositivos, Sensores, Inventário, Alterações, Alertas, Tenants, Usuários) | BACKEND | Crítica | E-13, E-14 | PENDENTE | API paginada (`PagedResult<T>`) e documentada em OpenAPI | - |
| E-16 | Worker de Background (`InfraWatch.Worker`: detecção offline, consolidação, retenção) | BACKEND | Alta | E-07, E-14 | PENDENTE | Jobs executando em ciclos configuráveis sem vazamento entre tenants | - |
| E-17 | Design System e Arquitetura Visual do Frontend (identidade corporativa NOC/Enterprise) | DESIGNER | Alta | E-02 | PENDENTE | Paleta, tipografia, componentes base e responsividade definidos | - |
| E-18 | Estrutura Frontend (React + TS + Vite + Tailwind + Router + Auth/Tenant Context) | FRONTEND | Crítica | E-15, E-17 | PENDENTE | Login, proteção de rotas, cliente HTTP tipado e seletor de tenant | - |
| E-19 | Dashboard Executivo e Visão Geral do Parque (KPIs + gráficos Apache ECharts) | FRONTEND | Crítica | E-18 | PENDENTE | Gráficos reais conectados à API e estados vazios/erro tratados | - |
| E-20 | Telas de Dispositivos, Detalhe de Sensores em Tempo Real e Eventos | FRONTEND | Crítica | E-18 | PENDENTE | Séries temporais ECharts por sensor e tabela de eventos filtrável | - |
| E-21 | Telas de Inventário (Hardware/Software) e Auditoria de Alterações de Hardware | FRONTEND | Crítica | E-18 | PENDENTE | Aprovação/contestação com motivo e linha do tempo por dispositivo | - |
| E-22 | Telas de Alertas, Postura de Segurança, Servidores/Backups e Administração Multi-Tenant | FRONTEND | Alta | E-18 | PENDENTE | Gestão de alertas, visualização de segurança e administração de tenants/tokens | - |
| E-23 | Estrutura do Agente Windows (`InfraWatch.Agent` Worker Service + configuração + enrollment) | WINDOWS_AGENT | Crítica | E-05 | PENDENTE | Serviço executável como console e Windows Service com enrollment automático | - |
| E-24 | Buffer Offline em SQLite e Sincronização Resiliente em Lotes no Agente Windows | WINDOWS_AGENT | Crítica | E-23 | PENDENTE | Fila persistente local com retry exponencial e limpeza após ACK | - |
| E-25 | Coletores Windows (Sensores CPU/RAM/Disco/Rede/Temp, Inventário HW/SW, Event Log, Segurança/Servidores/Backup) | WINDOWS_AGENT | Crítica | E-23 | PENDENTE | Coleta real com tratamento gracioso de permissão/indisponibilidade | - |
| E-26 | Empacotamento MSI do Agente Windows com WiX v4/v5 SDK | WINDOWS_AGENT / DEVOPS | Alta | E-25 | PENDENTE | Projeto `.wixproj` configurado para instalação silenciosa de serviço | - |
| E-27 | Infraestrutura Docker Compose (PostgreSQL/TimescaleDB + API + Worker + Frontend) e scripts de execução | DEVOPS | Alta | E-16, E-22 | PENDENTE | `docker-compose.yml` válido e scripts de start local/Docker | - |
| E-28 | Testes Automatizados (Backend, Agente e Frontend) + Validação Real no Navegador | QA | Crítica | E-22, E-25 | PENDENTE | Suítes passando com evidências em `TEST_REPORT.md` | - |
| E-29 | Revisão Independente de Código e Auditoria de Segurança | REVIEWER / SECURITY | Crítica | E-28 | PENDENTE | Revisão concluída e `SECURITY_REPORT.md` sem achados críticos abertos | - |
| E-30 | Documentação Final (README, Guia de Implantação, CHANGELOG) e Entrega | DOCS / ORCHESTRATOR | Alta | E-29 | PENDENTE | Documentação completa, validada e pronta para entrega | - |
