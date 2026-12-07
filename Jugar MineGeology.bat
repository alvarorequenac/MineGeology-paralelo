@echo off
rem Abre MineGeology en el navegador, desde esta carpeta. Necesita Node.js (https://nodejs.org).
title MineGeology
cd /d "%~dp0game"
where npm >nul 2>nul
if errorlevel 1 (
  echo No se encontro Node.js. Instalalo desde https://nodejs.org y vuelve a abrir este archivo.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Instalando lo que necesita el juego, solo la primera vez...
  call npm install
  if errorlevel 1 (
    echo No se pudo instalar. Revisa tu conexion a internet.
    pause
    exit /b 1
  )
)
echo.
echo Abriendo MineGeology en el navegador...
echo Para cerrar el juego: Esc y "Cerrar el juego", o cierra esta ventana.
echo.
call npx vite --port 5173 --open
if errorlevel 1 pause
