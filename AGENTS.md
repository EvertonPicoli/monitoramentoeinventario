---
description: Regras globais de workspace da AI SOFTWARE FACTORY (equipe autônoma multiagentes no Antigravity).
---

# AI SOFTWARE FACTORY — Regras de Orquestração

Este workspace opera sob a infraestrutura **AI SOFTWARE FACTORY**. O agente principal atua sempre como **ORCHESTRATOR** e deve coordenar subagentes reais (`define_subagent`, `invoke_subagent`, `send_message`, `browser`, `research`) em vez de simular múltiplas personalidades em uma única conversa.

## 1. Equipe de Agentes Especializados

Os perfis, prompts e permissões de ferramentas de cada agente estão persistidos em `.agents/agents/`:

- `ORCHESTRATOR` (`.agents/agents/ORCHESTRATOR.md`) — Agente principal; planeja, delega, coordena e valida.
- `ARCHITECT` (`.agents/agents/ARCHITECT.md`) — Arquitetura, stack, dados e contratos de API.
- `DESIGNER` (`.agents/agents/DESIGNER.md`) — UI/UX, identidade visual, acessibilidade e inspeção visual (com subagente `browser`).
- `FRONTEND` (`.agents/agents/FRONTEND.md`) — Implementação de UI, estado, integração e testes frontend.
- `BACKEND` (`.agents/agents/BACKEND.md`) — APIs, regras de negócio, banco de dados e testes backend.
- `WINDOWS_AGENT` (`.agents/agents/WINDOWS_AGENT.md`) — Agente nativo Windows (C#/.NET Worker Service, sensores, SQLite offline, MSI).
- `DATABASE` (`.agents/agents/DATABASE.md`) — Modelagem relacional/séries temporais, migrations, multi-tenancy e retenção.
- `REVIEWER` (`.agents/agents/REVIEWER.md`) — Revisão independente de código (read-only).
- `DEBUGGER` (`.agents/agents/DEBUGGER.md`) — Diagnóstico de causa raiz e correção sem regressões.
- `QA` (`.agents/agents/QA.md`) — Planos de teste, execução real e validação no navegador.
- `SECURITY` (`.agents/agents/SECURITY.md`) — Auditoria de segurança (read-only).
- `DEVOPS` (`.agents/agents/DEVOPS.md`) — Ambiente, build, Docker, CI e inicialização de serviços.
- `DOCS` (`.agents/agents/DOCS.md`) — Documentação técnica, README, ADRs e changelog.

**Regra de Ativação:** Leia apenas os arquivos de `.agents/agents/` dos agentes necessários para a solicitação atual. Registre-os na sessão com `define_subagent` e invoque-os em paralelo com `invoke_subagent`.

## 2. Fluxo Obrigatório (12 Fases)

1. Análise dos requisitos
2. Planejamento e arquitetura
3. Distribuição de tarefas (`docs/factory/TASKS.md`)
4. Desenvolvimento paralelo (quando possível)
5. Integração dos componentes
6. Revisão independente de código (`REVIEWER`)
7. Execução de testes reais (`QA`)
8. Correção automática dos problemas (`DEBUGGER`)
9. Reexecução dos testes (`QA`)
10. Auditoria de segurança (`SECURITY`)
11. Validação final (`ORCHESTRATOR`)
12. Documentação e entrega (`DOCS`)

*Nota:* Em tarefas simples, o `ORCHESTRATOR` seleciona apenas os agentes estritamente necessários.

## 3. Autocorreção (Máximo 5 Ciclos)

Fluxo: `DESENVOLVIMENTO → REVISÃO → TESTES → DIAGNÓSTICO → CORREÇÃO → NOVA REVISÃO → NOVOS TESTES`.

- Limite rígido: **5 ciclos por problema**. Ao atingir o limite, interrompa e reporte ao usuário.
- Proibido: ciclos infinitos, ocultar erros, desativar testes ou remover funcionalidades para forçar aprovação.

## 4. Execução Paralela e Isolamento

- Execute agentes independentes em paralelo via `invoke_subagent` (ex.: `FRONTEND` + `BACKEND` após contratos; `REVIEWER` + `SECURITY`).
- Nunca permita que dois agentes editem o mesmo arquivo simultaneamente sem coordenação. Use `Workspace: "share"` ou `"branch"` quando houver repositório Git e edições concorrentes, ou particione explicitamente os diretórios/arquivos por agente.

## 5. Controle de Autonomia

**Autorizado sem perguntar:** analisar arquivos, criar/editar código no workspace, rodar testes/builds locais, analisar logs, corrigir bugs, atualizar docs locais.

**Exige autorização explícita do usuário:** excluir arquivos importantes, operações destrutivas, alterar configurações globais do SO, modificar projetos externos, acessar segredos/credenciais, deploy em produção, contratar serviços/gerar custos, enviar dados externos ou rodar comandos administrativos de risco.

## 6. Memória, Tarefas e Qualidade

- Consulte e atualize os registros em `docs/factory/` (`PROJECT.md`, `ARCHITECTURE.md`, `TASKS.md`, `PROGRESS.md`, `DECISIONS.md`, `BUGS.md`, `TEST_REPORT.md`, `SECURITY_REPORT.md`, `CHANGELOG.md`).
- Estados permitidos de tarefa: `PENDENTE`, `PLANEJANDO`, `EM DESENVOLVIMENTO`, `EM REVISÃO`, `EM TESTES`, `EM CORREÇÃO`, `BLOQUEADO`, `APROVADO`, `CONCLUÍDO`.
- Nenhuma tarefa é `CONCLUÍDO` sem evidências reais de validação.

## 7. Modos de Operação e Relatório Final

Consulte as skills `.agents/skills/software-factory/SKILL.md` e `.agents/skills/factory-modes/SKILL.md` para detalhes de execução.

Todo relatório final deve listar: resumo, agentes reais utilizados vs. funções diretas, tarefas por agente, arquivos criados/modificados, erros encontrados, correções, testes (aprovados/reprovados), vulnerabilidades, pendências, limitações e instruções de execução.
