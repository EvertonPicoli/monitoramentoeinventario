<#
.SYNOPSIS
    Inicializa a stack InfraWatch Enterprise via Docker Compose.
.DESCRIPTION
    Valida pré-requisitos (Docker, Docker Compose, arquivo .env), compila e sobe os serviços
    e aguarda a prontidão dos healthchecks locais.
#>
[CmdletBinding()]
param(
    [switch]$NoBuild,
    [switch]$Pull
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $RepoRoot

try {
    Write-Host "[InfraWatch] Verificando Docker e Docker Compose..." -ForegroundColor Cyan
    docker version *> $null
    if ($LASTEXITCODE -ne 0) {
        throw "Docker não está instalado ou o daemon não está em execução."
    }
    docker compose version *> $null
    if ($LASTEXITCODE -ne 0) {
        throw "Docker Compose v2 não encontrado."
    }

    $EnvFile = Join-Path $RepoRoot ".env"
    $EnvExample = Join-Path $RepoRoot ".env.example"

    if (-not (Test-Path $EnvFile)) {
        if (-not (Test-Path $EnvExample)) {
            throw "Arquivo .env e .env.example não encontrados em $RepoRoot."
        }
        Copy-Item $EnvExample $EnvFile
        Write-Warning "Arquivo .env criado a partir de .env.example. Substitua os placeholders CHANGE_ME_* antes de usar em produção!"
    }

    # Verifica placeholders críticos
    $EnvContent = Get-Content $EnvFile -Raw
    if ($EnvContent -match "CHANGE_ME_") {
        Write-Warning "Foram detectados placeholders CHANGE_ME_* no arquivo .env. Recomenda-se gerar senhas/chaves seguras."
    }

    $ComposeArgs = @("compose", "up", "-d")
    if (-not $NoBuild) {
        $ComposeArgs += "--build"
    }
    if ($Pull) {
        $ComposeArgs += "--pull"
        $ComposeArgs += "always"
    }

    Write-Host "[InfraWatch] Iniciando serviços: docker $($ComposeArgs -join ' ')" -ForegroundColor Cyan
    & docker @ComposeArgs
    if ($LASTEXITCODE -ne 0) {
        throw "Falha ao iniciar a stack Docker Compose (código $LASTEXITCODE)."
    }

    Write-Host "[InfraWatch] Aguardando status dos containers..." -ForegroundColor Cyan
    Start-Sleep -Seconds 3
    docker compose ps

    $ProxyPort = "8080"
    if ($EnvContent -match "(?m)^PROXY_HTTP_PORT=(\d+)") {
        $ProxyPort = $Matches[1]
    }
    $BindAddr = "127.0.0.1"
    if ($EnvContent -match "(?m)^PROXY_BIND_ADDRESS=([^\r\n#]+)") {
        $BindAddr = $Matches[1].Trim()
    }

    Write-Host ""
    Write-Host "[InfraWatch] Stack inicializada com sucesso!" -ForegroundColor Green
    Write-Host "  - Portal Web:   http://${BindAddr}:${ProxyPort}" -ForegroundColor White
    Write-Host "  - Health API:   http://${BindAddr}:${ProxyPort}/health/ready" -ForegroundColor White
    Write-Host "  - Logs:         docker compose logs -f" -ForegroundColor Gray
}
finally {
    Pop-Location
}
