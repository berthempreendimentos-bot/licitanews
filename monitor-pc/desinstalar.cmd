@echo off
rem Remove o PEPPACORP Monitor PC deste computador: fecha o monitor, tira os atalhos e apaga esta pasta.
rem (A extensao do Chrome e o Chrome continuam: remova a extensao em chrome://extensions se quiser.)
cd /d "%~dp0"
title Desinstalar PEPPACORP Monitor PC
echo Isto vai fechar o Monitor PC e apagar esta pasta:
echo   %~dp0
set /p OK=Digite S para continuar:
if /i not "%OK%"=="S" exit /b 1

powershell -NoProfile -ExecutionPolicy Bypass -Command "$d='%~dp0'.TrimEnd('\'); Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and (($_.ExecutablePath -and $_.ExecutablePath.StartsWith($d+'\',[StringComparison]::OrdinalIgnoreCase)) -or ($_.CommandLine -and $_.CommandLine.IndexOf($d+'\',[StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.Name -match '^(node|php)\.exe$')) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
del /q "%USERPROFILE%\Desktop\PEPPACORP Monitor PC.lnk" "%USERPROFILE%\Desktop\Verificar Monitor PC.lnk" 2>nul
del /q "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\PEPPACORP Monitor PC.lnk" 2>nul
schtasks /Delete /TN "PEPPACORP Monitor PC" /F >nul 2>nul

echo Apagando a pasta...
set "ALVO=%~dp0"
set "ALVO=%ALVO:~0,-1%"
cd /d "%TEMP%"
> "%TEMP%\peppa-apagar.cmd" echo @echo off
>> "%TEMP%\peppa-apagar.cmd" echo timeout /t 3 /nobreak ^>nul
>> "%TEMP%\peppa-apagar.cmd" echo rmdir /s /q "%ALVO%"
start "" /min cmd /c "%TEMP%\peppa-apagar.cmd"
echo Pronto.
