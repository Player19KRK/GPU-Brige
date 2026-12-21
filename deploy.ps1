# Windows host/client bootstrap. No execution-policy or firewall changes.
[CmdletBinding()]
param(
    [ValidateSet('Local','Host','Client')][string]$Role = 'Local',
    [switch]$InstallMissing,
    [switch]$InstallComfy,
    [switch]$Start,
    [string]$Peer,
    [int]$ComfyPort
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$env:PYTHONUTF8 = '1'
function Install-BrigeDependency([string]$Id) {
    if (-not (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
        throw "Install Windows App Installer first, or install $Id manually."
    }
    Write-Host "Installing $Id via WinGet"
    & winget.exe install --exact --id $Id --source winget
    if ($LASTEXITCODE -ne 0) { throw "WinGet failed for $Id. Reopen the terminal and retry after installation." }
    $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' +
                [Environment]::GetEnvironmentVariable('Path','User') + ';' + $env:Path
}
function Require-BrigeTool([string]$Binary, [string]$Id) {
    if (Get-Command $Binary -ErrorAction SilentlyContinue) { return }
    if (!$InstallMissing) { throw "Missing $Binary. Install $Id or add -InstallMissing." }
    Install-BrigeDependency $Id
}
$python = Get-Command python.exe -ErrorAction SilentlyContinue
if (!$python -or $python.Source -like '*\Microsoft\WindowsApps\python.exe') {
    if (!$InstallMissing) { throw 'Install Python 3.10+ or add -InstallMissing.' }
    Install-BrigeDependency 'Python.Python.3.12'
}
& python.exe -c "import sys; sys.exit(sys.version_info < (3,10))"
if ($LASTEXITCODE -ne 0) { throw 'Python 3.10+ required.' }
function Invoke-BrigeStep {
    & python.exe bridge.py @args
    if ($LASTEXITCODE -ne 0) { throw "Step failed: $($args[0]). Resolve the message above and retry." }
}
if ($Role -ne 'Local') {
    if (!$env:NETBIRD_EXE -and !(Test-Path "$env:ProgramFiles\NetBird\netbird.exe")) {
        Require-BrigeTool netbird.exe Netbird.Netbird
    }
    Write-Host '[Network] Sign in through the browser if prompted.'
    Invoke-BrigeStep network
}
if ($Role -eq 'Client') {
    if ($Peer) { Invoke-BrigeStep client --peer $Peer } else { Invoke-BrigeStep client }
    return
}
Require-BrigeTool node.exe OpenJS.NodeJS.LTS
Require-BrigeTool ffmpeg.exe Gyan.FFmpeg
if ($InstallComfy) {
    Install-BrigeDependency 'Comfy.ComfyUI-Desktop'
    Write-Host 'Finish the Comfy Desktop wizard on the GPU computer, then start ComfyUI.'
}
$options = @('setup')
if ($Role -eq 'Host') { $options += '--netbird' }
if ($ComfyPort) { $options += @('--comfy-port', "$ComfyPort") }
Invoke-BrigeStep @options
& python.exe bridge.py doctor
if ($LASTEXITCODE -eq 2) {
    Write-Warning 'Setup needs attention. Follow the checks above or open the pairing guide.'
} elseif ($LASTEXITCODE -ne 0) { throw 'Doctor failed.' }
if ($Start) { Invoke-BrigeStep serve } else { Write-Host 'Next: python bridge.py serve' }
