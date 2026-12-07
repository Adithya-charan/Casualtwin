# One-time setup on a fresh Windows machine. Needs Python 3.11+ and Node 20+ (Node 22 recommended).
# Installs only the REQUIRED parts. The optional local language model is not installed or downloaded.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)
python -m venv .venv
.venv\Scripts\python -m pip install --upgrade pip
.venv\Scripts\python -m pip install -e ".[dev,api,discovery]"
Push-Location frontend
npm install
Pop-Location
Write-Host "Setup complete. Start everything with: powershell -File scripts\run.ps1"
