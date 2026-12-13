# AI SOFTWARE FACTORY

Infraestrutura multiagentes configurada nativamente para o **Google Antigravity**, projetada para planejar, desenvolver, revisar, testar, depurar, auditar e documentar projetos com subagentes reais e independentes.

## Estrutura da Infraestrutura

- `AGENTS.md` — Regra persistente (carregada automaticamente pelo Antigravity) que define o agente principal como `ORCHESTRATOR`, o fluxo de 12 fases, autocorreção (máx. 5 ciclos), paralelismo e limites de autonomia.
- `.agents/agents/` — Perfis e prompts dos 11 agentes especializados (`ORCHESTRATOR`, `ARCHITECT`, `DESIGNER`, `FRONTEND`, `BACKEND`, `REVIEWER`, `DEBUGGER`, `QA`, `SECURITY`, `DEVOPS`, `DOCS`).
- `.agents/skills/software-factory/SKILL.md` — Skill nativa de orquestração e instanciação de subagentes reais (`define_subagent`, `invoke_subagent`, `send_message`).
- `.agents/skills/factory-modes/SKILL.md` — Skill nativa com os 6 modos de operação (`RÁPIDO`, `COMPLETO`, `AUDITORIA`, `DEBUG`, `AUTÔNOMO`, `ETAPAS`).
- `docs/factory/` — Memória persistente do projeto (`PROJECT.md`, `ARCHITECTURE.md`, `TASKS.md`, `PROGRESS.md`, `DECISIONS.md`, `BUGS.md`, `TEST_REPORT.md`, `SECURITY_REPORT.md`, `CHANGELOG.md`).

## Como Utilizar em Projetos Futuros

1. **Neste workspace:** basta descrever o projeto ou funcionalidade e, opcionalmente, indicar o modo de operação:
   - *"Crie uma API de inventário em Node.js em MODO COMPLETO."*
   - *"Analise o projeto atual em MODO AUDITORIA."*
   - *"Corrija o erro de autenticação em MODO DEBUG."*
   - *"Desenvolva o painel de monitoramento em MODO ETAPAS."*
2. **Em outros repositórios:** copie `AGENTS.md`, `.agents/` e `docs/factory/` para a raiz do novo projeto (ou inicialize um repositório Git com `git init` neste workspace para habilitar isolamento paralelo via `workspace: "share"` / `"branch"`).
