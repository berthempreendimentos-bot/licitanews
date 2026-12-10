@echo off
rem Confere se este computador consegue rodar o Monitor PC e mostra o que esta errado (nao mexe no monitoramento).
chcp 65001 >nul
cd /d "%~dp0"
title PEPPACORP Monitor PC - Verificacao
if exist "%~dp0node\node.exe" set "PATH=%~dp0node;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo [FALHA] Node.js nao encontrado. Rode o INSTALAR.cmd de novo.
  pause
  exit /b 1
)
node vigia\verificar.mjs
echo.
pause
