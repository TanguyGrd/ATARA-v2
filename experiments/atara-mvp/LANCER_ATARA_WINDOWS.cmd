@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 22 ou plus est requis : https://nodejs.org/
  pause
  exit /b 1
)
if not exist node_modules\viem (
  echo Installation du module de verification cryptographique viem...
  call npm install --ignore-scripts --no-audit --no-fund
  if errorlevel 1 (
    echo Installation echouee : verifiez la connexion internet.
    pause
    exit /b 1
  )
)
echo ATARA LAB - DEMONSTRATION UNIQUEMENT
echo Aucun paiement reel, aucune connexion blockchain.
echo Ouvrez ensuite http://127.0.0.1:4173 dans votre navigateur.
echo Connectez un wallet EVM existant dans le navigateur pour signer la connexion.
echo L'alternative code proprietaire local apparaitra dans cette fenetre.
node server.mjs
pause
