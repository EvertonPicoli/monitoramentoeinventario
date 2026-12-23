# =============================================================================
# InfraWatch Enterprise — Web Frontend Dockerfile (Multi-Stage Node 22 + Nginx)
# =============================================================================
FROM node:22-alpine AS build
WORKDIR /app

ARG VITE_APP_TITLE="InfraWatch Enterprise"
ARG VITE_API_BASE_URL="/api/v1"
ARG VITE_SIGNALR_HUB_URL="/hubs/telemetry"

ENV VITE_APP_TITLE=${VITE_APP_TITLE} \
    VITE_API_BASE_URL=${VITE_API_BASE_URL} \
    VITE_SIGNALR_HUB_URL=${VITE_SIGNALR_HUB_URL}

COPY apps/web/package*.json ./
RUN npm ci --no-audit --no-fund

COPY apps/web/ ./
RUN npm run build

# --- Estágio Runtime (Nginx não-root na porta 8080) ---
FROM nginx:1.27-alpine AS runtime

# Configuração SPA com fallback para /index.html e cache imutável para assets com hash
RUN cat <<'EOF' > /etc/nginx/conf.d/default.conf
server {
    listen 8080;
    server_name _;
    root /usr/share/nginx/html;
    index index.html;
    server_tokens off;

    location = /healthz {
        access_log off;
        default_type text/plain;
        return 200 "ok\n";
    }

    location /assets/ {
        expires 1y;
        add_header Cache-Control "public, immutable";
        try_files $uri =404;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
EOF

# Ajusta permissões para rodar como usuário não-root `nginx`
RUN sed -i 's|/var/run/nginx.pid|/tmp/nginx.pid|g; s|/run/nginx.pid|/tmp/nginx.pid|g' /etc/nginx/nginx.conf \
    && sed -i '/^user /d' /etc/nginx/nginx.conf \
    && chown -R nginx:nginx /usr/share/nginx/html /var/cache/nginx /var/log/nginx /etc/nginx/conf.d

COPY --from=build --chown=nginx:nginx /app/dist /usr/share/nginx/html

USER nginx

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
    CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
