<?php
declare(strict_types=1);
// Página para baixar a extensão PEPPACORP Monitor atualizada (a que se conecta ao Monitor PC).
//   GET extensao.php            → instruções e botão
//   GET extensao.php?baixar=1   → o .zip da extensão (pasta "extension" do projeto)
// Só é servida em 127.0.0.1 (iniciar.cmd já faz isso).

header('Cache-Control: no-store');

$raiz = dirname(__DIR__);
$fonte = realpath($raiz . DIRECTORY_SEPARATOR . '..' . DIRECTORY_SEPARATOR . 'extension');
// Só estes arquivos entram no pacote.
$arquivos = ['manifest.json', 'background.js', 'bridge.js', 'monitor.js', 'probe.js', 'popup.html', 'popup.js', 'offscreen.html', 'offscreen.js', 'icon.png'];

function falhar(int $status, string $texto): never
{
    http_response_code($status);
    header('Content-Type: text/plain; charset=utf-8');
    echo $texto;
    exit;
}

if ($fonte === false || !is_file($fonte . DIRECTORY_SEPARATOR . 'manifest.json')) {
    falhar(404, 'A pasta "extension" do projeto não foi encontrada ao lado de monitor-pc.');
}
foreach ($arquivos as $a) {
    if (!is_file($fonte . DIRECTORY_SEPARATOR . $a)) falhar(500, "Falta o arquivo $a na pasta da extensão.");
}
$manifest = json_decode((string) file_get_contents($fonte . DIRECTORY_SEPARATOR . 'manifest.json'), true);
$versao = is_array($manifest) ? (string) ($manifest['version'] ?? '?') : '?';

if (isset($_GET['baixar'])) {
    $host = strtolower((string) preg_replace('~:\d+$~', '', (string) ($_SERVER['HTTP_HOST'] ?? '')));
    if (!in_array($host, ['127.0.0.1', 'localhost', '[::1]'], true)) falhar(403, 'Só disponível neste PC.');

    $zip = tempnam(sys_get_temp_dir(), 'peppa') . '.zip';
    $pasta = 'peppacorp-monitor';
    $feito = false;
    if (class_exists('ZipArchive')) {
        $z = new ZipArchive();
        if ($z->open($zip, ZipArchive::CREATE | ZipArchive::OVERWRITE) === true) {
            foreach ($arquivos as $a) $z->addFile($fonte . DIRECTORY_SEPARATOR . $a, $pasta . '/' . $a);
            $feito = $z->close();
        }
    }
    if (!$feito) {
        // PHP sem a extensão zip: o Windows 10/11 traz o "tar" (bsdtar), que também cria .zip.
        $tmp = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'peppa_ext_' . getmypid();
        @mkdir($tmp . DIRECTORY_SEPARATOR . $pasta, 0777, true);
        foreach ($arquivos as $a) copy($fonte . DIRECTORY_SEPARATOR . $a, $tmp . DIRECTORY_SEPARATOR . $pasta . DIRECTORY_SEPARATOR . $a);
        @unlink($zip);
        exec('tar -a -cf ' . escapeshellarg($zip) . ' -C ' . escapeshellarg($tmp) . ' ' . escapeshellarg($pasta) . ' 2>&1', $saida, $codigo);
        foreach ($arquivos as $a) @unlink($tmp . DIRECTORY_SEPARATOR . $pasta . DIRECTORY_SEPARATOR . $a);
        @rmdir($tmp . DIRECTORY_SEPARATOR . $pasta);
        @rmdir($tmp);
        $feito = $codigo === 0 && is_file($zip);
    }
    if (!$feito) {
        @unlink($zip);
        falhar(500, 'Não consegui montar o .zip. Copie a pasta "extension" do projeto manualmente.');
    }
    header('Content-Type: application/zip');
    header('Content-Disposition: attachment; filename="peppacorp-monitor-' . preg_replace('~[^0-9.]~', '', $versao) . '.zip"');
    header('Content-Length: ' . filesize($zip));
    readfile($zip);
    @unlink($zip);
    exit;
}

