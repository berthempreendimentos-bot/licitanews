# Baixa uma cópia PORTÁTIL do PHP 8.4 para a pasta "php" (não instala nada no Windows).
# Chamado pelo iniciar.cmd quando não existe PHP no PC.
$ErrorActionPreference = 'Stop'
$destino = Join-Path $PSScriptRoot 'php'
if (Test-Path (Join-Path $destino 'php.exe')) { exit 0 }

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$base = 'https://windows.php.net/downloads/releases/'

# A lista oficial diz qual é a versão atual (as antigas saem do servidor, então não dá para fixar o nome do arquivo).
$lista = Invoke-RestMethod -Uri ($base + 'releases.json') -UseBasicParsing
$info = $lista.'8.4'.'nts-vs17-x64'
if (-not $info) { throw 'Nao achei o PHP 8.4 (64 bits) na lista oficial do windows.php.net.' }

$zip = Join-Path $env:TEMP $info.zip.path
Write-Host "Baixando $($info.zip.path) ($($info.zip.size))..."
Invoke-WebRequest -Uri ($base + $info.zip.path) -OutFile $zip -UseBasicParsing

$hash = (Get-FileHash -Path $zip -Algorithm SHA256).Hash
if ($hash -ne $info.zip.sha256.ToUpper()) {
  Remove-Item $zip -Force
  throw 'O arquivo baixado nao confere com o checksum oficial. Tente de novo.'
}

Expand-Archive -Path $zip -DestinationPath $destino -Force
Remove-Item $zip -Force
& (Join-Path $destino 'php.exe') -v | Select-Object -First 1
