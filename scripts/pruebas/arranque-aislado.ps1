# Ejecuta el bloque REAL de coordinación con adaptadores locales sin puertos ni servicios.
$ErrorActionPreference='Stop'
$repo=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$backend=Join-Path $repo 'backend'; $frontend=Join-Path $repo 'frontend'
. (Join-Path $repo 'scripts/procesos-sigd.ps1')
$tokens=$null; $errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $repo 'scripts/iniciar-sigd-local.ps1'),[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Error de sintaxis en el lanzador.'}
$main=@($ast.EndBlock.Statements | Where-Object {$_ -is [System.Management.Automation.Language.TryStatementAst]})[-1].Extent.Text
$realStop=(Get-Command Stop-SigdOwned).ScriptBlock
$realGetServer=(Get-Command Get-SigdServer).ScriptBlock
$assertions=0
function Assert($Condition,[string]$Message){if(-not $Condition){throw $Message};$script:assertions++}
function Get-Command {param($Name) @{Source='Invoke-TestNode'}}
function Enter-SigdLock {return 'mutex-aislado'}
function Exit-SigdLock {param($Mutex) $script:released++}
function Invoke-SigdDocker {param($DockerArguments)
    $script:dockerCalls+=,$DockerArguments
    if($script:dockerDown){throw 'Docker no accesible'}
    if($DockerArguments[0] -eq 'volume'){return (@{Name=$DockerArguments[2];Labels=@{'com.docker.compose.project'='sigd-integrado'}} | ConvertTo-Json -Depth 4)}
    return 'ok'
}
function Get-SigdContainer {param($spec) return @{Id=$spec.Name;State=@{Status='running';Health=@{Status='healthy'}}}}
function Get-SigdRuntime {return $repo}
function Read-SigdState {return $null}
function Write-SigdState {param($State) $script:writes++}
function Get-SigdServer {param($Port,$Directory,$Marker)
    $name=if($Port -eq 3008){'backend'}else{'frontend'}
    return $script:servers[$name]
}
function New-TestServer($Name) {return [pscustomobject]@{pid=$(if($Name -eq 'backend'){70001}else{70002});createdUtc='fixture';port=$(if($Name -eq 'backend'){3008}else{5178});owned=$false;manager=$null;demoOmitirPago='true'}}
function Invoke-TestNode {
    if($args[0] -eq '--version'){return 'v24.19.0'}
    $global:LASTEXITCODE=0
    if($args -contains '--check'){return}
    $name=if($args -contains '--backend'){'backend'}else{'frontend'}
    $script:started+=,$name
    if(-not $script:failStart){$script:servers[$name]=New-TestServer $name}
}
function Get-Content {param($LiteralPath,[switch]$Raw)
    if($LiteralPath -like '*pending-launch.json') {return (@{root=$repo;nonce=$env:SIGD_START_ID;managers=@(@{component=$script:started[-1];pid=71000;log='fixture.log'})}|ConvertTo-Json -Depth 5)}
    return Microsoft.PowerShell.Management\Get-Content -LiteralPath $LiteralPath -Raw
}
function Get-CimInstance {param($ClassName,$Filter,$ErrorAction) return @{CreationDate=[DateTime]::UtcNow}}
function Test-SigdManager {$script:managerChecks++;return (-not $script:failStart -or $script:managerChecks -eq 1)}
function Test-SigdDescendant {return $true}
function Test-SigdHttp {return $true}
function Invoke-RestMethod {return @{servicio='SIGD Backend';estado='UP'}}
function Invoke-WebRequest {return @{Content='http://127.0.0.1:3008'}}
function Open-SigdBrowser {$script:browser++}
function Write-Host { $script:messages+=($args -join ' ') }
function Write-Warning { $script:messages+=($args -join ' ') }
function Stop-SigdOwned {param($State,$Repo) $script:cleaned+=@($State.backend,$State.frontend)|Where-Object {$_ -and $_.owned}}
foreach($scenario in @('docker-down','backend-missing','frontend-missing','both-missing','all-existing','start-failure')) {
    $dockerDown=$scenario -eq 'docker-down';$failStart=$scenario -eq 'start-failure'
    $dockerCalls=@();$started=@();$cleaned=@();$messages=@();$writes=0;$browser=0;$released=0;$managerChecks=0;$exitCode=0;$startedHere=@();$state=$null;$coordinator=$null;$requestedAt=[DateTime]::UtcNow
    $servers=@{backend=(New-TestServer 'backend');frontend=(New-TestServer 'frontend')}
    if($scenario -in @('backend-missing','both-missing','start-failure')){$servers.backend=$null}
    if($scenario -in @('frontend-missing','both-missing')){$servers.frontend=$null}
    Invoke-Expression $main
    Assert ($released -eq 1) "$scenario : mutex sin liberar"
    if($dockerDown) {
        Assert ($exitCode -eq 1) 'Docker ausente debe fallar'
        Assert ($started.Count -eq 0 -and $browser -eq 0 -and $writes -eq 0) 'Docker ausente tuvo efectos de arranque'
        Assert (($messages -join ' ') -match 'Abre Docker Desktop manualmente') 'Mensaje de Docker incorrecto'
        Assert ($dockerCalls.Count -eq 1) 'Se intento usar infraestructura despues del fallo Docker'
    } elseif($failStart) {
        Assert ($exitCode -eq 1) 'El fallo de inicio no se propago'
        Assert ($cleaned.Count -eq 1) 'No se limpio el supervisor propio del inicio fallido'
        Assert ($browser -eq 0 -and -not ($cleaned | Where-Object port -eq 5178)) 'El fallo afecto el servidor preexistente'
    } else {
        Assert ($exitCode -eq 0) "$scenario fallo: $messages"
        $expected=switch($scenario){'backend-missing'{@('backend')};'frontend-missing'{@('frontend')};'both-missing'{@('backend','frontend')};default{@()}}
        Assert (($started -join ',') -eq ($expected -join ',')) "$scenario inicio componentes no esperados"
        Assert ($browser -eq 1) "$scenario no abrio una sola interfaz"
    }
}
# Probar las barreras REALES de parada sin que taskkill pueda alcanzar Windows.
function taskkill.exe {$script:kills++;$global:LASTEXITCODE=0}
function Test-SigdManager {return $script:validManager}
function Test-SigdDescendant {return $script:validDescendant}
function Get-NetTCPConnection {return @([pscustomobject]@{OwningProcess=70001;LocalPort=3008;LocalAddress='127.0.0.1'})}
$kills=0;$validManager=$false;$validDescendant=$true
$state=[pscustomobject]@{version=2;root=$repo;backend=[pscustomobject]@{owned=$false;manager=$null};frontend=$null}
& $realStop $state $repo
Assert ($kills -eq 0) 'Se intento detener un servidor reutilizado'
$state.backend.owned=$true;$state.backend.manager=@{pid=71000}
$rejected=$false;try{& $realStop $state $repo}catch{$rejected=$true}
Assert ($rejected -and $kills -eq 0) 'PID obsoleto aceptado para parada'
$validManager=$true;$validDescendant=$false
$rejected=$false;try{& $realStop $state $repo}catch{$rejected=$true}
Assert ($rejected -and $kills -eq 0) 'Listener ajeno aceptado para parada'
$validDescendant=$true
& $realStop $state $repo
Assert ($kills -eq 1 -and -not $state.backend.owned) 'No se cerro exclusivamente el arbol propio verificado'
# Barrera de identidad real: un proceso desconocido en el puerto nunca se reutiliza.
function Get-CimInstance {return @{Name='node.exe';CommandLine='C:\otro-proyecto\server.ts'}}
$rejected=$false;try{& $realGetServer 3008 $backend 'server.ts'}catch{$rejected=$true}
Assert $rejected 'Se acepto un servidor ajeno'
[Console]::WriteLine("APROBADO: $assertions aserciones aisladas; Docker ausente, recuperacion parcial/total, fallo, parada propia y rechazo de procesos ajenos.")
