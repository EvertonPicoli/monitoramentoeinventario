# Deploy do InfraWatch Enterprise no Coolify

## 1. Subir o repositório no Git
Certifique-se de enviar as últimas alterações para o GitHub/GitLab conectado ao Coolify (incluindo `docker-compose.coolify.yml`).

## 2. Criar o projeto no Coolify
1. **New Resource → Git Repository** (escolha o repositório `monitoramentoeinventario`).
2. **Build Pack:** selecione **Docker Compose**.
3. **Docker Compose Location:** `/docker-compose.coolify.yml`.

## 3. Configurar as variáveis de ambiente
Na aba **Environment Variables** do Coolify, cadastre as variáveis de `.env.coolify.example`:
- `POSTGRES_PASSWORD` (senha forte)
- `JWT_SECRET` (mínimo 32 caracteres aleatórios)
- `ENCRYPTION_MASTER_KEY`
- `AGENT_ENROLLMENT_SECRET`
- `CORS_ALLOWED_ORIGINS` (ex.: `https://infrawatch.seudominio.com.br`)

## 4. Configurar o domínio e HTTPS
1. No serviço **`proxy`**, adicione o seu domínio com HTTPS (ex.: `https://infrawatch.seudominio.com.br:80`).
   - O Coolify (Traefik) gera o certificado SSL Let's Encrypt automaticamente e redireciona `HTTP → HTTPS`.
   - Não exponha `db`, `victoriametrics`, `worker`, `api` ou `web` diretamente na internet.

## 5. Deploy
Clique em **Deploy**. O Coolify vai:
1. Subir o TimescaleDB (`db`) e aguardar `healthy`.
2. Subir `victoriametrics`, `api` (com volume persistente `api-appdata` para os `.msi` OTA), `worker`, `web` e `proxy`.
3. Validar todos os healthchecks e liberar o painel em `https://infrawatch.seudominio.com.br`.

## 6. Agente Windows em produção
Após o painel estar no ar:
1. Acesse **Empresas → Token de Agente**.
2. A **URL do Servidor** exibida já será automaticamente `https://infrawatch.seudominio.com.br`.
3. Use o novo token + `InfraWatchAgent.msi` (`1.0.38`) nos computadores clientes.
