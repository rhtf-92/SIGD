<#
.SYNOPSIS
  Limpieza controlada y verificable de datos operativos de prueba en sigd-renato-db.
  - Exige respaldo previo verificado (SHA-256 valido).
  - NUNCA usa TRUNCATE CASCADE ni deshabilita triggers WORM o claves foraneas.
  - NO modifica existencias ni movimientos economicos fuera del rango verificado de prueba.
  - Conserva registros WORM historicos fuera de bandejas operativas e informa excepciones.
  - En modo DRY-RUN (por defecto) ejecuta preflight minimo + consultas individuales en
    transacciones READ ONLY, con psql -w, -P pager=off, -f, PGCONNECT_TIMEOUT=10,
    statement_timeout=30000, lock_timeout=5000 y limite duro de 60s por proceso.
#>
[CmdletBinding()]
param(
  [string]$BackupDir = "",
  [switch]$Ejecutar
)

$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($BackupDir)) {
  $BackupDir = Join-Path (Split-Path -Parent $PSScriptRoot) "backups\db_2026-12-09"
}

$psqlExe = "C:\Program Files\PostgreSQL\18\bin\psql.exe"
if (-not (Test-Path $psqlExe)) {
  throw "No se encontro psql.exe en $psqlExe"
}

$dumpFile = Join-Path $BackupDir "sigd_renato_db.dump"
$shaFile = Join-Path $BackupDir "sigd_renato_db.sha256"
if (-not (Test-Path $dumpFile) -or -not (Test-Path $shaFile)) {
  throw "BLOQUEADO: Debe existir un respaldo verificado ($dumpFile y $shaFile) antes de ejecutar limpieza."
}

$expectedSha = ((Get-Content $shaFile -TotalCount 1).Trim().Split()[0]).ToLowerInvariant()
$actualSha = (Get-FileHash -Path $dumpFile -Algorithm SHA256).Hash.ToLowerInvariant()
if ($expectedSha -ne $actualSha) {
  throw "BLOQUEADO: SHA-256 del respaldo no coincide con $shaFile."
}
Write-Host "Respaldo previo verificado (SHA-256 ok): $dumpFile"

function Parse-PgUri([string]$uriText) {
  $u = [System.Uri]$uriText.Trim()
  $userInfo = $u.UserInfo.Split(':', 2)
  return @{
    Host = $u.Host
    Port = if ($u.Port -gt 0) { [string]$u.Port } else { "5432" }
    User = [System.Uri]::UnescapeDataString($userInfo[0])
    Password = if ($userInfo.Length -gt 1) { [System.Uri]::UnescapeDataString($userInfo[1]) } else { "" }
    Database = [System.Uri]::UnescapeDataString($u.AbsolutePath.TrimStart('/'))
  }
}

