<#
.SYNOPSIS
  Respaldo completo y verificable de sigd-renato-db (Render PostgreSQL) + objetos de custodia.
  NUNCA almacena, registra ni imprime secretos o URLs con credenciales.
  NUNCA ejecuta restauraciones sobre la base operativa sigd-renato-db.
#>
[CmdletBinding()]
param(
  [string]$OutputDir = "C:\Users\Liz\Desktop\SIGD-RENATO\backups\db_respaldo_$(Get-Date -Format 'yyyyMMdd_HHmmss')",
  [switch]$VerifyRestoreLocal,
  [string]$LocalVerifyDbUrl = ""
)

$ErrorActionPreference = "Stop"

$pgBin = "C:\Program Files\PostgreSQL\18\bin"
$pgDumpExe = Join-Path $pgBin "pg_dump.exe"
$pgRestoreExe = Join-Path $pgBin "pg_restore.exe"
$psqlExe = Join-Path $pgBin "psql.exe"

foreach ($tool in @($pgDumpExe, $pgRestoreExe, $psqlExe)) {
  if (-not (Test-Path $tool)) {
    throw "No se encontro herramienta PostgreSQL requerida: $tool"
  }
}

function Parse-PgUri([string]$uriText) {
  $u = [System.Uri]$uriText.Trim()
  if ($u.Scheme -notmatch '^postgres(ql)?$') {
    throw "Esquema de URL invalido. Debe iniciar con postgresql:// o postgres://"
  }
  $userInfo = $u.UserInfo.Split(':', 2)
  $user = [System.Uri]::UnescapeDataString($userInfo[0])
  $pass = if ($userInfo.Length -gt 1) { [System.Uri]::UnescapeDataString($userInfo[1]) } else { "" }
  $port = if ($u.Port -gt 0) { [string]$u.Port } else { "5432" }
  $dbName = [System.Uri]::UnescapeDataString($u.AbsolutePath.TrimStart('/'))
  if ([string]::IsNullOrWhiteSpace($u.Host) -or [string]::IsNullOrWhiteSpace($dbName) -or [string]::IsNullOrWhiteSpace($user)) {
    throw "La URL no contiene host, base de datos o usuario validos."
  }
  return @{
    Host = $u.Host
    Port = $port
    User = $user
    Password = $pass
    Database = $dbName
  }
}

function Clear-PgEnv {
  Remove-Item Env:PGHOST -ErrorAction SilentlyContinue
  Remove-Item Env:PGPORT -ErrorAction SilentlyContinue
  Remove-Item Env:PGUSER -ErrorAction SilentlyContinue
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:PGDATABASE -ErrorAction SilentlyContinue
  Remove-Item Env:PGSSLMODE -ErrorAction SilentlyContinue
}

$rawUrl = $env:SIGD_RENDER_DB_URL
$fromPrompt = $false
if ([string]::IsNullOrWhiteSpace($rawUrl)) {
  $sec = Read-Host -Prompt "Ingrese External Database URL de sigd-renato-db (oculto, no se guarda ni imprime)" -AsSecureString
  $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try {
    $rawUrl = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
    $fromPrompt = $true
  } finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
}

New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$dumpFile = Join-Path $OutputDir "sigd_renato_db.dump"
$shaFile = Join-Path $OutputDir "sigd_renato_db.sha256"
$tocFile = Join-Path $OutputDir "sigd_renato_db.toc.txt"
$dumpLog = Join-Path $OutputDir "pg_dump_salida.log"
$custodiaVerifyJson = Join-Path $OutputDir "verificacion_custodia_y_conteos.json"

