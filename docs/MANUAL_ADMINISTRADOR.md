# Manual do Administrador — InfraWatch Enterprise

Este manual orienta administradores e operadores na configuração inicial, gestão multi-empresa, cadastro de agentes, governança de inventário, monitoramento de alertas e emissão de relatórios no **InfraWatch Enterprise**.

---

## 1. Primeiro Acesso e Bootstrap do Administrador

1. Acesse o portal web:
   - **Ambiente Docker Compose:** `http://127.0.0.1:8080` (ou endereço configurado no proxy reverso).
   - **Ambiente Local (Vite):** `http://127.0.0.1:5173`.
2. Quando o sistema é iniciado pela primeira vez sem usuários cadastrados, a tela de login detecta automaticamente o estado via `GET /api/v1/auth/status` (`hasAdminUser: false`) e apresenta o formulário de **Criação do Administrador Inicial (Bootstrap)**.
3. Informe nome completo, e-mail corporativo e uma senha forte.
4. Após a criação do primeiro `SuperAdmin`, o endpoint de bootstrap é bloqueado permanentemente (`409 Conflict` em tentativas futuras).

> **Recomendação de Segurança:** ative a autenticação em dois fatores (**MFA / TOTP**) na área de perfil/configurações logo após o primeiro login. O sistema aplica lockout contra tentativas inválidas de código MFA e bloqueia sobrescrita não autorizada de MFA já ativo.

---

## 2. Gestão Multi-Empresa, Unidades e Usuários (RBAC)

### 2.1. Empresas e Unidades (Sites)
- Acesse **Empresas** (`/companies`) para cadastrar cada cliente ou unidade de negócio.
- Acesse **Unidades / Sites** (`/sites`) para organizar fisicamente os ativos (ex.: Matriz, Filial SP, Datacenter).

### 2.2. Usuários e Perfis de Acesso
Em **Usuários** (`/users`), crie contas atribuindo o escopo de empresa (`CompanyId`) e o perfil adequado:

| Perfil | Escopo e Capacidades Principais |
|---|---|
| `SuperAdmin` | Acesso global multi-empresa, gestão de versões de agente (`AgentVersion`), configurações globais e auditoria completa |
| `CompanyAdmin` | Administração completa restrita exclusivamente à própria empresa (`CompanyId`), incluindo usuários, tokens de enrollment e aprovações |
| `Operator` | Operação diária da empresa: monitoramento, reconhecimento de alertas, investigação e manutenção |
| `Viewer` | Acesso somente leitura a dashboards, dispositivos, sensores e relatórios da própria empresa |

> **Isolamento Garantido:** usuários vinculados a uma empresa específica (`CompanyId != null` e `IsSuperAdmin == false`) não podem listar, visualizar ou alterar dispositivos, sensores, inventários, alterações ou relatórios de outras empresas.

---

## 3. Cadastro de Computadores e Gestão de Agentes

1. Acesse **Agentes** (`/agents`).
2. Clique em **Gerar Token de Enrollment**, selecione a **Empresa** (e unidade opcional), defina o limite de usos (`MaxUses`) e o prazo de expiração.
3. Copie o token gerado (exibido apenas no momento da criação).
4. Instale o agente nas estações/servidores Windows via **MSI** (GPO/Intune/linha de comando) ou execute via **CLI** (consulte o [Manual de Operações](MANUAL_OPERACOES.md)).
5. Em caso de comprometimento ou descomissionamento de uma máquina, utilize a ação **Revogar Agente** (`POST /api/v1/devices/{id}/revoke-agent`) — credenciais revogadas passam a ser rejeitadas imediatamente com `401 Unauthorized`.

---

## 4. Monitoramento em Tempo Real e Sensores

- **Dashboard Executivo** (`/dashboard`): exibe visão consolidada da frota (online/offline, servidores, reinicialização pendente, alertas abertos e saúde geral).
- **Dispositivos** (`/devices`) e **Detalhe do Dispositivo** (`/devices/:id`): exibe resumo de hardware, sistema operacional, status do agente, sensores em árvore por categoria, serviços Windows, eventos e histórico.
- **Sensores** (`/sensors`) e **Monitoramento** (`/monitoring`): séries temporais em Apache ECharts com atualização via SignalR (`/hubs/telemetry`).
  - **Transparência de leitura:** sensores bloqueados por permissão ou indisponíveis no hardware são exibidos explicitamente como `Unavailable` / `SemPermissão` com valor nulo (`null`), **nunca** convertidos para `0`.

---

## 5. Governança de Inventário e Alterações de Hardware

O InfraWatch Enterprise separa o **inventário coletado automaticamente** do **inventário oficial aprovado**:

1. **Aprovação Inicial:** após a primeira coleta de um dispositivo, acesse **Inventário** (`/inventory`) ou a aba de inventário do dispositivo e clique em **Aprovar Inventário Inicial**. Isso gera a **Versão 1** do inventário oficial.
2. **Proteção contra Falsos Positivos:** coletas parciais (`IsPartial = true`) não geram remoções falsas de componentes.
3. **Detecção de Alterações** (`/changes`): substituições de peças (inclusive troca por módulo idêntico com número de série diferente), adições ou remoções são registradas com status de análise.
4. **Fluxo de Decisão:**
   - **Investigar:** exige permissão `ChangesApprove` para registrar análise técnica.
   - **Aprovar:** exige justificativa, motivo e responsável; incrementa a versão oficial (`v1` → `v2`) com controle de concorrência otimista (`ExpectedVersion`, retornando `409 Conflict` em conflito simultâneo) e preserva todo o histórico de versões.
   - **Contestar:** marca a alteração como `Contested`, mantendo a divergência visível para auditoria sem sobrescrever o inventário oficial vigente.

---

## 6. Alertas, Eventos, Manutenções e Operações

- **Regras de Alerta** (`/alerts`): configure limites superiores/inferiores (`ThresholdUpper`, `ThresholdLower`) e condições por sensor/perfil. Alertas disparados podem ser reconhecidos (`Acknowledge`) e resolvidos.
- **Eventos** (`/events`): consolida eventos críticos/erro do Windows Event Log coletados pelos agentes.
- **Serviços** (`/services`), **Backups** (`/backups`), **Manutenções** (`/maintenances`), **Garantias** (`/warranties`) e **Software** (`/software`): módulos operacionais para acompanhamento do ciclo de vida do parque.
- **Diagnósticos** (`/diagnostics`): diagnóstico técnico e suporte opcional a diagnóstico assistido por IA (quando habilitado pelo administrador nas variáveis de ambiente).
- **Auditoria** (`/audit`): trilha de ações administrativas e governança.

---

## 7. Relatórios e Exportação CSV

- Acesse **Relatórios** (`/reports`) para gerar exportações de inventário e conformidade (`GET /api/v1/reports/inventory?format=csv`).
- Todos os arquivos CSV exportados aplicam **neutralização contra CSV Injection** (escapando fórmulas iniciadas por `=`, `+`, `-`, `@`, tab ou CR) e cabeçalho `Cache-Control: no-store`.