function Clear-PgEnv {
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

function Invoke-PsqlTimed {
  param(
    [Parameter(Mandatory = $true)][string]$StepName,
    [Parameter(Mandatory = $true)][string]$SqlContent,
    [int]$TimeoutSeconds = 60,
    [switch]$ReadOnly
  )

  $tempDir = Join-Path $env:TEMP "sigd_psql_steps"
  New-Item -ItemType Directory -Force -Path $tempDir | Out-Null
  $stamp = [System.Guid]::NewGuid().ToString("N")
  $sqlPath = Join-Path $tempDir "$StepName`_$stamp.sql"
  $stdoutPath = Join-Path $tempDir "$StepName`_$stamp.out.txt"
  $stderrPath = Join-Path $tempDir "$StepName`_$stamp.err.txt"

  $wrappedSql = if ($ReadOnly) {
    "BEGIN TRANSACTION READ ONLY;`n$SqlContent`nCOMMIT;`n"
  } else {
    "$SqlContent`n"
  }

  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($sqlPath, $wrappedSql, $utf8NoBom)

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $psqlExe
  $psi.Arguments = "-w -X -P pager=off -v ON_ERROR_STOP=1 -f `"$sqlPath`""
  $psi.UseShellExecute = $false
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true

  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  Write-Host ("[{0}] INICIO  {1}" -f (Get-Date -Format "HH:mm:ss"), $StepName)

  $proc = [System.Diagnostics.Process]::Start($psi)
  try {
    $proc.StandardInput.Close()
    $outTask = $proc.StandardOutput.ReadToEndAsync()
    $errTask = $proc.StandardError.ReadToEndAsync()

    $exited = $proc.WaitForExit($TimeoutSeconds * 1000)
    $sw.Stop()

    if (-not $exited) {
      try { $proc.Kill() } catch {}
      $proc.WaitForExit(3000) | Out-Null
      $partialOut = if ($outTask.IsCompleted) { $outTask.Result } else { "" }
      $partialErr = if ($errTask.IsCompleted) { $errTask.Result } else { "" }
      throw ("TIMEOUT en paso '{0}' tras {1} ms (limite={2}s). Comando: psql -w -X -P pager=off -v ON_ERROR_STOP=1 -f {3}. Err: {4} {5}" -f `
        $StepName, $sw.ElapsedMilliseconds, $TimeoutSeconds, $StepName, $partialErr.Trim(), $partialOut.Trim())
    }

    [System.Threading.Tasks.Task]::WaitAll(@($outTask, $errTask), 5000) | Out-Null
    $stdoutText = $outTask.Result
    $stderrText = $errTask.Result
    $exitCode = $proc.ExitCode

    Write-Host ("[{0}] FIN     {1} -> {2} ms (exitCode={3})" -f (Get-Date -Format "HH:mm:ss"), $StepName, $sw.ElapsedMilliseconds, $exitCode)

    if (-not [string]::IsNullOrWhiteSpace($stdoutText)) {
      $stdoutText.TrimEnd() -split "`r?`n" | ForEach-Object { Write-Host "  $_" }
    }
    if ($exitCode -ne 0) {
      throw ("FALLO SQL/CONEXION en paso '{0}' ({1} ms, exitCode={2}). Error: {3}" -f `
        $StepName, $sw.ElapsedMilliseconds, $exitCode, $stderrText.Trim())
    }
    if (-not [string]::IsNullOrWhiteSpace($stderrText)) {
      $stderrText.TrimEnd() -split "`r?`n" | ForEach-Object { Write-Host "  [stderr] $_" }
    }
    return $stdoutText
  } finally {
    $proc.Dispose()
    Remove-Item -LiteralPath $sqlPath, $stdoutPath, $stderrPath -ErrorAction SilentlyContinue
  }
}

$rawUrl = $env:SIGD_RENDER_DB_URL
if ([string]::IsNullOrWhiteSpace($rawUrl)) {
  if (-not [Environment]::UserInteractive -or [Console]::IsInputRedirected) {
    throw "BLOQUEADO: Falta SIGD_RENDER_DB_URL en entorno y la sesion no admite entrada interactiva segura (no se solicita por stdin bloqueante)."
  }
  $sec = Read-Host -Prompt "Ingrese External Database URL de sigd-renato-db (oculto)" -AsSecureString
  $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try {
    $rawUrl = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
  } finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
}

if ([string]::IsNullOrWhiteSpace($rawUrl)) {
  throw "BLOQUEADO: External Database URL vacia."
}

try {
  $conn = Parse-PgUri $rawUrl
  $rawUrl = $null
  $env:PGHOST = $conn.Host
  $env:PGPORT = $conn.Port
  $env:PGUSER = $conn.User
  $env:PGPASSWORD = $conn.Password
  $env:PGDATABASE = $conn.Database
  $env:PGSSLMODE = "require"
  $env:PGCONNECT_TIMEOUT = "10"
  $env:PGOPTIONS = "-c statement_timeout=30000 -c lock_timeout=5000"
  $conn.Password = $null

  Write-Host "`n0/3 Preflight de conexion minima (READ ONLY, timeout=10s/30s/5s, limite=60s)..."
  Invoke-PsqlTimed -StepName "00_preflight_conexion" -ReadOnly -TimeoutSeconds 60 -SqlContent @"
SELECT 1 AS ok, current_database() AS database_name, current_user AS db_user, now() AS server_time;
"@ | Out-Null

  Write-Host "`n1/3 Simulacion / inspeccion READ ONLY en sigd-renato-db..."

  $dryQueries = @(
    @{
      Name = "01_catalogos_y_tupa"
      Sql = @"
SELECT 'tupa_vigente' AS item, COUNT(*)::text AS total FROM sigd_doc.tipo_tramite_tupa WHERE vigente = TRUE
UNION ALL SELECT 'programas_vigentes', COUNT(*)::text FROM sigd_org.programa_estudio WHERE vigente = TRUE
UNION ALL SELECT 'areas_vigentes', COUNT(*)::text FROM sigd_org.area WHERE vigente = TRUE
UNION ALL SELECT 'roles_sistema', COUNT(*)::text FROM sigd_org.rol_sistema
UNION ALL SELECT 'permisos_sistema', COUNT(*)::text FROM sigd_org.permiso_sistema
UNION ALL SELECT 'tarifas_validadas', COUNT(*)::text FROM sigd_tes.tarifa WHERE estado = 'VALIDADA'
UNION ALL SELECT 'cuentas_institucionales_activas', COUNT(*)::text FROM sigd_auth.cuenta_usuario cu WHERE cu.activo = TRUE AND EXISTS (SELECT 1 FROM sigd_org.usuario_rol ur JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id WHERE ur.id_usuario = cu.id_usuario AND r.codigo <> 'CIUDADANO')
UNION ALL SELECT 'recursos_alquilables', COUNT(*)::text FROM sigd_tra.recurso_alquilable
UNION ALL SELECT 'docs_institucionales_con_firma', COUNT(*)::text FROM sigd_doc.documento_institucional WHERE firmado_en IS NOT NULL;
"@
    },
    @{
      Name = "02_conteo_expedientes_y_rango"
      Sql = @"
SELECT 'expedientes_totales' AS categoria, COUNT(*)::text AS total FROM sigd_tra.expediente
UNION ALL SELECT 'expedientes_rango_prueba_todos', COUNT(*)::text FROM sigd_tra.expediente WHERE codigo_expediente ~ '^EXP-2026-'
UNION ALL SELECT 'expedientes_fuera_rango_excluidos', COUNT(*)::text FROM sigd_tra.expediente WHERE codigo_expediente !~ '^EXP-2026-'
UNION ALL SELECT 'reservas_prueba_eliminables', COUNT(*)::text FROM sigd_tra.reserva_disponibilidad r JOIN sigd_tra.expediente e ON e.expediente_id = r.expediente_id WHERE e.codigo_expediente ~ '^EXP-2026-'
UNION ALL SELECT 'reservas_fuera_rango_conservadas', COUNT(*)::text FROM sigd_tra.reserva_disponibilidad r JOIN sigd_tra.expediente e ON e.expediente_id = r.expediente_id WHERE e.codigo_expediente !~ '^EXP-2026-'
UNION ALL SELECT 'movimientos_inv_prueba_eliminables', COUNT(*)::text FROM sigd_tra.inventario_movimiento m JOIN sigd_tra.expediente e ON e.expediente_id = m.expediente_id WHERE e.codigo_expediente ~ '^EXP-2026-'
UNION ALL SELECT 'movimientos_inv_no_vinculados_conservados', COUNT(*)::text FROM sigd_tra.inventario_movimiento m WHERE m.expediente_id IS NULL OR NOT EXISTS (SELECT 1 FROM sigd_tra.expediente e WHERE e.expediente_id = m.expediente_id AND e.codigo_expediente ~ '^EXP-2026-')
UNION ALL SELECT 'ordenes_pago_worm_vinculadas_todos', COUNT(*)::text FROM sigd_tes.orden_pago o WHERE EXISTS (SELECT 1 FROM sigd_tes.aplicacion_pago ap JOIN sigd_tra.expediente e ON e.expediente_id = ap.expediente_id WHERE ap.orden_id = o.id AND e.codigo_expediente ~ '^EXP-2026-') OR o.clave_solicitud IN (SELECT expediente_id FROM sigd_tra.expediente WHERE codigo_expediente ~ '^EXP-2026-')
UNION ALL SELECT 'ordenes_pago_worm_sin_vinculo_excluidas', COUNT(*)::text FROM sigd_tes.orden_pago o WHERE NOT EXISTS (SELECT 1 FROM sigd_tes.aplicacion_pago ap JOIN sigd_tra.expediente e ON e.expediente_id = ap.expediente_id WHERE ap.orden_id = o.id AND e.codigo_expediente ~ '^EXP-2026-') AND o.clave_solicitud NOT IN (SELECT expediente_id FROM sigd_tra.expediente WHERE codigo_expediente ~ '^EXP-2026-')
UNION ALL SELECT 'registros_academicos_estudios', COUNT(*)::text FROM sigd_doc.registro_estudios_superiores
UNION ALL SELECT 'registros_academicos_ingles', COUNT(*)::text FROM sigd_doc.registro_estudios_ingles
UNION ALL SELECT 'docs_institucionales_totales', COUNT(*)::text FROM sigd_doc.documento_institucional;
"@
    },
    @{
      Name = "03_inventario_productos"
      Sql = @"
SELECT tipo_tramite_codigo, nombre, unidad_medida, cantidad_existente, cantidad_reservada
  FROM sigd_tra.inventario_producto
 ORDER BY tipo_tramite_codigo, variante_codigo;
"@
    },
    @{
      Name = "04_recursos_alquilables"
      Sql = @"
SELECT codigo, nombre, tarifa_unitaria, activo
  FROM sigd_tra.recurso_alquilable
 ORDER BY codigo;
"@
    },
    @{
      Name = "05_listado_expedientes"
      Sql = @"
SELECT e.codigo_expediente,
       e.estado,
       LEFT(COALESCE(de.asunto, t.asunto, ''), 55) AS asunto_corto,
       e.fecha_radicacion::date AS fecha
  FROM sigd_tra.expediente e
  LEFT JOIN sigd_doc.expediente de ON de.expediente_id = e.expediente_id
  LEFT JOIN sigd_tra.tramite t ON t.expediente_id = e.expediente_id
 ORDER BY e.codigo_expediente;
"@
    },
    @{
      Name = "06_compatibilidad_pre_m71"
      Sql = @"
SELECT 'certificado_ingles_existentes' AS item, COUNT(*)::text AS total FROM sigd_doc.certificado_ingles
UNION ALL SELECT 'certificado_ingles_compatibles_m71', COUNT(*)::text FROM sigd_doc.certificado_ingles WHERE verificacion_id IS NOT NULL AND horas_academicas > 0 AND promedio_final >= 0 AND promedio_final <= 20 AND numero_acta IS NOT NULL
UNION ALL SELECT 'cierre_regla_suz26_006_activas', COUNT(*)::text FROM sigd_doc.procedimiento_cierre_regla c JOIN sigd_doc.tipo_tramite_tupa t USING(tipo_tramite_id) WHERE t.codigo = 'SUZ26-006' AND c.vigente = TRUE;
"@
    },
    @{
      Name = "07_cuentas_ciudadanas_candidatas"
      Sql = @"
SELECT u.usuario,
       COALESCE(pn.nombre_completo, '') AS nombre,
       EXISTS (
         SELECT 1 FROM sigd_org.usuario_rol ur
          JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
         WHERE ur.id_usuario = u.id_usuario AND r.codigo <> 'CIUDADANO'
       ) AS es_institucional
  FROM sigd_auth.cuenta_usuario u
  JOIN sigd_auth.persona p ON p.id_persona = u.id_persona
  LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
 WHERE u.activo = TRUE
   AND (
     LOWER(u.usuario) IN ('ciudadano', 'ciudadano.demo', 'ciudadano.dsi.demo', 'ciudadano.cont.demo', 'demo.ciudadano', 'externo.demo', 'estudiante.demo')
     OR LOWER(COALESCE(pn.nombre_completo, '')) ~ '(ciudadano demo|estudiante prueba|estudiante demo)'
   )
 ORDER BY u.usuario;
"@
    }
  )

  foreach ($q in $dryQueries) {
    Invoke-PsqlTimed -StepName $q.Name -ReadOnly -TimeoutSeconds 60 -SqlContent $q.Sql | Out-Null
  }

  if (-not $Ejecutar) {
    Write-Host "`nModo DRY-RUN READ ONLY completado. Ningun dato fue modificado. Use -Ejecutar tras validar el inventario y las excepciones."
    return
  }

  Write-Host "`n2/3 Ejecutando limpieza controlada transaccional (sin tocar triggers WORM, catalogos ni existencias reales)..."
  $sqlLimpieza = @'
BEGIN;

CREATE TEMP TABLE _exps_prueba ON COMMIT DROP AS
SELECT e.expediente_id, e.codigo_expediente
  FROM sigd_tra.expediente e
 WHERE e.codigo_expediente ~ '^EXP-2026-';

-- Ajustar unicamente la fraccion de cantidad_reservada asociada estrictamente a _exps_prueba
CREATE TEMP TABLE _res_descontar ON COMMIT DROP AS
SELECT r.producto_id, SUM(r.cantidad_reservada) AS total_reservada
  FROM sigd_tra.reserva_disponibilidad r
 WHERE r.expediente_id IN (SELECT expediente_id FROM _exps_prueba)
   AND r.producto_id IS NOT NULL
   AND r.estado IN ('PENDIENTE_ACEPTACION_CIUDADANO', 'RESERVADA_PENDIENTE_PAGO', 'PAGADA_CONFIRMADA')
 GROUP BY r.producto_id;

UPDATE sigd_tra.inventario_producto p
   SET cantidad_reservada = GREATEST(0, p.cantidad_reservada - d.total_reservada),
       actualizado_en = now()
  FROM _res_descontar d
 WHERE p.producto_id = d.producto_id;

-- 1) Eliminacion fisica segura en tablas operativas NO-WORM vinculadas estrictamente a _exps_prueba
DELETE FROM sigd_tra.registro_entrega_devolucion
 WHERE expediente_id IN (SELECT expediente_id FROM _exps_prueba);
DELETE FROM sigd_tra.contrato_alquiler
 WHERE expediente_id IN (SELECT expediente_id FROM _exps_prueba);
DELETE FROM sigd_tra.oferta_disponibilidad_parcial
 WHERE expediente_id IN (SELECT expediente_id FROM _exps_prueba);
DELETE FROM sigd_tra.reserva_disponibilidad
 WHERE expediente_id IN (SELECT expediente_id FROM _exps_prueba);
DELETE FROM sigd_tra.disponibilidad_tramite
 WHERE expediente_id IN (SELECT expediente_id FROM _exps_prueba);
DELETE FROM sigd_tra.inventario_movimiento
 WHERE expediente_id IN (SELECT expediente_id FROM _exps_prueba);

-- Limpiar notificaciones de casilla y eventos de correo vinculados estrictamente a _exps_prueba o documentos 2099/EST-2026
DELETE FROM sigd_auth.notificacion_casilla
 WHERE cut IN (SELECT codigo_expediente FROM _exps_prueba)
    OR COALESCE(numero_documento, '') IN ('MEM-2099-DG-0001', 'INF-2099-DG-0001', 'CEST-2099-SEC-0002', 'CEST-2099-SEC-0003', 'CEST-2099-SEC-0004', 'EST-2026-0008');
DELETE FROM sigd_tra.notificacion_correo_evento_maestro
 WHERE expediente_id IN (SELECT expediente_id FROM _exps_prueba);
DELETE FROM sigd_tra.notificacion_correo_evento
 WHERE expediente_id IN (SELECT expediente_id FROM _exps_prueba);
DELETE FROM sigd_tra.fut_envio_correo
 WHERE expediente_id IN (SELECT expediente_id FROM _exps_prueba);

-- Limpiar registros academicos sinteticos de prueba (manteniendo tablas, estructura e historicos PAdES intactos)
DELETE FROM sigd_doc.certificado_estudios_superiores
 WHERE expediente_id IN (SELECT expediente_id FROM _exps_prueba)
   AND hash_pades IS NULL;
DELETE FROM sigd_doc.verificacion_academica_estudios
 WHERE expediente_id IN (SELECT expediente_id FROM _exps_prueba)
   AND NOT EXISTS (
     SELECT 1 FROM sigd_doc.certificado_estudios_superiores c
      WHERE c.verificacion_id = verificacion_academica_estudios.verificacion_id
   );
DELETE FROM sigd_doc.registro_estudios_superiores res
 WHERE (
         res.numero_documento_identidad IN ('79002035', '70000001', '70000002', '70000003', '70000004', '70000005')
      OR res.apellidos_nombres ~* '(estudiante demo|ciudadano demo|estudiante prueba|sintetic)'
   )
   AND NOT EXISTS (
     SELECT 1 FROM sigd_doc.verificacion_academica_estudios v
      WHERE v.registro_estudio_id = res.registro_estudio_id
   );

DELETE FROM sigd_doc.certificado_ingles
 WHERE expediente_id IN (SELECT expediente_id FROM _exps_prueba)
   AND hash_pades IS NULL;
DELETE FROM sigd_doc.documento_digitalizado_meta
 WHERE expediente_id IN (SELECT expediente_id FROM _exps_prueba);
DELETE FROM sigd_doc.verificacion_academica_ingles
 WHERE expediente_id IN (SELECT expediente_id FROM _exps_prueba)
   AND NOT EXISTS (
     SELECT 1 FROM sigd_doc.certificado_ingles ci
      WHERE ci.verificacion_id = verificacion_academica_ingles.verificacion_id
   );
DELETE FROM sigd_doc.registro_estudios_ingles rei
 WHERE rei.apellidos_nombres ~* '(estudiante demo|ciudadano demo|estudiante prueba|sintetic)'
   AND NOT EXISTS (
     SELECT 1 FROM sigd_doc.verificacion_academica_ingles vi
      WHERE vi.registro_estudio_id = rei.registro_estudio_id
   );

-- 2) Tratamiento WORM-compatible para registros historicos protegidos (NO desactiva triggers ni fuerza DELETE WORM)
UPDATE sigd_tra.asiento_registro
   SET anulado = TRUE,
       motivo_anulacion = 'TEST_CLEANUP'
 WHERE expediente_id IN (SELECT expediente_id FROM _exps_prueba)
   AND (anulado = FALSE OR COALESCE(motivo_anulacion, '') <> 'TEST_CLEANUP');

