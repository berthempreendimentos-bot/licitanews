@echo off
rem Instalador do PEPPACORP Monitor PC. Clique duas vezes. Nao precisa ser administrador.
chcp 65001 >nul
title Instalador PEPPACORP Monitor PC
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar.ps1" %*
if errorlevel 1 (
  echo.
  echo A instalacao nao terminou. Mande uma foto desta tela para quem esta te ajudando.
  pause
  exit /b 1
)
