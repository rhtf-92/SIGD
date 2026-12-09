$ErrorActionPreference = 'Stop'

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) {
  throw "No se encontró el compilador C# (.NET Framework 4.x) en $csc"
}

$source = Join-Path $PSScriptRoot 'ConectorDnieSuiza.cs'
$outDir = Join-Path $repoRoot 'backend\src\assets\downloads'
if (-not (Test-Path $outDir)) {
  New-Item -ItemType Directory -Path $outDir -Force | Out-Null
}
$outExe = Join-Path $outDir 'Conector-DNIe-Suiza.exe'

& $csc `
  /nologo `
  /target:winexe `
  /optimize+ `
  /platform:anycpu `
  /r:System.dll `
  /r:System.Core.dll `
  /r:System.Drawing.dll `
  /r:System.Windows.Forms.dll `
  /r:System.Security.dll `
  /r:System.Web.Extensions.dll `
  /out:$outExe `
  $source

if ($LASTEXITCODE -ne 0) {
  throw "La compilación de Conector-DNIe-Suiza.exe falló con código $LASTEXITCODE"
}

Get-Item $outExe | Select-Object FullName, Length, LastWriteTime | Format-Table -AutoSize
