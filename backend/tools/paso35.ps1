$o = "$env:USERPROFILE\Desktop\paso35.txt"
$plain = $env:PW_MP
& {
$id = (docker exec sigd_postgres psql -U postgres -d sigd_prueba -t -A -c "SELECT expediente_id FROM sigd_tra.expediente WHERE codigo_expediente='EXP-2026-000016';").Trim()
"Expediente 16 id: $id"
$tok = $null
try { $r = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/v1/auth/login -ContentType 'application/json' -Body (@{ identificador='mesapartes'; password=$plain } | ConvertTo-Json); $tok = $r.accessToken; "LOGIN OK" } catch { "LOGIN FALLO HTTP " + [int]$_.Exception.Response.StatusCode }
if ($tok) {
  $h = @{ Authorization = "Bearer $tok" }
  "=== RECEPCIONAR ==="
  try { Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/v1/expedientes/$id/recepcionar" -Headers $h | ConvertTo-Json } catch { "HTTP " + [int]$_.Exception.Response.StatusCode + " " + $_.ErrorDetails.Message }
}
"=== MOVIMIENTOS DEL EXPEDIENTE ==="
docker exec sigd_postgres psql -U postgres -d sigd_prueba -c "SELECT estado_anterior, evento, estado_nuevo FROM sigd_rut.movimiento_tramite WHERE expediente_id='$id';" -c "SELECT * FROM sigd_rut.estado_actual_expediente WHERE expediente_id='$id';"
"=== RUTAS DE DERIVACION ==="
Get-Content .\src\domains\rutadoc\derivaciones.controller.ts | Select-String -Pattern "router\.(post|put|get)\(" | ForEach-Object { "$($_.LineNumber): $($_.Line.Trim())" }
"=== QUIEN USA INICIAR_CALIFICACION ==="
Get-ChildItem .\src,..\frontend\src -Recurse -Include *.ts,*.tsx | Select-String -Pattern "INICIAR_CALIFICACION|iniciar-calificacion|calificar" | Select-Object -First 12 | ForEach-Object { "$($_.Path.Replace($PWD.Path,'')):$($_.LineNumber): $($_.Line.Trim())" }
} *> $o
