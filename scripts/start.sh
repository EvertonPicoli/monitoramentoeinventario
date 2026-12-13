#!/usr/bin/env bash
# =============================================================================
# InfraWatch Enterprise — Inicialização da Stack (Linux)
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}"

echo "[InfraWatch] Verificando Docker e Docker Compose..."
command -v docker >/dev/null 2>&1 || { echo "ERRO: docker não encontrado." >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "ERRO: docker compose v2 não encontrado." >&2; exit 1; }

if [[ ! -f ".env" ]]; then
    if [[ ! -f ".env.example" ]]; then
        echo "ERRO: .env e .env.example não encontrados." >&2
        exit 1
    fi
    cp .env.example .env
    echo "AVISO: Arquivo .env criado a partir de .env.example. Substitua todos os placeholders CHANGE_ME_*!"
fi

if grep -q "CHANGE_ME_" .env; then
    echo "AVISO: Existem placeholders CHANGE_ME_* no arquivo .env. Atualize antes de usar em produção."
fi

BUILD_FLAG="--build"
if [[ "${1:-}" == "--no-build" ]]; then
    BUILD_FLAG=""
fi

echo "[InfraWatch] Subindo stack Docker Compose..."
docker compose up -d ${BUILD_FLAG}

sleep 3
docker compose ps

PROXY_BIND_ADDRESS="$(grep -E '^PROXY_BIND_ADDRESS=' .env | tail -n1 | cut -d'=' -f2- || true)"
PROXY_HTTP_PORT="$(grep -E '^PROXY_HTTP_PORT=' .env | tail -n1 | cut -d'=' -f2- || true)"
PROXY_BIND_ADDRESS="${PROXY_BIND_ADDRESS:-127.0.0.1}"
PROXY_HTTP_PORT="${PROXY_HTTP_PORT:-8080}"

echo ""
echo "[InfraWatch] Stack inicializada com sucesso!"
echo "  - Portal Web: http://${PROXY_BIND_ADDRESS}:${PROXY_HTTP_PORT}"
echo "  - Health API: http://${PROXY_BIND_ADDRESS}:${PROXY_HTTP_PORT}/health/ready"
