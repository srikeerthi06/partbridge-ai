$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

function Require-Command([string]$Name, [string]$InstallHint) {
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        throw "$Name is required. $InstallHint"
    }
}

Require-Command 'node' 'Install Node.js 24.12 or newer.'
Require-Command 'npm' 'Install npm with Node.js.'
Require-Command 'py' 'Install Python 3.12 and the Windows Python launcher.'
Require-Command 'firebase' 'Install Firebase CLI: npm install -g firebase-tools.'
Require-Command 'java' 'Install Java 17 or newer for Firebase emulators.'

$NodeVersion = (& node -p 'process.versions.node').Trim()
$NodeParts = $NodeVersion.Split('.') | ForEach-Object { [int]$_ }
if ($NodeParts[0] -lt 24 -or ($NodeParts[0] -eq 24 -and $NodeParts[1] -lt 12)) {
    throw "Node.js $NodeVersion detected. PARTBRIDGE requires Node.js 24.12 or newer."
}

& py -3.12 --version
if ($LASTEXITCODE -ne 0) { throw 'Python 3.12 is required. Install Python 3.12 and retry.' }

if (-not (Test-Path '.env')) {
    Copy-Item '.env.example' '.env'
    Write-Host 'Created .env from .env.example. Add your Firebase web app configuration.' -ForegroundColor Yellow
}
if (-not (Test-Path 'agents/partbridge_agents/.env')) {
    Copy-Item 'agents/partbridge_agents/.env.example' 'agents/partbridge_agents/.env'
    Write-Host 'Created agent .env. Add GOOGLE_API_KEY locally; never commit this file.' -ForegroundColor Yellow
}

Write-Host 'Installing frontend dependencies...' -ForegroundColor Cyan
npm ci
if ($LASTEXITCODE -ne 0) { throw 'Frontend npm ci failed.' }

Write-Host 'Installing Cloud Functions dependencies...' -ForegroundColor Cyan
npm --prefix functions ci
if ($LASTEXITCODE -ne 0) { throw 'Functions npm ci failed.' }

if (-not (Test-Path 'agents/.venv/Scripts/python.exe')) {
    py -3.12 -m venv agents/.venv
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the Python virtual environment.' }
}

Write-Host 'Installing Python agent dependencies...' -ForegroundColor Cyan
& 'agents/.venv/Scripts/python.exe' -m pip install --upgrade pip
& 'agents/.venv/Scripts/python.exe' -m pip install -r agents/requirements-dev.txt
if ($LASTEXITCODE -ne 0) { throw 'Python dependency installation failed.' }

Write-Host ''
Write-Host 'Setup completed.' -ForegroundColor Green
Write-Host 'Next: fill .env and agents/partbridge_agents/.env, then run .\scripts\start-local.ps1.' -ForegroundColor Yellow
