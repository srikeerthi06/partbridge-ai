$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$RequiredFiles = @('.env', 'agents/partbridge_agents/.env', 'node_modules/.bin/vite', 'functions/node_modules/firebase-functions', 'agents/.venv/Scripts/python.exe')
foreach ($File in $RequiredFiles) {
    if (-not (Test-Path $File)) { throw "Missing $File. Run .\scripts\setup-windows.ps1 first." }
}

$WebEnv = Get-Content '.env' -Raw
if ($WebEnv -match 'your-web-api-key|your-sender-id|your-app-id') {
    throw 'Fill the Firebase web configuration values in .env before starting.'
}

$AgentEnv = Get-Content 'agents/partbridge_agents/.env' -Raw
if ($AgentEnv -match 'GOOGLE_GENAI_USE_VERTEXAI=0' -and $AgentEnv -match 'your-google-ai-studio-key') {
    throw 'Set GOOGLE_API_KEY in agents/partbridge_agents/.env before starting the live Gemini agent.'
}
if ($AgentEnv -match 'GOOGLE_GENAI_USE_VERTEXAI=1' -and ($AgentEnv -notmatch 'GOOGLE_CLOUD_PROJECT=\S+' -or $AgentEnv -notmatch 'GOOGLE_CLOUD_LOCATION=\S+')) {
    throw 'Set GOOGLE_CLOUD_PROJECT and GOOGLE_CLOUD_LOCATION for Vertex AI mode.'
}

$EscapedRoot = $Root.Replace("'", "''")
Start-Process powershell.exe -ArgumentList '-NoExit', '-Command', "Set-Location '$EscapedRoot'; firebase emulators:start"
Start-Sleep -Seconds 3
Start-Process powershell.exe -ArgumentList '-NoExit', '-Command', "Set-Location '$EscapedRoot'; npm run dev"
Start-Process powershell.exe -ArgumentList '-NoExit', '-Command', "Set-Location '$EscapedRoot'; `$env:FIREBASE_FUNCTIONS_EMULATOR='http://127.0.0.1:5001'; `$env:FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:9099'; `$env:FIREBASE_STORAGE_EMULATOR_HOST='127.0.0.1:9199'; .\agents\.venv\Scripts\Activate.ps1; uvicorn partbridge_agents.api:app --app-dir agents --host 127.0.0.1 --port 8081"

Write-Host 'Started Firebase emulators, Vite and the authenticated ADK API in separate terminals.' -ForegroundColor Green
Write-Host 'Website: http://localhost:5173 | Emulator UI: http://127.0.0.1:4000 | Agent API: http://127.0.0.1:8081/health' -ForegroundColor Cyan
