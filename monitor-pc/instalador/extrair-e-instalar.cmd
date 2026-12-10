@echo off
rem Roda dentro do PEPPACORP-MonitorPC-Setup.exe: extrai o pacote para uma pasta temporaria, roda o instalador
rem e apaga a pasta temporaria no fim (ela tem a chave do Supabase). Argumentos (ex.: -Teste) vao para o instalador.
chcp 65001 >nul
set "AQUI=%~dp0"
set "TMPD=%TEMP%\PEPPACORP-Setup"
if exist "%TMPD%" rmdir /s /q "%TMPD%"
mkdir "%TMPD%"
echo Preparando os arquivos do instalador...
"%SystemRoot%\System32\tar.exe" -xf "%AQUI%PEPPACORP-MonitorPC-Instalador.zip" -C "%TMPD%" 2>nul
if errorlevel 1 (
  rem Windows Server 2016 nao tem o tar: usa o PowerShell.
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -LiteralPath '%AQUI%PEPPACORP-MonitorPC-Instalador.zip' -DestinationPath '%TMPD%' -Force"
)
if not exist "%TMPD%\PEPPACORP-MonitorPC-Instalador\INSTALAR.cmd" (
  echo.
  echo Nao consegui extrair o pacote. Use o ZIP: extraia e rode o INSTALAR.cmd.
  pause
  exit /b 1
)
call "%TMPD%\PEPPACORP-MonitorPC-Instalador\INSTALAR.cmd" %*
set "RET=%errorlevel%"
cd /d "%TEMP%"
rmdir /s /q "%TMPD%" 2>nul
exit /b %RET%
