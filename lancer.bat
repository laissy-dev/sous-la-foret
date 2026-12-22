@echo off
rem Double-cliquer : lance le serveur local et ouvre la page.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serveur.ps1" -Ouvrir
pause
