@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
title PEPPACORP Monitor PC

rem Node: usa a copia que vem junto (pasta "node", colocada pelo instalador); senao, o Node instalado no Windows.
if exist "%~dp0node\node.exe" set "PATH=%~dp0node;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo [ERRO] Node.js nao encontrado. Instale em https://nodejs.org e rode de novo.
  pause
  exit /b 1
)

rem PHP: usa a copia da pasta "php" (a do instalador ja leva o runtime do Visual C++); senao, o PHP instalado;
rem senao, baixa uma copia portatil para a pasta "php" (so na primeira vez).
set "PHPEXE=php"
if exist "%~dp0php\php.exe" (
  set "PHPEXE=%~dp0php\php.exe"
) else (
  where php >nul 2>nul
  if errorlevel 1 (
    echo PHP nao encontrado. Baixando uma copia portatil ^(~30 MB, so na primeira vez^)...
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar-php.ps1"
    if errorlevel 1 (
      echo.
      echo [ERRO] Nao consegui baixar o PHP. Confira a internet ou instale com:  winget install PHP.PHP.8.4
      pause
      exit /b 1
    )
    set "PHPEXE=%~dp0php\php.exe"
  )
)

if not exist config.json (
  copy /y config.example.json config.json >nul
  echo Troque "servidor" pelo endereco real do PEPPACORP no config.json que vai abrir e rode este arquivo de novo.
  notepad config.json
  exit /b 1
)

rem Painel (tela de acompanhamento em PHP): so aceita conexoes deste proprio computador (127.0.0.1).
set "ABRIR=sim"
set "PORTA=8080"
for /f "delims=" %%i in ('node vigia\opcao.mjs abrir_painel') do set "ABRIR=%%i"
for /f "delims=" %%i in ('node vigia\opcao.mjs painel_porta') do set "PORTA=%%i"

if not "%ABRIR%"=="sim" goto semPainel

rem O PHP precisa rodar de verdade neste computador (em servidor novo costuma faltar o runtime do Visual C++).
"%PHPEXE%" -v >nul 2>nul
if errorlevel 1 (
  echo.
  echo [AVISO] O PHP nao iniciou neste computador, entao o painel nao vai abrir. O monitoramento continua normalmente.
  echo         Instale o "Visual C++ Redistributable 2015-2022 x64" ^(https://aka.ms/vs/17/release/vc_redist.x64.exe^)
  echo         e rode este arquivo de novo. Para nao abrir o painel, coloque "abrir_painel": false no config.json.
  echo.
  goto semPainel
)

if not exist estado mkdir estado
start "Painel PEPPACORP" /min cmd /c ""%PHPEXE%" -S 127.0.0.1:%PORTA% -t painel > estado\painel.log 2>&1"

rem Espera o painel responder (ate ~30 s) ANTES de abrir a janela: abrir antes dava "127.0.0.1 recusou a conexao".
set "PRONTO=nao"
for /l %%t in (1,1,30) do (
  if "!PRONTO!"=="nao" (
    powershell -NoProfile -Command "try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://127.0.0.1:%PORTA%/).StatusCode } catch { exit 1 }" >nul 2>nul
    if not errorlevel 1 (set "PRONTO=sim") else (timeout /t 1 /nobreak >nul)
  )
)
if not "%PRONTO%"=="sim" (
  echo.
  echo [AVISO] O painel nao respondeu em http://127.0.0.1:%PORTA% ^(veja estado\painel.log^). O monitoramento continua normalmente.
  echo         Se a porta %PORTA% estiver em uso por outro programa, troque "painel_porta" no config.json.
  echo.
  goto semPainel
)

rem O painel abre como janela de aplicativo (sem abas nem barra de endereco), no Edge: nao e uma aba do Chrome.
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if exist "%EDGE%" (
  start "" "%EDGE%" --app=http://127.0.0.1:%PORTA% --window-size=1180,820
) else (
  start "" http://127.0.0.1:%PORTA%
)
:semPainel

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
