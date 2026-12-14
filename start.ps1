# Open the annotator in your browser. Keep this file ASCII-only.
#   .\start.ps1                       show the last deck
#   .\start.ps1 "D:\path\slides.pptx" open this deck
#   .\start.ps1 -Auto                run Claude Code in the background for every submission
param([string]$Deck = '', [switch]$Auto)
$ErrorActionPreference = 'Stop'
if ($Deck) { $Deck = (Resolve-Path -LiteralPath $Deck).Path }
Set-Location $PSScriptRoot
$python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (-not (Test-Path $python)) { throw 'Not installed yet. Run setup.ps1 first.' }
$serverArgs = @('-X', 'utf8', '-m', 'app.server', '--browser')
if ($Deck) { $serverArgs += '--deck', $Deck }
if ($Auto) { $serverArgs += '--auto' }
& $python @serverArgs
