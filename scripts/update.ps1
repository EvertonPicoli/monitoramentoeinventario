<#
.SYNOPSIS
    Atualiza a stack InfraWatch Enterprise com backup preventivo e rebuild controlado.
.PARAMETER SkipBackup
    Pula o backup preventivo do banco antes da atualização.
.PARAMETER SkipGitPull
    Não executa git pull (útil para builds locais).
#>
[CmdletBinding()]
param(
    [switch]$SkipBackup,
    [switch]$SkipGitPull
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $RepoRoot

try {
    if (-not $SkipBackup) {
        $DbRunning = docker compose ps --status running --services 2>$null | Where-Object { $_ -eq "db" }
        if ($DbRunning) {
            Write-Host "[InfraWatch] Executando backup preventivo antes da atualização..." -ForegroundColor Cyan
            & (Join-Path $PSScriptRoot "backup.ps1")
        } else {
            Write-Host "[InfraWatch] Container 'db' não está em execução; pulando backup preventivo." -ForegroundColor Yellow
        }
    }

    if (-not $SkipGitPull -and (Test-Path (Join-Path $RepoRoot ".git"))) {
        Write-Host "[InfraWatch] Atualizando código-fonte (git pull --ff-only)..." -ForegroundColor Cyan
        git pull --ff-only
        if ($LASTEXITCODE -ne 0) {
            throw "Falha no git pull. Resolva divergências locais ou use -SkipGitPull."
        }
    }

    Write-Host "[InfraWatch] Atualizando imagens base e recompilando serviços..." -ForegroundColor Cyan
    docker compose build --pull
    if ($LASTEXITCODE -ne 0) {
        throw "Falha no build das imagens Docker."
    }

    Write-Host "[InfraWatch] Aplicando atualização da stack..." -ForegroundColor Cyan
    docker compose up -d --remove-orphans
    if ($LASTEXITCODE -ne 0) {
        throw "Falha ao subir a stack atualizada."
    }

    Start-Sleep -Seconds 5
    docker compose ps
    Write-Host "[InfraWatch] Atualização concluída com sucesso!" -ForegroundColor Green
}
finally {
    Pop-Location
}
