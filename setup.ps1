# Slide annotator setup. Keep this file ASCII-only (Windows PowerShell 5.1 encoding).
#   .\setup.ps1                                    asks which optional modules to install
#   .\setup.ps1 -Voice breeze -Punctuation yes     no questions
#   .\setup.ps1 -Voice none -Punctuation no        core only (smallest install)
#   .\setup.ps1 -Voice remote -VoiceUrl URL -VoiceModel qwen
#                                                  use a shared speech server (see server/asr);
#                                                  asks for the key, or reads it from
#                                                  $env:SLIDE_ANNOTATOR_VOICE_KEY
param(
    [ValidateSet('breeze', 'turbo', 'small', 'remote', 'none', '')] [string]$Voice = '',
    [ValidateSet('yes', 'no', '')] [string]$Punctuation = '',
    [string]$VoiceUrl = '',
    [ValidateSet('qwen', 'breeze', '')] [string]$VoiceModel = ''
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$env:PYTHONUTF8 = '1'
$venvPython = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'

if (-not (Test-Path $venvPython)) {
    if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
        throw 'Python 3.10 - 3.12 is required: https://www.python.org/downloads/'
    }
    python -c "import sys; sys.exit(0 if (3, 10) <= sys.version_info[:2] <= (3, 13) else 1)"
    if ($LASTEXITCODE -ne 0) { throw 'Python 3.10 - 3.13 is required (3.10 - 3.12 recommended).' }
    Write-Host 'Creating virtual environment (.venv)...'
    python -m venv .venv
}

if (-not (Test-Path 'Registry::HKEY_CLASSES_ROOT\PowerPoint.Application')) {
    Write-Warning 'Microsoft PowerPoint was not found. The slide annotator needs it to render slides.'
}

& $venvPython -m pip install --quiet -r requirements\core.txt
if ($LASTEXITCODE -ne 0) { throw 'Installing core packages failed.' }

$wizardArgs = @()
if ($Voice) { $wizardArgs += '--voice', $Voice }
if ($Punctuation) { $wizardArgs += '--punctuation', $Punctuation }
if ($VoiceUrl) { $wizardArgs += '--voice-url', $VoiceUrl }
if ($VoiceModel) { $wizardArgs += '--voice-model', $VoiceModel }
& $venvPython -m app.setup_wizard @wizardArgs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host 'To change the modules, run setup.ps1 again.'
