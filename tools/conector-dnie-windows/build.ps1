$ErrorActionPreference = 'Stop'

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$sourcePath = Join-Path $PSScriptRoot 'ConectorDnieSuiza.cs'
$outDir = Join-Path $repoRoot 'backend\src\assets\downloads'
if (-not (Test-Path $outDir)) {
  New-Item -ItemType Directory -Path $outDir -Force | Out-Null
}

$legacyExe = Join-Path $outDir 'Conector-DNIe-Suiza.exe'
if (Test-Path $legacyExe) {
  Remove-Item -Force $legacyExe
}

$csSource = [System.IO.File]::ReadAllText($sourcePath, [System.Text.Encoding]::UTF8)

$launcherLines = @(
  '@echo off',
  'setlocal',
  'set "SIGD_SCRIPT=%~f0"',
  'start "" /min powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -STA -Command "$p=$env:SIGD_SCRIPT; $raw=[System.IO.File]::ReadAllText($p,[System.Text.Encoding]::UTF8); $m=''###SIGD_''+''CSHARP_START###''; $i=$raw.LastIndexOf($m); $src=$raw.Substring($i+$m.Length).Trim(); Add-Type -TypeDefinition $src -ReferencedAssemblies @(''System.dll'',''System.Core.dll'',''System.Drawing.dll'',''System.Windows.Forms.dll'',''System.Security.dll'',''System.Web.Extensions.dll''); [SigdConectorDnie.Program]::RunFromHost($p)"',
  'exit /b 0',
  '###SIGD_CSHARP_START###'
) -join "`r`n"

$normalizedCs = ($csSource -replace "`r?`n", "`r`n")
$finalContent = $launcherLines + "`r`n" + $normalizedCs

$outCmd = Join-Path $outDir 'Conector-DNIe-Suiza.cmd'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($outCmd, $finalContent, $utf8NoBom)

Get-Item $outCmd | Select-Object FullName, Length, LastWriteTime | Format-Table -AutoSize
