@echo off
rem Called by "claude auth login" through the BROWSER variable (see app/auto.py).
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0open_private.ps1" %1 %2
