@echo off
rem Double-cliquer : donne un lien https a envoyer. Il marche tant que cette fenetre reste ouverte.
rem Le tunnel passe par le service gratuit localhost.run, avec le ssh fourni par Windows.
curl.exe -s -o NUL http://localhost:5173/ || start "Serveur - laisser ouvert" powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serveur.ps1"
echo.
echo   Le lien a envoyer est l'adresse https://...lhr.life affichee ci-dessous.
echo   Fermez cette fenetre pour couper l'acces.
echo.
ssh -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes -R 80:127.0.0.1:5173 nokey@localhost.run
pause
