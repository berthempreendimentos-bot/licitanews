@echo off
rem Faz o Monitor PC abrir sozinho toda vez que voce entrar no Windows.
rem Para remover:  schtasks /Delete /TN "PEPPACORP Monitor PC" /F
cd /d "%~dp0"
schtasks /Create /TN "PEPPACORP Monitor PC" /SC ONLOGON /TR "\"%~dp0iniciar.cmd\"" /RL LIMITED /F
if errorlevel 1 (
  echo.
  echo Nao consegui criar a tarefa. Tente de novo com o botao direito ^> Executar como administrador.
) else (
  echo.
  echo Pronto. O monitor passa a abrir sozinho quando voce entrar no Windows.
)
pause
