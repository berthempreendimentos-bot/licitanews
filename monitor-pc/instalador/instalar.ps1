# Instalador do PEPPACORP Monitor PC (roda em qualquer Windows 10 / Server 2016 ou mais novo).
# Chamado pelo INSTALAR.cmd. Nao precisa ser administrador. Texto sem acentos de proposito (o console do Windows
# mostra acento errado).
#
# Parametros:
#   -Destino <pasta>   onde instalar (padrao C:\PEPPACORP\MonitorPC)
#   -Teste             modo de teste: nao instala Chrome, nao abre nada, nao cria atalhos, nao inicia, nao pergunta
param(
  [string]$Destino = 'C:\PEPPACORP\MonitorPC',
  [switch]$Teste
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$aqui = $PSScriptRoot
$app = Join-Path $aqui 'app'
$logArq = Join-Path $env:TEMP 'peppacorp-monitor-instalacao.log'
try { Start-Transcript -Path $logArq -Force | Out-Null } catch { }

function Titulo($t) { Write-Host ''; Write-Host "== $t" -ForegroundColor Cyan }
function Ok($t) { Write-Host "  [ OK  ] $t" -ForegroundColor Green }
function Aviso($t) { Write-Host "  [AVISO] $t" -ForegroundColor Yellow }
function Erro($t) { Write-Host "  [FALHA] $t" -ForegroundColor Red }
function Pergunta($texto, $padrao) {
  if ($Teste) { return $padrao }
  $suf = if ($padrao) { 'S/n' } else { 's/N' }
  $r = Read-Host "$texto ($suf)"
  if (-not $r) { return $padrao }
  return ($r.Trim().ToLower().StartsWith('s'))
}

function AcharChrome {
  $c = @(
    (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
  )
  foreach ($x in $c) { if ($x -and (Test-Path $x)) { return $x } }
  return $null
}

# Fecha o que estiver rodando DENTRO da pasta de destino (instalacao anterior), para poder atualizar os arquivos.
function PararMonitor($dir) {
  $dirN = $dir.TrimEnd('\')
  $eu = $PID
  $pai = (Get-CimInstance Win32_Process -Filter "ProcessId=$PID" -ErrorAction SilentlyContinue).ParentProcessId
  $achou = 0
  foreach ($p in (Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)) {
    if ($p.ProcessId -eq $eu -or $p.ProcessId -eq $pai) { continue }
    $dentro = ($p.ExecutablePath -and $p.ExecutablePath.StartsWith($dirN + '\', [StringComparison]::OrdinalIgnoreCase)) -or
              ($p.CommandLine -and $p.CommandLine.IndexOf($dirN + '\', [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $p.Name -match '^(node|php|cmd)\.exe$')
    if ($dentro) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop; $achou++ } catch { } }
  }
  if ($achou) { Start-Sleep -Seconds 2 }
  return $achou
}

function RodarVerificacao($dest) {
  $node = Join-Path $dest 'node\node.exe'
  $antes = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'   # no PowerShell 5.1 qualquer linha em stderr viraria erro fatal
  Push-Location $dest
  try {
    $saida = & $node 'vigia\verificar.mjs' 2>&1 | ForEach-Object { "$_" }
    $codigo = $LASTEXITCODE
  } finally { Pop-Location; $ErrorActionPreference = $antes }
  $saida | ForEach-Object { Write-Host $_ }
  return @{ Codigo = $codigo; Texto = ($saida -join "`n") }
}

try {
  Write-Host ''
  Write-Host '  ===============================================' -ForegroundColor Cyan
  Write-Host '    PEPPACORP Monitor PC - Instalador' -ForegroundColor Cyan
  Write-Host '  ===============================================' -ForegroundColor Cyan

  if (-not (Test-Path (Join-Path $app 'iniciar.cmd'))) {
    throw "Nao achei a pasta 'app' ao lado do instalador ($app). Extraia o ZIP inteiro antes de rodar o INSTALAR.cmd."
  }
  try { Get-ChildItem -Path $aqui -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue } catch { }

  # ---------- 1. Windows
  Titulo '1/6  Conferindo o Windows'
  $os = [Environment]::OSVersion.Version
  $nomeOs = (Get-CimInstance Win32_OperatingSystem).Caption
  if (-not [Environment]::Is64BitOperatingSystem) { throw 'Precisa de Windows de 64 bits.' }
  if ($os.Build -lt 14393) {
    Erro "$nomeOs (versao $os) e antigo demais: o Node 22 exige Windows 10 ou Windows Server 2016 (ou mais novo)."
    throw 'Windows nao suportado.'
  }
  Ok "$nomeOs (versao $os)"

  # ---------- 2. Copiar
  Titulo "2/6  Instalando em $Destino"
  if ($Destino -match '\s') { Aviso 'O caminho tem espaco. Funciona, mas o ideal e uma pasta sem espaco (ex.: C:\PEPPACORP\MonitorPC).' }
  $existia = Test-Path (Join-Path $Destino 'iniciar.cmd')
  if ($existia) {
    $n = PararMonitor $Destino
    if ($n) { Ok "Monitor PC que estava rodando nesta pasta foi fechado ($n processo(s))" }
  }
  New-Item -ItemType Directory -Force -Path $Destino | Out-Null
  # config.json e .env.local de uma instalacao anterior sao mantidos; a pasta "estado" (historico) tambem.
  & robocopy $app $Destino /E /NFL /NDL /NJH /NJS /NP /XF 'config.json' '.env.local' /XD 'estado' 'perfil' | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Nao consegui copiar os arquivos para $Destino (robocopy codigo $LASTEXITCODE). Feche programas que usem a pasta e tente de novo." }
  foreach ($f in @('config.json', '.env.local')) {
    $d = Join-Path $Destino $f
    $o = Join-Path $app $f
    if (-not (Test-Path $d) -and (Test-Path $o)) { Copy-Item $o $d -Force }
  }
  New-Item -ItemType Directory -Force -Path (Join-Path $Destino 'estado') | Out-Null
  $LASTEXITCODE = 0
  Ok ($(if ($existia) { 'Arquivos atualizados (config.json e chaves mantidos)' } else { 'Arquivos copiados' }))

  # ---------- 3. Chaves do Supabase
  Titulo '3/6  Chaves do Supabase'
  $envArq = Join-Path $Destino '.env.local'
  $temUrl = $false; $temChave = $false
  if (Test-Path $envArq) {
    $txt = Get-Content $envArq -Raw
    $temUrl = $txt -match '(?m)^\s*NEXT_PUBLIC_SUPABASE_URL\s*=\s*\S+'
    $temChave = $txt -match '(?m)^\s*SUPABASE_SERVICE_ROLE_KEY\s*=\s*\S+'
  }
  if ($temUrl -and $temChave) {
    Ok 'Chaves ja estao em .env.local'
  } elseif ($Teste) {
    Aviso 'Sem chaves do Supabase (teste: nao pergunta).'
  } else {
    Write-Host '  Este pacote veio sem as chaves do Supabase. Cole-as (sao as mesmas do .env.local do projeto).'
    $u = Read-Host '  NEXT_PUBLIC_SUPABASE_URL'
    $k = Read-Host '  SUPABASE_SERVICE_ROLE_KEY'
    if ($u -and $k) {
      Set-Content -Path $envArq -Value @("NEXT_PUBLIC_SUPABASE_URL=$($u.Trim())", "SUPABASE_SERVICE_ROLE_KEY=$($k.Trim())") -Encoding ASCII
      Ok 'Chaves gravadas em .env.local'
    } else { Aviso 'Sem as chaves o monitor nao inicia. Crie o arquivo .env.local depois (veja o LEIA-ME).' }
  }

  # ---------- 4. Chrome
  Titulo '4/6  Google Chrome'
  $chrome = AcharChrome
  if ($chrome) { Ok "Chrome encontrado: $chrome" }
  elseif ($Teste) { Aviso 'Chrome nao instalado (teste: nao instala).' }
  else {
    Write-Host '  Chrome nao encontrado. Baixando o instalador oficial do Google...'
    try {
      $exe = Join-Path $env:TEMP 'ChromeSetup.exe'
      Invoke-WebRequest -Uri 'https://dl.google.com/chrome/install/ChromeStandaloneSetup64.exe' -OutFile $exe -UseBasicParsing
      Start-Process -FilePath $exe -ArgumentList '/silent', '/install' -Wait
      for ($i = 0; $i -lt 30 -and -not (AcharChrome); $i++) { Start-Sleep -Seconds 2 }
      $chrome = AcharChrome
    } catch { Aviso "Nao consegui instalar o Chrome sozinho ($($_.Exception.Message))." }
    if ($chrome) { Ok "Chrome instalado: $chrome" } else { Erro 'Instale o Google Chrome (https://www.google.com/chrome) e rode este instalador de novo.' }
  }

  # ---------- 5. Verificacao
  Titulo '5/6  Verificando se esta tudo funcionando'
  $v = RodarVerificacao $Destino
  if ($v.Codigo -ne 0 -and $v.Texto -match 'FALHA\] PHP' -and -not $Teste) {
    if (Pergunta 'O PHP nao abriu. Baixar e instalar o Visual C++ Redistributable (da Microsoft) agora?' $true) {
      try {
        $vc = Join-Path $env:TEMP 'vc_redist.x64.exe'
        Invoke-WebRequest -Uri 'https://aka.ms/vs/17/release/vc_redist.x64.exe' -OutFile $vc -UseBasicParsing
        Start-Process -FilePath $vc -ArgumentList '/install', '/quiet', '/norestart' -Verb RunAs -Wait
        $v = RodarVerificacao $Destino
      } catch { Aviso "Nao consegui instalar o Visual C++ ($($_.Exception.Message))." }
    }
  }

  # ---------- 6. Atalhos e extensao
  Titulo '6/6  Atalhos e extensao do Chrome'
  $servidor = ''
  try { $servidor = (Get-Content (Join-Path $Destino 'config.json') -Raw | ConvertFrom-Json).servidor } catch { }
  if (-not $Teste) {
    $sh = New-Object -ComObject WScript.Shell
    $ini = Join-Path $Destino 'iniciar.cmd'
    $desk = [Environment]::GetFolderPath('Desktop')
    $lnk = $sh.CreateShortcut((Join-Path $desk 'PEPPACORP Monitor PC.lnk'))
    $lnk.TargetPath = $ini; $lnk.WorkingDirectory = $Destino; $lnk.Description = 'PEPPACORP Monitor PC'; $lnk.Save()
    Ok 'Atalho "PEPPACORP Monitor PC" criado na Area de Trabalho'
    $diag = $sh.CreateShortcut((Join-Path $desk 'Verificar Monitor PC.lnk'))
    $diag.TargetPath = (Join-Path $Destino 'diagnostico.cmd'); $diag.WorkingDirectory = $Destino; $diag.Save()
    # Tarefa agendada de uma copia antiga (registrar-inicializacao.cmd): abriria a copia velha junto com esta.
    & cmd.exe /c 'schtasks /Delete /TN "PEPPACORP Monitor PC" /F >nul 2>nul'
    $LASTEXITCODE = 0
    if (Pergunta 'Abrir o Monitor PC sozinho sempre que entrar no Windows (recomendado em servidor)?' $true) {
      $st = $sh.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'PEPPACORP Monitor PC.lnk'))
      $st.TargetPath = $ini; $st.WorkingDirectory = $Destino; $st.WindowStyle = 7; $st.Save()
      Ok 'Vai abrir sozinho ao entrar no Windows'
    }
  }

  $pastaExt = Join-Path $Destino 'extensao'
  $extJa = $false
  # Extensao "sem compactacao" aparece em "Secure Preferences" do perfil, com o caminho da pasta carregada.
  foreach ($arq in @('Secure Preferences', 'Preferences')) {
    try {
      $prefs = Join-Path $env:LOCALAPPDATA "Google\Chrome\User Data\Default\$arq"
      if (-not (Test-Path $prefs)) { continue }
      $j = [IO.File]::ReadAllText($prefs) | ConvertFrom-Json
      foreach ($e in $j.extensions.settings.PSObject.Properties) {
        if ($e.Value.path -like '*peppacorp*' -or $e.Value.path -like (Join-Path $Destino 'extensao*') -or $e.Value.manifest.name -like '*PEPPACORP*') { $extJa = $true }
      }
    } catch { }
  }
  if ($extJa) {
    Ok 'A extensao PEPPACORP Monitor ja esta neste Chrome. Se mudou de versao, recarregue-a em chrome://extensions.'
  } elseif ($Teste) {
    Aviso 'Extensao ainda nao instalada neste Chrome (teste: nao abre o Chrome).'
  } else {
    Write-Host ''
    Write-Host '  A extensao precisa ser instalada UMA vez no Chrome deste computador (o Chrome nao deixa instalar sozinho):' -ForegroundColor White
    Write-Host '    1. Vai abrir o Chrome em chrome://extensions. Ligue "Modo do desenvolvedor" (canto superior direito).'
    Write-Host '    2. Clique em "Carregar sem compactacao" e escolha esta pasta (o caminho ja esta copiado: e so colar):'
    Write-Host "       $pastaExt" -ForegroundColor Yellow
    Write-Host "    3. Depois vai abrir a pagina do PEPPACORP: entre na sua conta e clique em 'Conectar extensao'."
    Write-Host '    4. Entre no Comprasnet (gov.br) nesse mesmo Chrome, uma vez.'
    try { Set-Clipboard -Value $pastaExt } catch { }
    if ($chrome) {
      Read-Host '  Pressione ENTER para abrir o Chrome'
      Start-Process -FilePath $chrome -ArgumentList '--profile-directory=Default', 'chrome://extensions'
      Start-Sleep -Seconds 2
      if ($servidor) {
        Read-Host '  Quando a extensao estiver carregada, pressione ENTER para abrir a pagina de conexao'
        Start-Process -FilePath $chrome -ArgumentList '--profile-directory=Default', ($servidor.TrimEnd('/') + '/conectar-robo')
      }
    }
  }

  try { Copy-Item $logArq (Join-Path $Destino 'instalacao.log') -Force -ErrorAction SilentlyContinue } catch { }

  Write-Host ''
  Write-Host '  ===============================================' -ForegroundColor Green
  Write-Host '    Instalacao concluida' -ForegroundColor Green
  Write-Host '  ===============================================' -ForegroundColor Green
  Write-Host "  Pasta: $Destino"
  Write-Host '  Para abrir: atalho "PEPPACORP Monitor PC" na Area de Trabalho (ou iniciar.cmd).'
  Write-Host '  Se algo nao funcionar: atalho "Verificar Monitor PC" mostra o que esta errado.'
  Write-Host ''
  Write-Host '  LEMBRETES:' -ForegroundColor Yellow
  Write-Host '   - So UM Monitor PC pode rodar. Desligue o do computador antigo (botao "Parar ciclo" e feche a janela).'
  Write-Host '   - O painel so abre DENTRO deste computador (http://127.0.0.1:8080). Pela VPN, use a Area de Trabalho Remota.'
  Write-Host '   - Na Area de Trabalho Remota, DESCONECTE (fechar a janela); nao use "Sair" (logoff), senao o Chrome fecha.'
  Write-Host ''
  if (-not $Teste) {
    if (Pergunta 'Iniciar o Monitor PC agora?' $true) { Start-Process -FilePath (Join-Path $Destino 'iniciar.cmd') -WorkingDirectory $Destino }
  }
  try { Stop-Transcript | Out-Null } catch { }
  if (-not $Teste) { Read-Host 'Pressione ENTER para fechar' | Out-Null }
  exit 0
}
catch {
  Write-Host ''
  Erro $_.Exception.Message
  Write-Host "  Detalhes gravados em: $logArq" -ForegroundColor Yellow
  Write-Host '  Se precisar de ajuda, mande uma foto desta tela.' -ForegroundColor Yellow
  try { Stop-Transcript | Out-Null } catch { }
  if (-not $Teste) { Read-Host 'Pressione ENTER para fechar' | Out-Null }
  exit 1
}