INSERT INTO sigd_doc.documento_institucional_evento
  (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
SELECT d.documento_id,
       'EXCLUIDO_BANDEJA_LIMPIEZA_ACADEMICA',
       d.estado,
       d.estado,
       json_build_object(
         'motivo', 'Limpieza controlada previa a sustentacion final; documento WORM conservado en respaldo/custodia.',
         'numeroOficial', d.numero_oficial,
         'fecha', now()
       )::text,
       COALESCE(
         (SELECT id_usuario FROM sigd_auth.cuenta_usuario WHERE LOWER(usuario) = 'admin' AND activo = TRUE LIMIT 1),
         d.creado_por
       )
  FROM sigd_doc.documento_institucional d
 WHERE (
         d.expediente_id IN (SELECT expediente_id FROM _exps_prueba)
      OR COALESCE(d.numero_oficial, '') IN ('MEM-2099-DG-0001', 'INF-2099-DG-0001', 'CEST-2099-SEC-0001', 'CEST-2099-SEC-0002', 'CEST-2099-SEC-0003', 'CEST-2099-SEC-0004', 'EST-2026-0008')
      OR COALESCE(d.numero_oficial, '') LIKE '%-2099-%'
      OR d.asunto LIKE 'PRUEBA TÉCNICA DE FIRMA DIGITAL%'
      OR d.asunto ILIKE '%DEMO%'
      OR d.asunto ILIKE '%PRUEBA-E2E%'
   )
   AND NOT EXISTS (
     SELECT 1 FROM sigd_doc.documento_institucional_evento e
      WHERE e.documento_id = d.documento_id
        AND e.tipo_evento = 'EXCLUIDO_BANDEJA_LIMPIEZA_ACADEMICA'
   );

-- 3) Desactivar unicamente cuentas ciudadanas sinteticas de demostracion (sin tocar cuentas institucionales ni admin)
UPDATE sigd_auth.cuenta_usuario u
   SET activo = FALSE
  FROM sigd_auth.persona p
  LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
 WHERE u.id_persona = p.id_persona
   AND u.activo = TRUE
   AND (
     LOWER(u.usuario) IN ('ciudadano', 'ciudadano.demo', 'ciudadano.dsi.demo', 'ciudadano.cont.demo', 'demo.ciudadano', 'externo.demo', 'estudiante.demo')
     OR LOWER(COALESCE(pn.nombre_completo, '')) ~ '(ciudadano demo|estudiante prueba|estudiante demo)'
   )
   AND NOT EXISTS (
     SELECT 1 FROM sigd_auth.vinculo_institucional vi
      WHERE vi.id_persona = u.id_persona AND vi.estado = 'ACTIVO'
   )
   AND NOT EXISTS (
     SELECT 1 FROM sigd_org.usuario_rol ur
      JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
     WHERE ur.id_usuario = u.id_usuario AND r.codigo <> 'CIUDADANO'
   );

