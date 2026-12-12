<#
.SYNOPSIS
    Desinstalador limpio de SIGD Signer para el usuario actual en Windows 11.
    Elimina el registro HKCU\Software\Classes\sigd-signer y la carpeta local %LOCALAPPDATA%\SIGD\SigdSigner.
#>
$ErrorActionPreference = "Stop"
$InstallDir = Join-Path $env:LOCALAPPDATA "SIGD\SigdSigner"
$RegBase = "HKCU:\Software\Classes\sigd-signer"

Write-Host "============================================================" -ForegroundColor Yellow
Write-Host " DESINSTALACION DE SIGD SIGNER" -ForegroundColor Yellow
Write-Host "============================================================" -ForegroundColor Yellow

if (Test-Path $RegBase) {
    Remove-Item -Path $RegBase -Recurse -Force
    Write-Host "[1/2] Protocolo sigd-signer:// eliminado de HKCU."
} else {
    Write-Host "[1/2] El protocolo sigd-signer:// no estaba registrado en HKCU."
}

if (Test-Path $InstallDir) {
    Remove-Item -Path $InstallDir -Recurse -Force
    Write-Host "[2/2] Archivos eliminados de $InstallDir."
} else {
    Write-Host "[2/2] Carpeta $InstallDir no encontrada."
}

Write-Host "DESINSTALACION COMPLETADA." -ForegroundColor Green
