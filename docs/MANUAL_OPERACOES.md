# Manual de Operações — InfraWatch Enterprise

Este manual cobre a instalação em produção (Docker Compose) e local, distribuição do agente Windows (MSI/CLI), atualização controlada, backup, restauração e solução de problemas.

---

## 1. Implantação via Docker Compose (PostgreSQL 16 + TimescaleDB)

### 1.1. Pré-requisitos
- Docker Engine / Docker Desktop com Docker Compose v2.
- Mínimo recomendado: 4 vCPUs, 8 GB RAM e armazenamento SSD para o volume `infrawatch-pgdata`.

### 1.2. Configuração de Variáveis de Ambiente
1. Copie `.env.example` para `.env`:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Substitua **todos** os valores `CHANGE_ME_*` no arquivo `.env`:
   - `POSTGRES_PASSWORD` (mínimo 24 caracteres fortes) e atualize a mesma senha em `ConnectionStrings__DefaultConnection`.
   - `JWT_SECRET` (mínimo 64 caracteres aleatórios — ex.: `openssl rand -base64 64`).
   - `ENCRYPTION_MASTER_KEY` (32 bytes em Base64).
   - `AGENT_ENROLLMENT_SECRET` (segredo forte aleatório).
   - `CORS_ALLOWED_ORIGINS` e `PROXY_BIND_ADDRESS` (por padrão `127.0.0.1` por segurança; ajuste para o IP da interface LAN quando necessário).
3. **Nunca** versione o arquivo `.env` no Git.

### 1.3. Inicialização e Parada
- **Windows (PowerShell):**
  ```powershell
  .\scripts\start.ps1
  .\scripts\stop.ps1
  ```
- **Linux/macOS (Bash):**
  ```bash
  ./scripts/start.sh
  ```
- **Verificação de saúde:**
  - Portal Web: `http://127.0.0.1:8080`
  - Health API: `http://127.0.0.1:8080/health/ready`
  - Proxy Nginx: `http://127.0.0.1:8080/nginx-health`

### 1.4. Habilitando HTTPS (TLS) no Reverse Proxy
1. Coloque `fullchain.pem` e `privkey.pem` válidos em `infrastructure/reverse-proxy/certs/`.
2. Descomente o mapeamento da porta `443` e o volume `./infrastructure/reverse-proxy/certs` em `docker-compose.yml`.
3. Descomente o bloco `server` da porta 443 em `infrastructure/reverse-proxy/nginx.conf`.
4. Note que `/hubs/` já está configurado com `access_log off` no Nginx para evitar gravação de tokens de query string do SignalR nos logs de acesso.

---

## 2. Execução Local sem Docker (SQLite)

Ideal para demonstrações, homologação rápida ou máquinas sem Docker ativo:

```powershell
# Terminal 1 — API
dotnet run --project services/api/InfraWatch.Api/InfraWatch.Api.csproj --urls http://127.0.0.1:5050

# Terminal 2 — Worker (opcional)
dotnet run --project services/worker/InfraWatch.Worker/InfraWatch.Worker.csproj

# Terminal 3 — Frontend
cd apps/web
npm run dev
```

Portal disponível em **`http://127.0.0.1:5173`**.

---

## 3. Instalação e Operação do Agente Windows

### 3.1. Instalação Silenciosa via MSI (GPO / Intune / SCCM)
O instalador compilado encontra-se em `agent/InfraWatch.Agent.Installer/bin/Release/InfraWatchAgent.msi` (x64, requer privilégio administrativo):

```powershell
msiexec /i "InfraWatchAgent.msi" /qn SERVER_URL="https://infrawatch.empresa.local:8443" ENROLLMENT_TOKEN="SEU_TOKEN"
```

- **Serviço instalado:** `InfraWatch Agent` (`InfraWatch Enterprise Agent`), conta `LocalSystem`, inicialização automática e recovery configurado para reiniciar automaticamente após 30 segundos em caso de falha.
- **Diretórios:**
  - Binários: `C:\Program Files\InfraWatch\Agent`
  - Dados e fila offline: `C:\ProgramData\InfraWatch\Agent` (ACL restrita a `LocalSystem` e `Administrators`).
- **Nota de produção:** o MSI atual não possui assinatura Authenticode comercial; antes de distribuir via GPO/Intune, assine o `.msi` com o certificado Code Signing da organização (`signtool.exe`).

### 3.2. Diagnóstico Local e Teste CLI
```powershell
# Verificar sensores e hardware localmente
InfraWatch.Agent.exe --diagnose

# Enrollment e ciclo único manual
InfraWatch.Agent.exe --enroll --server http://127.0.0.1:5050 --token SEU_TOKEN
InfraWatch.Agent.exe --run-once
```

---

## 4. Backup e Restauração (PostgreSQL / TimescaleDB)

### 4.1. Backup Consistente
- **Windows:**
  ```powershell
  .\scripts\backup.ps1
  ```
- **Linux/macOS:**
  ```bash
  ./scripts/backup.sh
  ```
- **O que o script executa:**
  1. Roda `pg_dump -Fc -Z 6` dentro do container `infrawatch-db`.
  2. Copia o arquivo `.dump` para `BACKUP_DIR` (padrão `./backups`).
  3. Gera o checksum `.sha256` correspondente.
  4. Remove backups mais antigos que `BACKUP_RETENTION_DAYS` (padrão 14 dias).

### 4.2. Restauração de Backup
```powershell
.\scripts\restore.ps1 -BackupFile ".\backups\infrawatch_infrawatch_YYYYMMDD_HHMMSS.dump"
```
- Valida automaticamente o arquivo `.sha256` (quando presente).
- Solicita confirmação explícita (`RESTAURAR`, salvo quando `-Force` é passado).
- Pausa os containers `api` e `worker`, executa `timescaledb_pre_restore()`, `pg_restore --clean --if-exists`, `timescaledb_post_restore()` e reinicia `api` e `worker`.

---

## 5. Atualização da Plataforma

```powershell
.\scripts\update.ps1
```
O script executa automaticamente:
1. Backup preventivo do banco (se o container `db` estiver em execução; pode ser pulado com `-SkipBackup`).
2. `git pull --ff-only` (se houver repositório Git; pode ser pulado com `-SkipGitPull`).
3. `docker compose build --pull` e `docker compose up -d --remove-orphans`.

---

## 6. Troubleshooting Rápido

| Sintoma | Causa Comum / Ação |
|---|---|
| `docker compose` falha ao iniciar | Verifique se o Docker Desktop / Engine está rodando e se `.env` existe sem variáveis obrigatórias vazias (`POSTGRES_PASSWORD`, `JWT_SECRET`). |
| Sensores aparecem como `Unavailable` / `SemPermissão` | Comportamento esperado quando o agente roda sem privilégio administrativo (ex.: CLI como usuário padrão). Execute como Windows Service (`LocalSystem`) para liberar sensores de kernel/MSR. |
| Agente recebe `401 Unauthorized` no enrollment | Token expirado, já atingiu `MaxUses` ou URL/servidor incorreto. Gere um novo token em **Agentes**. |
| Agente recebe `401 Unauthorized` na telemetria | Credencial do dispositivo foi revogada no painel. Re-enrole o equipamento com um novo token. |
| `409 Conflict` ao aprovar alteração de hardware | Outro operador aprovou uma nova versão antes. Recarregue a página para obter a versão atual e confirme novamente. |
