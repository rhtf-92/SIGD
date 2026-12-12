<#
.SYNOPSIS
    Instalador / actualizador de SIGD Signer v2.0.0-multi-dnie para Windows 10 y 11 (sin permisos de administrador).
    Publica sigd-signer.exe, copia allowed-servers.json (incluyendo https://sigd-renato.onrender.com)
    y registra el protocolo bajo demanda sigd-signer:// en HKCU\Software\Classes\sigd-signer.
#>
param(
    [string]$DominioHostingHttps = "https://sigd-renato.onrender.com"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$CliProject = Join-Path $RepoRoot "src\SigdSigner.Cli\SigdSigner.Cli.csproj"
$DefaultConfigSrc = Join-Path $RepoRoot "config\allowed-servers.json"
$InstallDir = Join-Path $env:LOCALAPPDATA "SIGD\SigdSigner"

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " INSTALACION / ACTUALIZACION DE SIGD SIGNER v2.0.0-multi-dnie" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

Write-Host "[1/3] Publicando SIGD Signer en $InstallDir ..."
dotnet publish $CliProject -c Release -o $InstallDir --nologo
if ($LASTEXITCODE -ne 0) { throw "Fallo al publicar SIGD Signer. Verifique que .NET 10 SDK este instalado." }

$ConfigPath = Join-Path $InstallDir "allowed-servers.json"
if ((Test-Path $DefaultConfigSrc) -and -not (Test-Path $ConfigPath)) {
    Copy-Item -Path $DefaultConfigSrc -Destination $ConfigPath -Force
}

if ((Test-Path $ConfigPath) -and $DominioHostingHttps -and $DominioHostingHttps.StartsWith("https://")) {
    $cfg = Get-Content $ConfigPath -Raw | ConvertFrom-Json
    $origins = [System.Collections.Generic.List[string]]::new()
    foreach ($o in $cfg.allowedOrigins) { $origins.Add($o) }
    $norm = $DominioHostingHttps.TrimEnd("/")
    if (-not $origins.Contains($norm)) { $origins.Add($norm) }
    $cfg.allowedOrigins = $origins
    $cfg | ConvertTo-Json -Depth 4 | Set-Content -Path $ConfigPath -Encoding UTF8
    Write-Host "[2/3] Origen autorizado verificado en allowed-servers.json: $norm"
} else {
    Write-Host "[2/3] Configuracion de servidores autorizados en $ConfigPath"
}

$ExePath = Join-Path $InstallDir "sigd-signer.exe"
if (-not (Test-Path $ExePath)) {
    throw "No se encontro el ejecutable publicado en $ExePath"
}

$RegBase = "HKCU:\Software\Classes\sigd-signer"

Write-Host "[3/3] Registrando protocolo sigd-signer:// para el usuario actual (HKCU) ..."
New-Item -Path $RegBase -Force | Out-Null
Set-ItemProperty -Path $RegBase -Name "(Default)" -Value "URL:SIGD Signer Protocol"
Set-ItemProperty -Path $RegBase -Name "URL Protocol" -Value ""

$IconKey = Join-Path $RegBase "DefaultIcon"
New-Item -Path $IconKey -Force | Out-Null
Set-ItemProperty -Path $IconKey -Name "(Default)" -Value "`"$ExePath`",0"

$CmdKey = Join-Path $RegBase "shell\open\command"
New-Item -Path $CmdKey -Force | Out-Null
Set-ItemProperty -Path $CmdKey -Name "(Default)" -Value "`"$ExePath`" handle-uri `"%1`""

Write-Host ""
Write-Host "INSTALACION COMPLETADA CORRECTAMENTE (SIGD Signer v2.0.0-multi-dnie)." -ForegroundColor Green
Write-Host "Ejecutable instalado: $ExePath"
Write-Host "Para comprobar lector y tarjeta sin pedir PIN: `"$ExePath`" detect-multi"
Write-Host "Ya puede hacer clic en 'Firmar con DNIe' desde SIGD web sin usar consola."