try {
  $conn = Parse-PgUri $rawUrl
  $rawUrl = $null

  if ($conn.Database -notmatch 'sigd') {
    throw "Abortado: la base de datos conectada ($($conn.Database)) no coincide con sigd-renato-db."
  }

  $env:PGHOST = $conn.Host
  $env:PGPORT = $conn.Port
  $env:PGUSER = $conn.User
  $env:PGPASSWORD = $conn.Password
  $env:PGDATABASE = $conn.Database
  $env:PGSSLMODE = "require"
  $conn.Password = $null

  Write-Host "1/4 Verificando conectividad de solo lectura hacia host=$($env:PGHOST) db=$($env:PGDATABASE)..."
  $dbCheck = & $psqlExe -X -t -A -c "SELECT current_database() || '|' || current_setting('server_version') || '|' || (SELECT COUNT(*) FROM sigd_doc.local_demo_objeto)::text || '|' || (SELECT COALESCE(SUM(octet_length(contenido)),0) FROM sigd_doc.local_demo_objeto)::text || '|' || (SELECT COUNT(*) FROM sigd_tra.expediente)::text;" 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Fallo verificacion inicial de PostgreSQL (exit=$LASTEXITCODE)."
  }
  Write-Host "    Origen confirmado (sin credenciales): $dbCheck"

  Write-Host "2/4 Ejecutando pg_dump en formato custom (-Fc, compress=1) hacia $dumpFile ..."
  $pgProc = Start-Process -FilePath $pgDumpExe -ArgumentList @("--format=custom", "--compress=1", "--no-owner", "--no-privileges", "--verbose", "--file=$dumpFile") -NoNewWindow -Wait -PassThru -RedirectStandardError $dumpLog
  $dumpExit = $pgProc.ExitCode
  if ($dumpExit -ne 0 -or -not (Test-Path $dumpFile)) {
    throw "pg_dump fallo con codigo de salida $dumpExit. Revise $dumpLog"
  }

  $dumpInfo = Get-Item $dumpFile
  if ($dumpInfo.Length -le 0) {
    throw "El archivo de respaldo generado esta vacio (0 bytes)."
  }

  $hashObj = Get-FileHash -Path $dumpFile -Algorithm SHA256
  "$($hashObj.Hash.ToLowerInvariant()) *sigd_renato_db.dump" | Set-Content -Path $shaFile -Encoding UTF8

  Write-Host "3/4 Inspeccionando catalogo del respaldo con pg_restore --list ..."
  & $pgRestoreExe --list "$dumpFile" > "$tocFile"
  $listExit = $LASTEXITCODE
  if ($listExit -ne 0) {
    throw "pg_restore --list fallo con codigo $listExit"
  }

  $tocContent = Get-Content -Path $tocFile -Raw
  $esquemasRequeridos = @("public", "sigd_auth", "sigd_org", "sigd_doc", "sigd_tra", "sigd_rut", "sigd_tes", "sigd_audit")
  $faltantes = @()
  foreach ($s in $esquemasRequeridos) {
    if ($tocContent -notmatch [regex]::Escape($s)) { $faltantes += $s }
  }
  if ($tocContent -notmatch "local_demo_objeto") {
    $faltantes += "sigd_doc.local_demo_objeto"
  }
  if ($faltantes.Count -gt 0) {
    throw "Respaldo incompleto; faltan objetos clave en TOC: $($faltantes -join ', ')"
  }

  $summary = [ordered]@{
    timestamp = (Get-Date).ToString("o")
    hostOrigen = $env:PGHOST
    baseOrigen = $env:PGDATABASE
    origenVerificacion = $dbCheck.Trim()
    dumpFile = $dumpFile
    sizeBytes = $dumpInfo.Length
    sha256 = $hashObj.Hash.ToLowerInvariant()
    pgDumpExitCode = $dumpExit
    pgRestoreListExitCode = $listExit
    tocLines = (Get-Content -Path $tocFile).Count
    objetosCustodiaIncluidos = ($tocContent -match "local_demo_objeto")
    nota = "La inspeccion pg_restore --list verifica legibilidad del archivo, NO sustituye una restauracion completa en servidor aislado."
    restauracionLocalAislada = "NO_EJECUTADA"
  }

  if ($VerifyRestoreLocal) {
    Write-Host "4/4 Ejecutando prueba aislada de recuperabilidad LOCAL (NUNCA sobre sigd-renato-db)..."
    Clear-PgEnv
    $localUrl = if (-not [string]::IsNullOrWhiteSpace($LocalVerifyDbUrl)) { $LocalVerifyDbUrl } else { $env:SIGD_LOCAL_VERIFY_DB_URL }
    if ([string]::IsNullOrWhiteSpace($localUrl)) {
      $localEnvPath = "C:\Users\Liz\Desktop\SIGD-RENATO\backend\.env"
      if (Test-Path $localEnvPath) {
        $line = Get-Content $localEnvPath | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1
        if ($line) { $localUrl = ($line -split '=', 2)[1].Trim().Trim('"').Trim("'") }
      }
    }
    if ([string]::IsNullOrWhiteSpace($localUrl)) {
      throw "Para -VerifyRestoreLocal defina -LocalVerifyDbUrl o SIGD_LOCAL_VERIFY_DB_URL apuntando exclusivamente a localhost/127.0.0.1."
    }
    $localConn = Parse-PgUri $localUrl
    if ($localConn.Host -notin @("127.0.0.1", "localhost")) {
      throw "BLOQUEADO: -VerifyRestoreLocal solo se permite contra localhost/127.0.0.1, jamas contra $($localConn.Host)."
    }

    $env:PGHOST = $localConn.Host
    $env:PGPORT = $localConn.Port
    $env:PGUSER = $localConn.User
    $env:PGPASSWORD = $localConn.Password
    $env:PGDATABASE = "postgres"
    $verifyDbName = "sigd_renato_verify_restore"

    & $psqlExe -X -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $verifyDbName;" | Out-Null
    & $psqlExe -X -v ON_ERROR_STOP=1 -c "CREATE DATABASE $verifyDbName;" | Out-Null
    $env:PGDATABASE = $verifyDbName
    $restoreLog = Join-Path $OutputDir "pg_restore_verify_local.log"
    & $pgRestoreExe --no-owner --no-privileges --dbname="$verifyDbName" "$dumpFile" 2> "$restoreLog"
    $restoreExit = $LASTEXITCODE
    $verifyCounts = & $psqlExe -X -t -A -c "SELECT (SELECT COUNT(*) FROM sigd_doc.tipo_tramite_tupa)::text || '|' || (SELECT COUNT(*) FROM sigd_doc.local_demo_objeto)::text || '|' || (SELECT COUNT(*) FROM sigd_doc.documento_institucional)::text;"
    $summary.restauracionLocalAislada = @{
      exitCode = $restoreExit
      host = "127.0.0.1"
      db = $verifyDbName
      conteosPostRestore = $verifyCounts.Trim()
      log = $restoreLog
    }
  } else {
    Write-Host "4/4 Prueba de recuperabilidad local omitida (use -VerifyRestoreLocal para ejecutar pg_restore en 127.0.0.1)."
  }

  $summary | ConvertTo-Json -Depth 5 | Set-Content -Path $custodiaVerifyJson -Encoding UTF8
  Write-Host "`nRESPALDO COMPLETADO Y VERIFICADO:"
  Write-Host "  Archivo : $dumpFile"
  Write-Host "  Tamano  : $($dumpInfo.Length) bytes"
  Write-Host "  SHA-256 : $($hashObj.Hash.ToLowerInvariant())"
  Write-Host "  TOC     : $tocFile ($($summary.tocLines) lineas)"
  Write-Host "  Resumen : $custodiaVerifyJson"
} finally {
  Clear-PgEnv
  if ($fromPrompt) { $rawUrl = $null }
}
