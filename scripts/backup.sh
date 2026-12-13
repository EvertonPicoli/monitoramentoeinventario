#!/usr/bin/env bash
# =============================================================================
# InfraWatch Enterprise — Backup PostgreSQL/TimescaleDB (Linux)
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}"

get_env_value() {
    local key="$1"
    local default_val="$2"
    if [[ -f ".env" ]]; then
        local val
        val="$(grep -E "^${key}=" .env | tail -n1 | cut -d'=' -f2- || true)"
        if [[ -n "${val}" ]]; then
            echo "${val}"
            return
        fi
    fi
    echo "${default_val}"
}

PG_DB="$(get_env_value "POSTGRES_DB" "infrawatch")"
PG_USER="$(get_env_value "POSTGRES_USER" "infrawatch_app")"
BACKUP_DIR="${1:-$(get_env_value "BACKUP_DIR" "./backups")}"
RETENTION_DAYS="$(get_env_value "BACKUP_RETENTION_DAYS" "14")"

mkdir -p "${BACKUP_DIR}"

TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
DUMP_FILE="${BACKUP_DIR}/infrawatch_${PG_DB}_${TIMESTAMP}.dump"
CONTAINER_TMP="/tmp/infrawatch_backup_${TIMESTAMP}.dump"

echo "[InfraWatch] Iniciando backup do banco '${PG_DB}'..."
docker compose exec -T db pg_dump -U "${PG_USER}" -d "${PG_DB}" -Fc -Z 6 -f "${CONTAINER_TMP}"
docker cp "infrawatch-db:${CONTAINER_TMP}" "${DUMP_FILE}"
docker compose exec -T db rm -f "${CONTAINER_TMP}"

if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "${DUMP_FILE}" > "${DUMP_FILE}.sha256"
elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "${DUMP_FILE}" > "${DUMP_FILE}.sha256"
fi

echo "[InfraWatch] Backup concluído: ${DUMP_FILE}"

if [[ "${RETENTION_DAYS}" -gt 0 ]]; then
    find "${BACKUP_DIR}" -maxdepth 1 -type f -name "infrawatch_*.dump*" -mtime +"${RETENTION_DAYS}" -delete
    echo "[InfraWatch] Retenção aplicada (${RETENTION_DAYS} dias)."
fi