-- 4) Registrar evento WORM append-only unicamente en ordenes de pago vinculadas estrictamente a _exps_prueba
INSERT INTO sigd_tes.historial (orden_id, actor_id, accion, motivo)
SELECT o.id,
       COALESCE(
         (SELECT id_usuario FROM sigd_auth.cuenta_usuario WHERE LOWER(usuario) = 'admin' AND activo = TRUE LIMIT 1),
         o.ciudadano_id
       ),
       'EXCLUIDO_BANDEJA_LIMPIEZA_ACADEMICA',
       'Limpieza controlada previa a sustentacion final; registro WORM conservado en auditoria financiera.'
  FROM sigd_tes.orden_pago o
 WHERE (
         EXISTS (SELECT 1 FROM sigd_tes.aplicacion_pago ap JOIN _exps_prueba ep ON ep.expediente_id = ap.expediente_id WHERE ap.orden_id = o.id)
      OR o.clave_solicitud IN (SELECT expediente_id FROM _exps_prueba)
   )
   AND NOT EXISTS (
     SELECT 1 FROM sigd_tes.historial h
      WHERE h.orden_id = o.id
        AND h.accion = 'EXCLUIDO_BANDEJA_LIMPIEZA_ACADEMICA'
   );

COMMIT;
'@
  Invoke-PsqlTimed -StepName "08_ejecucion_limpieza" -TimeoutSeconds 60 -SqlContent $sqlLimpieza | Out-Null

  Write-Host "`n3/3 Verificando integridad post-limpieza (READ ONLY)..."
  $sqlVerify = @'
