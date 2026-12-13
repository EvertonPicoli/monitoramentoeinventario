<#
.SYNOPSIS
    Restaura um backup (.dump) do PostgreSQL/TimescaleDB no InfraWatch Enterprise.
.PARAMETER BackupFile
    Caminho para o arquivo .dump gerado por backup.ps1 ou backup.sh.
.PARAMETER Force
    Pula a confirmação interativa.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$BackupFile,
    [switch]$Force
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $RepoRoot

function Get-EnvValue {
    param([string]$FilePath, [string]$Key, [string]$DefaultValue)
    if (Test-Path $FilePath) {
        $Line = Get-Content $FilePath | Where-Object { $_ -match "^${Key}=" } | Select-Object -First 1
        if ($Line) {
            return ($Line -replace "^${Key}=", "").Trim()
        }
    }
    return $DefaultValue
}

try {
    if (-not (Test-Path $BackupFile)) {
        throw "Arquivo de backup não encontrado: $BackupFile"
    }
    $ResolvedBackup = (Resolve-Path $BackupFile).Path

    # Valida checksum se existir arquivo .sha256
    $ShaFile = "${ResolvedBackup}.sha256"
    if (Test-Path $ShaFile) {
        Write-Host "[InfraWatch] Validando integridade SHA-256..." -ForegroundColor Cyan
        $ExpectedHash = ((Get-Content $ShaFile -First 1) -split "\s+")[0].ToUpperInvariant()
        $ActualHash = (Get-FileHash -Path $ResolvedBackup -Algorithm SHA256).Hash.ToUpperInvariant()
        if ($ExpectedHash -ne $ActualHash) {
            throw "Falha de integridade! SHA-256 esperado ($ExpectedHash) difere do calculado ($ActualHash)."
        }
        Write-Host "[InfraWatch] Checksum SHA-256 validado." -ForegroundColor Green
    }

    if (-not $Force) {
        $Confirm = Read-Host "ATENÇÃO: A restauração substituirá os dados atuais do banco. Digite 'RESTAURAR' para continuar"
        if ($Confirm -ne "RESTAURAR") {
            Write-Host "[InfraWatch] Restauração cancelada pelo usuário." -ForegroundColor Yellow
            return
        }
    }

    $EnvFile = Join-Path $RepoRoot ".env"
    $PgDb = Get-EnvValue -FilePath $EnvFile -Key "POSTGRES_DB" -DefaultValue "infrawatch"
    $PgUser = Get-EnvValue -FilePath $EnvFile -Key "POSTGRES_USER" -DefaultValue "infrawatch_app"
    $ContainerTmp = "/tmp/infrawatch_restore.dump"

    Write-Host "[InfraWatch] Pausando serviços dependentes (api, worker)..." -ForegroundColor Cyan
    docker compose stop api worker | Out-Null

    Write-Host "[InfraWatch] Copiando backup para o container db..." -ForegroundColor Cyan
    docker cp $ResolvedBackup "infrawatch-db:${ContainerTmp}"
    if ($LASTEXITCODE -ne 0) {
        throw "Falha ao copiar arquivo de backup para o container db."
    }

    Write-Host "[InfraWatch] Preparando TimescaleDB e restaurando banco '$PgDb'..." -ForegroundColor Cyan
    docker compose exec -T db psql -U $PgUser -d $PgDb -c "SELECT timescaledb_pre_restore();" | Out-Null
    docker compose exec -T db pg_restore -U $PgUser -d $PgDb --clean --if-exists --no-owner --no-privileges $ContainerTmp
    $RestoreExit = $LASTEXITCODE
    docker compose exec -T db psql -U $PgUser -d $PgDb -c "SELECT timescaledb_post_restore();" | Out-Null
    docker compose exec -T db rm -f $ContainerTmp | Out-Null

    if ($RestoreExit -ne 0) {
        Write-Warning "pg_restore retornou código $RestoreExit (avisos não fatais podem ocorrer em extensões TimescaleDB). Verifique os logs acima."
    }

    Write-Host "[InfraWatch] Reiniciando serviços (api, worker)..." -ForegroundColor Cyan
    docker compose start api worker | Out-Null

    Write-Host "[InfraWatch] Restauração concluída com sucesso." -ForegroundColor Green
}
finally {
    Pop-Location
}
