<#
.SYNOPSIS
    Realiza backup consistente do banco PostgreSQL/TimescaleDB do InfraWatch Enterprise.
.DESCRIPTION
    Executa pg_dump em formato customizado comprimido (-Fc) dentro do container `db`,
    gera hash SHA-256 e aplica política de retenção de backups antigos.
#>
[CmdletBinding()]
param(
    [string]$OutputDir,
    [int]$RetentionDays = 0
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
    $EnvFile = Join-Path $RepoRoot ".env"
    $PgDb = Get-EnvValue -FilePath $EnvFile -Key "POSTGRES_DB" -DefaultValue "infrawatch"
    $PgUser = Get-EnvValue -FilePath $EnvFile -Key "POSTGRES_USER" -DefaultValue "infrawatch_app"

    if ([string]::IsNullOrWhiteSpace($OutputDir)) {
        $EnvBackupDir = Get-EnvValue -FilePath $EnvFile -Key "BACKUP_DIR" -DefaultValue "./backups"
        if ([System.IO.Path]::IsPathRooted($EnvBackupDir)) {
            $OutputDir = $EnvBackupDir
        } else {
            $OutputDir = Join-Path $RepoRoot $EnvBackupDir
        }
    }

    if ($RetentionDays -le 0) {
        $RetentionDays = [int](Get-EnvValue -FilePath $EnvFile -Key "BACKUP_RETENTION_DAYS" -DefaultValue "14")
    }

    if (-not (Test-Path $OutputDir)) {
        New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
    }

    $Timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
    $DumpFile = Join-Path $OutputDir "infrawatch_${PgDb}_${Timestamp}.dump"
    $ContainerTmp = "/tmp/infrawatch_backup_${Timestamp}.dump"

    Write-Host "[InfraWatch] Iniciando backup do banco '$PgDb'..." -ForegroundColor Cyan
    docker compose exec -T db pg_dump -U $PgUser -d $PgDb -Fc -Z 6 -f $ContainerTmp
    if ($LASTEXITCODE -ne 0) {
        throw "Falha ao executar pg_dump no container db."
    }

    docker cp "infrawatch-db:${ContainerTmp}" $DumpFile
    if ($LASTEXITCODE -ne 0) {
        throw "Falha ao copiar arquivo de backup do container."
    }

    docker compose exec -T db rm -f $ContainerTmp | Out-Null

    $Hash = (Get-FileHash -Path $DumpFile -Algorithm SHA256).Hash
    "$Hash  $(Split-Path -Leaf $DumpFile)" | Out-File -FilePath "${DumpFile}.sha256" -Encoding ascii

    $SizeMb = [math]::Round((Get-Item $DumpFile).Length / 1MB, 2)
    Write-Host "[InfraWatch] Backup concluído: $DumpFile (${SizeMb} MB)" -ForegroundColor Green
    Write-Host "[InfraWatch] SHA-256: $Hash" -ForegroundColor Gray

    if ($RetentionDays -gt 0) {
        $Cutoff = (Get-Date).AddDays(-$RetentionDays)
        $OldFiles = Get-ChildItem -Path $OutputDir -Filter "infrawatch_*.dump*" | Where-Object { $_.LastWriteTime -lt $Cutoff }
        foreach ($File in $OldFiles) {
            Remove-Item $File.FullName -Force
            Write-Host "[InfraWatch] Backup antigo removido (retenção ${RetentionDays}d): $($File.Name)" -ForegroundColor DarkGray
        }
    }
}
finally {
    Pop-Location
}
