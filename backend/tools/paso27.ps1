$o = "$env:USERPROFILE\Desktop\paso27.txt"
$plain = $env:PW_EST
& {
"=== LOGIN ==="
$tok = $null
foreach ($campo in 'password','contrasena','clave') {
  $b = @{ identificador = 'estudiante' }; $b[$campo] = $plain
  try { $r = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/v1/auth/login -ContentType 'application/json' -Body ($b | ConvertTo-Json); "LOGIN OK (campo: $campo)"; $tok = $r.accessToken; break }
  catch { "FALLO con $campo -> HTTP " + [int]$_.Exception.Response.StatusCode + " " + $_.ErrorDetails.Message }
}
if ($tok) {
  "Token empieza con: " + $tok.Substring(0,3)
  $h = @{ Authorization = "Bearer $tok" }
  "=== /auth/me ==="
  $me = $null
  try { $me = Invoke-RestMethod http://localhost:3000/api/v1/auth/me -Headers $h; "idPersona: " + $me.idPersona + " | rol: " + $me.rol } catch { "ME FALLO: HTTP " + [int]$_.Exception.Response.StatusCode }
  "=== FLUJO COMPLETO COMO LA PANTALLA ==="
  $txt = "%PDF-1.4`n1 0 obj<<>>endobj`ntrailer<<>>`n%PRUEBA07 " + (Get-Date).Ticks + "`n%%EOF"
  $tmp = Join-Path $env:TEMP "prueba07.pdf"
  [IO.File]::WriteAllBytes($tmp, [Text.Encoding]::ASCII.GetBytes($txt))
  $sha = (Get-FileHash $tmp -Algorithm SHA256).Hash.ToLower()
  $size = (Get-Item $tmp).Length
  try {
    $pre = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/v1/storage/presigned-url -Headers $h -ContentType 'application/json' -Body (@{ nombreArchivo='prueba07.pdf'; tamanoBytes=$size; mimeType='application/pdf'; sha256Hash=$sha } | ConvertTo-Json)
    "1) presigned OK: " + $pre.s3Key
    $hu = @{ Authorization = "Bearer $tok"; 'X-SHA256' = $sha }
    $up = Invoke-RestMethod -Method Put -Uri ("http://localhost:3000/api/v1/storage/upload-binario?s3Key=" + [uri]::EscapeDataString($pre.s3Key)) -Headers $hu -ContentType 'application/pdf' -InFile $tmp
    "2) upload OK: confirmado=" + $up.confirmado
    $tipo = @((Invoke-RestMethod http://localhost:3000/api/v1/tramites/tipos))[0].id
    $cuerpo = @{ asunto='PRUEBA 07 flujo completo con login real'; idTipoTramiteTupa=$tipo; idPersona=$me.idPersona; nombreSolicitante='Estudiante Prueba'; correo=$me.correo; totalFolios=1; documentos=@(@{ nombreArchivo='prueba07.pdf'; contentType='application/pdf'; tamanoBytes=[int]$size; hashSha256=$sha; storagePath=$pre.s3Key }) } | ConvertTo-Json -Depth 5
    $rad = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/v1/tramites/radicacion-virtual -Headers $h -ContentType 'application/json' -Body $cuerpo
    "3) RADICADO CUT: " + $rad.cut
  } catch { "FALLO en el flujo: HTTP " + [int]$_.Exception.Response.StatusCode + " " + $_.ErrorDetails.Message }
}
"=== ULTIMOS TRAMITES ==="
docker exec sigd_postgres psql -U postgres -d sigd_prueba -c "SELECT codigo_tramite, estado, left(asunto,40) AS asunto FROM sigd_tra.tramite ORDER BY creado_en DESC LIMIT 3;"
} *> $o
