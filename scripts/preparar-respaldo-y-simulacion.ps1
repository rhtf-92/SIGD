<#
.SYNOPSIS
  Orquestador interactivo seguro para:
  1) Solicitar UNA SOLA VEZ la External Database URL (entrada oculta, sin imprimir ni guardar).
  2) Verificar el respaldo existente (o crearlo solo si falta / -ForceBackup).
  3) Ejecutar simulacion DRY-RUN READ ONLY con tiempos individuales y preflight SELECT 1.
#>
[CmdletBinding()]
param(
  [string]$OutputDir = "C:\Users\Liz\Desktop\SIGD-RENATO\backups\db_2026-12-09",
  [switch]$VerifyRestoreLocal,
  [switch]$ForceBackup
)

$ErrorActionPreference = "Stop"

Write-Host "========================================================================"
Write-Host " SIGD-RENATO · RESPALDO VERIFICABLE Y SIMULACION CONTROLADA (READ ONLY) "
Write-Host "========================================================================"
Write-Host ""

$rawUrl = $env:SIGD_RENDER_DB_URL
if ([string]::IsNullOrWhiteSpace($rawUrl)) {
  if (-not [Environment]::UserInteractive -or [Console]::IsInputRedirected) {
    throw "BLOQUEADO: Falta SIGD_RENDER_DB_URL y la sesion actual no permite Read-Host seguro."
  }
  $sec = Read-Host -Prompt "Ingrese External Database URL de sigd-renato-db (entrada oculta)" -AsSecureString
  $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try {
    $rawUrl = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
  } finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
}

if ([string]::IsNullOrWhiteSpace($rawUrl)) {
  throw "No se ingreso URL. Operacion cancelada."
}

New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$dryRunLog = Join-Path $OutputDir "simulacion_limpieza_dryrun.txt"

function Clear-EnvSecrets {
  Remove-Item Env:SIGD_RENDER_DB_URL -ErrorAction SilentlyContinue
  Remove-Item Env:PGHOST -ErrorAction SilentlyContinue
  Remove-Item Env:PGPORT -ErrorAction SilentlyContinue
  Remove-Item Env:PGUSER -ErrorAction SilentlyContinue
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:PGDATABASE -ErrorAction SilentlyContinue
  Remove-Item Env:PGSSLMODE -ErrorAction SilentlyContinue
  Remove-Item Env:PGCONNECT_TIMEOUT -ErrorAction SilentlyContinue
  Remove-Item Env:PGOPTIONS -ErrorAction SilentlyContinue
}

try {
  $env:SIGD_RENDER_DB_URL = $rawUrl
  $rawUrl = $null

  $dumpFile = Join-Path $OutputDir "sigd_renato_db.dump"
  $shaFile = Join-Path $OutputDir "sigd_renato_db.sha256"
  $needBackup = $ForceBackup -or -not ((Test-Path $dumpFile) -and (Test-Path $shaFile))

  if ($needBackup) {
    Write-Host "`n[PASO 1/2] Ejecutando respaldo completo y verificacion..."
    if ($VerifyRestoreLocal) {
      & "C:\Users\Liz\Desktop\SIGD-RENATO\scripts\respaldo-sigd-renato-db.ps1" -OutputDir $OutputDir -VerifyRestoreLocal
    } else {
      & "C:\Users\Liz\Desktop\SIGD-RENATO\scripts\respaldo-sigd-renato-db.ps1" -OutputDir $OutputDir
    }
  } else {
    Write-Host "`n[PASO 1/2] Respaldo previo detectado en $dumpFile (no se vuelve a descargar)."
  }

  Write-Host "`n[PASO 2/2] Ejecutando simulacion DRY-RUN READ ONLY..."
  $dryOut = & "C:\Users\Liz\Desktop\SIGD-RENATO\scripts\limpieza-controlada-sigd-renato.ps1" -BackupDir $OutputDir 2>&1
  $dryOut | Tee-Object -FilePath $dryRunLog

  Write-Host "`n========================================================================"
  Write-Host " SIMULACION READ ONLY COMPLETADA. Evidencia: $dryRunLog"
  Write-Host "========================================================================"
} finally {
  Clear-EnvSecrets
}
