$o = "$env:USERPROFILE\Desktop\paso18.txt"
$plain = $env:PW_MP
& {
"=== LOGIN mesapartes ==="
$tok = $null
try { $r = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/v1/auth/login -ContentType 'application/json' -Body (@{ identificador='mesapartes'; password=$plain } | ConvertTo-Json); "LOGIN OK"; $tok = $r.accessToken } catch { "LOGIN FALLO HTTP " + [int]$_.Exception.Response.StatusCode }
if ($tok) {
  $h = @{ Authorization = "Bearer $tok" }
  foreach ($ruta in '/api/v1/expedientes','/api/v1/expedientes/indicadores') {
    "--- GET $ruta ---"
    try { $x = Invoke-RestMethod ("http://localhost:3000" + $ruta) -Headers $h; $j = $x | ConvertTo-Json -Depth 3; $j.Substring(0,[Math]::Min(1200,$j.Length)) } catch { "HTTP " + [int]$_.Exception.Response.StatusCode + " " + $_.ErrorDetails.Message }
  }
}
"=== LOGS DEL BACKEND ==="
docker logs sigd_backend --tail 300 2>&1 | Select-String -Pattern "ERROR|expedientes" | Select-Object -Last 12 | ForEach-Object { $_.Line }
"=== FRONTEND: llamadas de la bandeja ==="
Get-ChildItem ..\frontend\src -Recurse -Include *.ts,*.tsx | Select-String -Pattern "api/v1/expedientes|/expedientes\?" | Select-Object -First 10 | ForEach-Object { "$($_.Path.Replace((Resolve-Path ..\frontend\src).Path,'')):$($_.LineNumber): $($_.Line.Trim())" }
"=== BACKEND: consultas de rutadoc ==="
Get-ChildItem .\src\domains\rutadoc -Recurse -Include *.ts | Select-String -Pattern "FROM\s+sigd_|JOIN\s+sigd_" | Select-Object -First 25 | ForEach-Object { "$($_.Path.Replace($PWD.Path,'')):$($_.LineNumber): $($_.Line.Trim())" }
} *> $o
