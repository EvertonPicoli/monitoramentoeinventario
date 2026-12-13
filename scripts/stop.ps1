<#
.SYNOPSIS
    Para a stack InfraWatch Enterprise com segurança.
.PARAMETER RemoveVolumes
    Se informado, remove também os volumes persistentes (DESTRUTIVO — exige confirmação).
#>
[CmdletBinding()]
param(
    [switch]$RemoveVolumes,
    [switch]$Force
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $RepoRoot

try {
    if ($RemoveVolumes -and -not $Force) {
        $Confirm = Read-Host "ATENÇÃO: -RemoveVolumes apagará TODOS os dados do PostgreSQL/TimescaleDB. Digite 'CONFIRMAR' para continuar"
        if ($Confirm -ne "CONFIRMAR") {
            Write-Host "[InfraWatch] Operação cancelada pelo usuário." -ForegroundColor Yellow
            return
        }
    }

    $ComposeArgs = @("compose", "down")
    if ($RemoveVolumes) {
        $ComposeArgs += "-v"
    }

    Write-Host "[InfraWatch] Encerrando serviços..." -ForegroundColor Cyan
    & docker @ComposeArgs
    if ($LASTEXITCODE -ne 0) {
        throw "Falha ao parar os serviços (código $LASTEXITCODE)."
    }

    Write-Host "[InfraWatch] Serviços encerrados com sucesso." -ForegroundColor Green
}
finally {
    Pop-Location
}
