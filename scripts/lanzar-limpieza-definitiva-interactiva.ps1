$ErrorActionPreference = "Stop"

$backupDir = "C:\Users\Liz\Desktop\SIGD-RENATO\backups\db_2026-12-09"
$logFile = Join-Path $backupDir "ejecucion_limpieza_definitiva_v2.txt"
$scriptPath = "C:\Users\Liz\Desktop\SIGD-RENATO\scripts\limpieza-controlada-sigd-renato.ps1"

Remove-Item -LiteralPath $logFile -ErrorAction SilentlyContinue
$Host.UI.RawUI.WindowTitle = "SIGD-RENATO - Limpieza Controlada Definitiva (sigd-renato-db)"

Write-Host "========================================================================"
Write-Host " SIGD-RENATO · LIMPIEZA CONTROLADA DE EXPEDIENTES DEMO (WORM SAFE)      "
Write-Host "------------------------------------------------------------------------"
Write-Host " - BackupDir: $backupDir"
Write-Host " - Limites  : PGCONNECT_TIMEOUT=10 | statement_timeout=30000 | lock=5000"
Write-Host " - Proceso  : maximo 60s por consulta | psql -w | -P pager=off | -f SQL  "
Write-Host " - Entrada  : oculta (la URL no se guarda ni se imprime en ningun log)  "
Write-Host "========================================================================"
Write-Host ""

$exitCode = 0
try {
  & $scriptPath -BackupDir $backupDir -Ejecutar *>&1 | Tee-Object -FilePath $logFile
  if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) {
    $exitCode = $LASTEXITCODE
  }
} catch {
  $exitCode = 1
  $errMsg = $_.Exception.Message
  Write-Host "`n[ERROR] $errMsg"
  Add-Content -Path $logFile -Value "`n[ERROR] $errMsg" -Encoding UTF8
}

Write-Host ""
Write-Host "========================================================================"
Write-Host " Limpieza finalizada (exitCode=$exitCode).                               "
Write-Host " Log guardado sin credenciales en:                                       "
Write-Host "   $logFile"
Write-Host " Presione ENTER para cerrar esta ventana y continuar en el chat...      "
Write-Host "========================================================================"
[void](Read-Host)
exit $exitCode
