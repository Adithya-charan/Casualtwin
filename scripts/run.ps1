# Starts the backend (:8000) and the dashboard (:5173) from a finished setup. Ctrl+C stops both.
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$api = Start-Process -PassThru -NoNewWindow -WorkingDirectory "$root\backend" `
  -FilePath "$root\.venv\Scripts\python.exe" -ArgumentList "-m","uvicorn","causaltwin.api.main:app","--host","127.0.0.1","--port","8000"
try {
  Write-Host "Backend training the twin (about 15-60 s). Dashboard: http://localhost:5173/app/overview"
  Set-Location "$root\frontend"
  npm run dev
} finally {
  if (-not $api.HasExited) { Stop-Process -Id $api.Id -Force }
}
