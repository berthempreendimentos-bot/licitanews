@echo off
setlocal
cd /d "%~dp0"
title PEPPACORP Monitor PC

where node >nul 2>nul
if errorlevel 1 (
  echo [ERRO] Node.js nao encontrado. Instale em https://nodejs.org e rode de novo.
  pause
  exit /b 1
)

rem PHP: usa o que estiver instalado; senao, baixa uma copia portatil para a pasta "php" (so na primeira vez).
set "PHPEXE=php"
where php >nul 2>nul
if errorlevel 1 (
  if not exist "%~dp0php\php.exe" (
    echo PHP nao encontrado. Baixando uma copia portatil ^(~30 MB, so na primeira vez^)...
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar-php.ps1"
    if errorlevel 1 (
      echo.
      echo [ERRO] Nao consegui baixar o PHP. Confira a internet ou instale com:  winget install PHP.PHP.8.4
      pause
      exit /b 1
    )
  )
  set "PHPEXE=%~dp0php\php.exe"
)

if not exist config.json (
  copy /y config.example.json config.json >nul
  echo Troque "servidor" pelo endereco real do PEPPACORP no config.json que vai abrir e rode este arquivo de novo.
  notepad config.json
  exit /b 1
)

rem Painel em PHP: so aceita conexoes deste proprio PC (127.0.0.1).
start "Painel PEPPACORP" /min "%PHPEXE%" -S 127.0.0.1:8080 -t painel
rem O painel abre como janela de aplicativo (sem abas nem barra de endereco), no Edge: nao e uma aba do Chrome.
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if exist "%EDGE%" (
  start "" "%EDGE%" --app=http://127.0.0.1:8080 --window-size=1180,820
) else (
  start "" http://127.0.0.1:8080
)

rem Vigia: roda o ciclo de monitoramento e comanda a extensao do Chrome (que so abre as paginas do Comprasnet).
rem Se cair por qualquer motivo, reabre sozinho.
rem Codigo 0 = foi mandado encerrar (ou ja ha outro rodando). Codigo 2 = config.json errado: nao adianta insistir.
:laco
node vigia\vigia.mjs
if %errorlevel%==0 goto fim
if %errorlevel%==2 (
  echo.
  echo Corrija o config.json (ou libere a porta da extensao) e rode este arquivo de novo.
  pause
  exit /b 2
)
echo.
echo O vigia parou ^(codigo %errorlevel%^). Reiniciando em 10 segundos...
timeout /t 10 /nobreak >nul
goto laco

:fim
echo Vigia encerrado.
