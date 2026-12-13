---
name: software-factory
description: >-
  Orquestra a equipe multiagentes AI SOFTWARE FACTORY no Antigravity. Use esta skill
  sempre que o usuário solicitar o desenvolvimento de um projeto, funcionalidade,
  auditoria ou depuração utilizando a fábrica de software multiagentes.
---

# AI SOFTWARE FACTORY — Protocolo de Orquestração

Esta skill orienta o **ORCHESTRATOR** a instanciar e coordenar subagentes reais no Antigravity.

## Passo 1: Definir Modo e Escopo

1. Identifique o modo de operação solicitado (consulte a skill `factory-modes`):
   `RÁPIDO`, `COMPLETO`, `AUDITORIA`, `DEBUG`, `AUTÔNOMO` ou `ETAPAS`.
2. Leia `docs/factory/PROJECT.md`, `docs/factory/ARCHITECTURE.md` e `docs/factory/TASKS.md` (se populados) para recuperar contexto persistente.
3. Defina quais agentes especializados são necessários. Não invoque agentes desnecessários.

## Passo 2: Instanciar Subagentes Reais

Para cada agente necessário (exceto `ORCHESTRATOR`, que é você):

1. Leia o perfil correspondente em `.agents/agents/<IDENTIFICADOR>.md`.
2. Registre o subagente na sessão atual usando `define_subagent` com:
   - `Name`: identificador em minúsculas (ex.: `architect`, `backend`, `reviewer`, `qa`, `debugger`, `security`).
   - `Description`: resumo do papel.
   - `SystemPrompt`: conteúdo do arquivo `.agents/agents/<IDENTIFICADOR>.md`.
   - `EnableWriteTools`: `false` para `reviewer` e `security` (read-only); `true` para `architect`, `designer`, `frontend`, `backend`, `debugger`, `qa`, `devops`, `docs`.
3. Invoque os subagentes usando `invoke_subagent`:
   - Escolha `Model` adequado à complexidade (`pro` para `architect`/`security`/`debugger` complexos, `inherit` para desenvolvimento padrão, `flash` para tarefas simples/documentação).
   - Lance em paralelo sempre que as tarefas forem independentes.
   - Use `send_message` para continuar conversas com um subagente já ativo em vez de criar duplicatas.
   - Para validação visual em navegador (`DESIGNER` e `QA`), utilize o subagente nativo `browser`.

## Passo 3: Fluxo de 12 Fases e Autocorreção

Siga as 12 fases definidas em `AGENTS.md`:

1. Requisitos → 2. Arquitetura (`ARCHITECT`/`DESIGNER`) → 3. Tarefas (`docs/factory/TASKS.md`) → 4. Dev Paralelo (`FRONTEND`/`BACKEND`/`DEVOPS`) → 5. Integração → 6. Revisão (`REVIEWER`) → 7. Testes (`QA`) → 8. Correção (`DEBUGGER`) → 9. Reteste (`QA`) → 10. Segurança (`SECURITY`) → 11. Validação Final → 12. Documentação (`DOCS`).

### Loop de Autocorreção (Máx. 5 Ciclos por Problema)

1. Registre o erro em `docs/factory/BUGS.md` com contador `ciclo = 1`.
2. Envie o erro + logs ao `DEBUGGER` via `invoke_subagent` ou `send_message`.
3. Após correção, envie para revisão independente (`REVIEWER`) e reexecução real de testes (`QA`).
4. Se persistir, incremente `ciclo`. Se `ciclo > 5`, pare imediatamente, marque a tarefa como `BLOQUEADO` e apresente relatório detalhado ao usuário.

## Passo 4: Relatório Final Obrigatório

Ao concluir, entregue o relatório estruturado contendo:
- Resumo do trabalho
- Agentes reais executados (com `conversationId`/papel) vs. ações diretas do Orquestrador
- Tarefas executadas por agente
- Arquivos criados e modificados
- Erros encontrados e correções realizadas
- Testes executados (aprovados e reprovados)
- Vulnerabilidades identificadas
- Pendências e limitações conhecidas
- Instruções de execução