// Versão da extensão que está conectada agora (se o Monitor PC estiver rodando).
$conectada = '';
$cfgArq = $raiz . DIRECTORY_SEPARATOR . 'config.json';
$cfg = is_file($cfgArq) ? json_decode((string) file_get_contents($cfgArq), true) : [];
$pasta = (string) (is_array($cfg) ? ($cfg['pasta_estado'] ?? 'estado') : 'estado');
if (!preg_match('~^([a-zA-Z]:)?[\\\\/]~', $pasta)) $pasta = $raiz . DIRECTORY_SEPARATOR . $pasta;
$est = is_file($pasta . DIRECTORY_SEPARATOR . 'estado.json') ? json_decode((string) file_get_contents($pasta . DIRECTORY_SEPARATOR . 'estado.json'), true) : null;
if (is_array($est) && !empty($est['extensao']['conectada'])) $conectada = (string) ($est['extensao']['versao'] ?? '');
$h = fn(string $s): string => htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
?><!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Extensão PEPPACORP Monitor</title>
<style>
  :root { --bg: #f5f5f4; --card: #fff; --txt: #1c1917; --mut: #78716c; --borda: #e7e5e4; --ok: #15803d; --ok-bg: #dcfce7; --btn: #1c1917; --btn-txt: #fff; --cod: #f5f5f4; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0c0a09; --card: #1c1917; --txt: #fafaf9; --mut: #a8a29e; --borda: #44403c; --ok: #4ade80; --ok-bg: #14532d; --btn: #fafaf9; --btn-txt: #1c1917; --cod: #0c0a09; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--txt); font: 15px/1.55 "Segoe UI", system-ui, sans-serif; }
  main { max-width: 720px; margin: 0 auto; padding: 24px 16px 48px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  .sub { color: var(--mut); margin: 0 0 20px; }
  .bloco { background: var(--card); border: 1px solid var(--borda); border-radius: 10px; padding: 16px 18px; margin-bottom: 14px; }
  a.botao { display: inline-block; background: var(--btn); color: var(--btn-txt); padding: 10px 18px; border-radius: 8px; font-weight: 600; text-decoration: none; }
  .tag { display: inline-block; padding: 2px 10px; border-radius: 999px; font-size: 13px; font-weight: 600; background: var(--ok-bg); color: var(--ok); }
  ol { padding-left: 20px; margin: 8px 0 0; } li { margin-bottom: 8px; }
  code { background: var(--cod); border: 1px solid var(--borda); border-radius: 5px; padding: 1px 6px; font: 13px Consolas, monospace; user-select: all; }
  small, .mut { color: var(--mut); }
  a { color: inherit; }
</style>
</head>
<body>
<main>
  <h1>Extensão PEPPACORP Monitor</h1>
  <p class="sub">Versão <strong><?= $h($versao) ?></strong> — a que se conecta ao Monitor PC.
    <?php if ($conectada !== ''): ?><span class="tag">conectada agora: v<?= $h($conectada) ?></span><?php else: ?><span class="mut">· nenhuma extensão conectada agora</span><?php endif; ?></p>

  <div class="bloco">
    <a class="botao" href="extensao.php?baixar=1">Baixar extensão v<?= $h($versao) ?> (.zip)</a>
    <p class="mut" style="margin:10px 0 0">Vem tudo pronto na pasta <code>peppacorp-monitor</code> dentro do zip.</p>
  </div>

  <div class="bloco">
    <strong>Já tem a extensão instalada (atualizar)</strong>
    <ol>
      <li>Extraia o zip e <strong>copie os arquivos por cima</strong> da pasta onde a extensão está instalada (para ver qual é: <code>chrome://extensions</code> → PEPPACORP Monitor → Detalhes → "Origem").</li>
      <li>Em <code>chrome://extensions</code>, clique no ícone de <strong>recarregar</strong> da PEPPACORP Monitor. Deve aparecer a versão <?= $h($versao) ?>.</li>
    </ol>
  </div>

  <div class="bloco">
    <strong>Primeira instalação</strong>
    <ol>
      <li>Extraia o zip em uma pasta que você não vá apagar (a extensão roda a partir dela).</li>
      <li>Abra <code>chrome://extensions</code> e ligue o <strong>Modo do desenvolvedor</strong> (canto superior direito).</li>
      <li>Clique em <strong>Carregar sem compactação</strong> e escolha a pasta <code>peppacorp-monitor</code>.</li>
      <li>Abra o PEPPACORP uma vez e use <strong>Conectar Robô</strong> para ligar a extensão à sua conta.</li>
    </ol>
  </div>

  <p><small>Em até 30 segundos depois de recarregada, a extensão se conecta ao Monitor PC e o <a href="index.php">painel</a> mostra "Extensão conectada".</small></p>
</main>
</body>
</html>
