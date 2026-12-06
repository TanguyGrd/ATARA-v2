@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 22 ou plus est requis : https://nodejs.org/
  pause
  exit /b 1
)
echo ATARA LAB - DEMONSTRATION UNIQUEMENT
echo Aucun paiement reel, aucune connexion blockchain.
echo Ouvrez ensuite http://127.0.0.1:4173 dans votre navigateur.
echo Le code proprietaire apparaitra dans cette fenetre.
node server.mjs
pause
