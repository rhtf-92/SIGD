$o = "$env:USERPROFILE\Desktop\paso36.txt"
& {
  $r = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/v1/auth/login -ContentType 'application/json' -Body (@{ identificador='mesapartes'; password=$env:PW_MP } | ConvertTo-Json)
  "=== CLAIMS DEL TOKEN ==="
  $p = $r.accessToken.Split('.')[1].Replace('-','+').Replace('_','/')
  while ($p.Length % 4) { $p += '=' }
  [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p))
  "=== RESPUESTA LOGIN (sin token) ==="
  $r | Select-Object * -ExcludeProperty accessToken,refreshToken | ConvertTo-Json -Depth 5
  "=== DONDE NACE EL MENSAJE ==="
  Get-ChildItem .\src -Recurse -Include *.ts | Select-String -Pattern "identificador UUID" | ForEach-Object { "$($_.Path.Replace($PWD.Path,'')):$($_.LineNumber): $($_.Line.Trim())" }
  "=== HANDLER RECEPCIONAR (50-80) ==="
  Get-Content .\src\domains\rutadoc\derivaciones.controller.ts | Select-Object -Skip 49 -First 32
  "=== BD: id del usuario ==="
  docker exec sigd_postgres psql -U postgres -d sigd_prueba -c "SELECT id_usuario, usuario FROM sigd_auth.cuenta_usuario WHERE usuario='mesapartes';"
} *> $o
