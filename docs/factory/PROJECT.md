# PROJECT.md — Visão Geral do Projeto

- **Nome do Projeto:** InfraWatch Enterprise
- **Objetivo:** Plataforma corporativa multi-tenant de monitoramento de infraestrutura (RMM), telemetria de sensores em tempo real, inventário detalhado de hardware e software, detecção inteligente de alterações físicas de hardware, postura de segurança e auditoria para parques Windows (estações de trabalho e servidores).
- **Modo de Operação Atual:** COMPLETO (Fábrica de Software Multiagentes)

## Escopo & Requisitos

- [x] Arquitetura modular multi-tenant em .NET 8 LTS + React/TypeScript/Vite/Tailwind/ECharts + PostgreSQL/TimescaleDB (com suporte a SQLite em dev local)
- [x] Contratos compartilhados (`InfraWatch.Contracts`) para comunicação tipada entre Backend, Worker e Agente Windows
- [ ] Backend API REST (.NET 8 + EF Core + JWT + RBAC + Global Query Filters por `TenantId`)
- [ ] Ingestão de telemetria de sensores, inventário completo, eventos do Windows, postura de segurança, papéis de servidor e status de backup
- [ ] Motor de Detecção Inteligente de Alterações de Hardware (normalização, fingerprint, confirmação por múltiplas coletas independentes e fluxo de auditoria/aprovação)
- [ ] Motor de Alertas configurável por perfil de monitoramento (`Eco`, `Standard`, `Intensive`, `Server`, `Custom`)
- [ ] Worker de processamento assíncrono, retenção de séries temporais, detecção de dispositivos offline e consolidação de métricas
- [ ] Frontend Web corporativo (Dashboard executivo, parque de dispositivos, sensores e gráficos ECharts, inventário, linha do tempo de alterações de hardware, alertas, segurança/servidores, gestão multi-tenant e administração)
- [ ] Agente nativo Windows (`Windows Service` / Worker Service em .NET 8) com coleta de sensores, WMI/CIM, registro, Event Log, cache/fila offline em SQLite e atualização remota segura
- [ ] Empacotamento corporativo do Agente Windows em instalador MSI via WiX v4/v5 SDK
- [ ] Infraestrutura reproduzível via Docker Compose (PostgreSQL + TimescaleDB + Backend + Worker + Frontend) e modo dev local sem Docker (SQLite)
- [ ] Testes automatizados (unitários, integração e E2E), revisão independente e auditoria de segurança

## Restrições e Premissas

- **SDK .NET:** `.NET 8.0.421 LTS` validado no ambiente (TargetFramework `net8.0`).
- **Isolamento Multi-Tenant:** Todo dado operacional pertence obrigatoriamente a um `TenantId`; consultas protegidas por EF Core Global Query Filters e validação estrita de claims JWT / credenciais do agente.
- **Resiliência Offline do Agente:** O agente Windows deve persistir telemetria, eventos e snapshots em SQLite local quando sem conectividade e sincronizar em lotes ordenados ao reconectar.
- **Execução Local Simplificada:** Deve ser possível executar e testar a plataforma localmente sem dependência obrigatória de Docker usando SQLite, mantendo paridade com PostgreSQL + TimescaleDB em produção/Docker.
- **Idioma:** Interface, documentação e contratos de erro voltados ao padrão corporativo em Português do Brasil (código e identificadores técnicos em inglês).