SELECT 'tupa_vigente' AS control, COUNT(*)::text AS valor FROM sigd_doc.tipo_tramite_tupa WHERE vigente = TRUE
UNION ALL SELECT 'programas_vigentes', COUNT(*)::text FROM sigd_org.programa_estudio WHERE vigente = TRUE
UNION ALL SELECT 'expedientes_visibles_rutadoc', COUNT(*)::text FROM sigd_tra.expediente e
  WHERE NOT EXISTS (SELECT 1 FROM sigd_tra.asiento_registro a WHERE a.expediente_id = e.expediente_id AND a.anulado = TRUE AND a.motivo_anulacion = 'TEST_CLEANUP')
UNION ALL SELECT 'docs_visibles_bandeja_docucore', COUNT(*)::text FROM sigd_doc.documento_institucional d
  WHERE NOT EXISTS (SELECT 1 FROM sigd_doc.documento_institucional_evento ev WHERE ev.documento_id = d.documento_id AND ev.tipo_evento = 'EXCLUIDO_BANDEJA_LIMPIEZA_ACADEMICA')
UNION ALL SELECT 'reservas_activas', COUNT(*)::text FROM sigd_tra.reserva_disponibilidad WHERE estado IN ('PENDIENTE_ACEPTACION_CIUDADANO', 'RESERVADA_PENDIENTE_PAGO', 'PAGADA_CONFIRMADA', 'ENTREGADA')
UNION ALL SELECT 'historico_est_2026_0008_intacto', COUNT(*)::text FROM sigd_doc.certificado_estudios_superiores WHERE numero_certificado = 'EST-2026-0008' AND hash_pades IS NOT NULL;
'@
  Invoke-PsqlTimed -StepName "09_verificacion_post_limpieza" -ReadOnly -TimeoutSeconds 60 -SqlContent $sqlVerify | Out-Null
} finally {
  Clear-PgEnv
}
