param([switch]$Child, [string]$Name, [string]$Runtime)
$ErrorActionPreference='Stop'
$repo=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
. (Join-Path $repo 'scripts/procesos-sigd.ps1')
if($Child) {
    $mutex=Enter-SigdLock $Name $Runtime
    # Solo este coordinador de prueba abandona su mutex. No es un servidor.
    Start-Sleep -Seconds 2
    [Environment]::Exit(0)
}
$name='Local\SIGD-PRUEBA-'+[guid]::NewGuid().ToString('N')
$runtime=Join-Path $repo ('scratch/evidencias-arranque-unificado/bloqueo-'+[guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $runtime
# Mantener un handle abierto permite comprobar AbandonedMutexException tras salir el hijo.
$handle=New-Object System.Threading.Mutex($false,$name)
$childProcess=$null;$mutex=$null
try {
    $arguments='-NoProfile -ExecutionPolicy Bypass -File "'+$PSCommandPath+'" -Child -Name "'+$name+'" -Runtime "'+$runtime+'"'
    $childProcess=Start-Process powershell.exe -ArgumentList $arguments -WindowStyle Hidden -PassThru
    $owner=Join-Path $runtime 'startup-owner.json'
    $deadline=[DateTime]::UtcNow.AddSeconds(10)
    while(-not (Test-Path -LiteralPath $owner)) {
        if($childProcess.HasExited -or [DateTime]::UtcNow -gt $deadline){throw 'El coordinador aislado no obtuvo el bloqueo.'}
        Start-Sleep -Milliseconds 50
    }
    $before=Get-Content -LiteralPath $owner -Raw | ConvertFrom-Json
    if($before.pid -ne $childProcess.Id){throw 'Propietario incorrecto.'}
    $mutex=Enter-SigdLock $name $runtime
    $childProcess.WaitForExit()
    $after=Get-Content -LiteralPath $owner -Raw | ConvertFrom-Json
    if($after.pid -ne $PID){throw 'No se recupero el bloqueo abandonado.'}
    Exit-SigdLock $mutex; $mutex=$null
    if(Test-Path -LiteralPath $owner){throw 'No se limpio el registro del propietario.'}
    Write-Output 'APROBADO: mutex Windows, propietario real, espera mientras sigue activo, recuperacion tras salida y liberacion segura.'
} finally {
    if($mutex){Exit-SigdLock $mutex}
    $handle.Dispose()
    if($childProcess){$childProcess.Dispose()}
}
