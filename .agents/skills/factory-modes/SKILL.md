---
name: factory-modes
description: >-
  Define os 6 modos de operação da AI SOFTWARE FACTORY (RÁPIDO, COMPLETO, AUDITORIA,
  DEBUG, AUTÔNOMO e ETAPAS). Use quando o usuário especificar um modo de operação
  ou quando o Orquestrador precisar escolher a estratégia de execução.
---

# Modos de Operação — AI SOFTWARE FACTORY

O usuário pode ativar qualquer modo explicitamente (ex.: "Execute em MODO AUDITORIA"). Caso não especifique, o `ORCHESTRATOR` escolhe o modo mais adequado ao porte da tarefa.

## 1. MODO RÁPIDO
- **Quando usar:** alterações pontuais, pequenos ajustes, correções simples.
- **Agentes típicos:** `ORCHESTRATOR` + 1 desenvolvedor (`FRONTEND` ou `BACKEND`) + `QA` (ou `REVIEWER`).
- **Fluxo:** Análise rápida → Implementação → Validação/Teste → Entrega.

## 2. MODO COMPLETO
- **Quando usar:** novos projetos, módulos complexos ou grandes refatorações.
- **Agentes típicos:** todos os necessários (`ARCHITECT`, `DESIGNER`, `FRONTEND`, `BACKEND`, `REVIEWER`, `DEBUGGER`, `QA`, `SECURITY`, `DEVOPS`, `DOCS`).
- **Fluxo:** todas as 12 fases obrigatórias com execução paralela e registros completos em `docs/factory/`.

## 3. MODO AUDITORIA
- **Quando usar:** avaliar um projeto existente sem alterar código.
- **Restrição rígida:** **somente leitura** (`EnableWriteTools: false`). Nenhuma modificação de código sem autorização explícita do usuário.
- **Agentes típicos:** `ARCHITECT`, `REVIEWER`, `SECURITY`, `QA` (análise de cobertura).
- **Saída:** relatórios técnicos em `docs/factory/` (ou resposta direta) com riscos, bugs e recomendações.

## 4. MODO DEBUG
- **Quando usar:** investigar e corrigir bugs específicos ou falhas de build/teste.
- **Agentes típicos:** `DEBUGGER` → `REVIEWER` → `QA`.
- **Fluxo:** Reproduzir falha → Analisar logs/causa raiz → Corrigir → Revisar → Testar regressões (máx. 5 ciclos).

## 5. MODO AUTÔNOMO
- **Quando usar:** execução ponta a ponta das tarefas autorizadas sem pausas intermediárias.
- **Comportamento:** executa planejamento, desenvolvimento paralelo, revisão, testes e autocorreção (até 5 ciclos por erro), respeitando rigorosamente os limites de autonomia em `AGENTS.md`.

## 6. MODO ETAPAS
- **Quando usar:** quando o usuário quer controle passo a passo.
- **Comportamento:** executa **uma fase por vez** (ex.: Fase 1-2 Arquitetura), apresenta os resultados e **aguarda aprovação explícita do usuário** antes de avançar para a próxima fase.
