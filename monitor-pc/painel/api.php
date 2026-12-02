<?php
declare(strict_types=1);
// API da tela de acompanhamento. Só lê/escreve arquivos da pasta "estado" (o vigia Node cuida do resto).
//   GET  api.php?acao=estado   → situação atual do vigia
//   POST api.php?acao=comando  → corpo {"acao":"iniciar|parar|abrir_pagina"}; o vigia lê e executa
// O painel só deve ser servido em 127.0.0.1 (iniciar.cmd já faz isso).

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

$raiz = dirname(__DIR__);

function responder(int $status, array $corpo): never
{
    http_response_code($status);
    echo json_encode($corpo, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function lerConfig(string $raiz): array
{
    $arq = $raiz . DIRECTORY_SEPARATOR . 'config.json';
    if (!is_file($arq)) return [];
    $c = json_decode((string) file_get_contents($arq), true);
    return is_array($c) ? $c : [];
}

function pastaEstado(string $raiz, array $cfg): string
{
    $p = (string) ($cfg['pasta_estado'] ?? 'estado');
    // Caminho absoluto (C:\... ou /...) fica como está; relativo parte da pasta do monitor-pc.
    if (!preg_match('~^([a-zA-Z]:)?[\\\\/]~', $p)) $p = $raiz . DIRECTORY_SEPARATOR . $p;
    return $p;
}

function lerJson(string $arq): ?array
{
    if (!is_file($arq)) return null;
    $txt = @file_get_contents($arq);
    if ($txt === false || $txt === '') return null;
    $d = json_decode($txt, true);
    return is_array($d) ? $d : null;
}

function gravarJson(string $arq, array $dados): void
{
    $tmp = $arq . '.tmp' . getmypid();
    file_put_contents($tmp, json_encode($dados, JSON_UNESCAPED_UNICODE));
    rename($tmp, $arq);
}

/** Liga o vigia Node em segundo plano (só se ele não estiver respondendo). */
function subirVigia(string $raiz, string $pasta, array $cfg): bool
{
    @mkdir($pasta, 0777, true);
    $trava = $pasta . DIRECTORY_SEPARATOR . 'subindo.lock';
    // Cliques repetidos não abrem dois vigias: o segundo pedido dentro de 25 s é ignorado.
    if (is_file($trava) && time() - (int) filemtime($trava) < 25) return false;
    touch($trava);
    $node = (string) ($cfg['node'] ?? 'node');
    $script = $raiz . DIRECTORY_SEPARATOR . 'vigia' . DIRECTORY_SEPARATOR . 'vigia.mjs';
    $saida = $pasta . DIRECTORY_SEPARATOR . 'vigia.out';
    if (stripos(PHP_OS, 'WIN') === 0) {
        pclose(popen('cd /d "' . $raiz . '" && start "" /B "' . $node . '" "' . $script . '" >> "' . $saida . '" 2>&1', 'r'));
    } else {
        exec('cd ' . escapeshellarg($raiz) . ' && nohup ' . escapeshellarg($node) . ' ' . escapeshellarg($script) . ' >> ' . escapeshellarg($saida) . ' 2>&1 &');
    }
    return true;
}

$cfg = lerConfig($raiz);
$pasta = pastaEstado($raiz, $cfg);
$acao = (string) ($_GET['acao'] ?? '');

if ($acao === 'estado' && $_SERVER['REQUEST_METHOD'] === 'GET') {
    $estado = lerJson($pasta . DIRECTORY_SEPARATOR . 'estado.json');
    $idade = null;
    if ($estado !== null) {
        $t = strtotime((string) ($estado['vigia']['batimento'] ?? ''));
        $idade = $t ? max(0, time() - $t) : null;
    }
    $pref = lerJson($pasta . DIRECTORY_SEPARATOR . 'preferencia.json');
    responder(200, [
        // O vigia grava o "batimento" 1x por segundo; sem batida há mais de 10 s = desligado.
        'online' => $estado !== null && $idade !== null && $idade <= 10,
        'idade_s' => $idade,
        'vigiando' => $pref === null ? true : ($pref['vigiando'] ?? true) !== false,
        // Texto de exemplo (SEU-APP) não conta como configurado.
        'config_ok' => !empty($cfg['servidor']) && stripos((string) $cfg['servidor'], 'SEU-APP') === false,
        'servidor' => $cfg['servidor'] ?? null,
        'estado' => $estado,
        'agora' => gmdate('c'),
    ]);
}

if ($acao === 'comando') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') responder(405, ['erro' => 'use POST']);
    // Outro site aberto no navegador não pode mandar comandos: exige o cabeçalho próprio e o mesmo host.
    if (($_SERVER['HTTP_X_PAINEL'] ?? '') !== '1') responder(403, ['erro' => 'pedido não autorizado']);
    $host = strtolower((string) preg_replace('~:\d+$~', '', (string) ($_SERVER['HTTP_HOST'] ?? '')));
    if (!in_array($host, ['127.0.0.1', 'localhost', '[::1]'], true)) responder(403, ['erro' => 'o painel só aceita comandos locais']);
    $corpo = json_decode((string) file_get_contents('php://input'), true);
    $cmd = is_array($corpo) ? (string) ($corpo['acao'] ?? '') : '';
    if (!in_array($cmd, ['iniciar', 'parar', 'abrir_pagina'], true)) responder(400, ['erro' => 'comando desconhecido']);

    @mkdir($pasta, 0777, true);
    $estado = lerJson($pasta . DIRECTORY_SEPARATOR . 'estado.json');
    $t = $estado ? strtotime((string) ($estado['vigia']['batimento'] ?? '')) : false;
    $online = $t && time() - $t <= 10;

    $subiu = false;
    if (!$online) {
        // Vigia desligado: grava a preferência direto e, para ligar, sobe o processo.
        if ($cmd === 'parar') gravarJson($pasta . DIRECTORY_SEPARATOR . 'preferencia.json', ['vigiando' => false]);
        else {
            if ($cmd === 'iniciar') gravarJson($pasta . DIRECTORY_SEPARATOR . 'preferencia.json', ['vigiando' => true]);
            else gravarJson($pasta . DIRECTORY_SEPARATOR . 'comando.json', ['acao' => $cmd]);
            $subiu = subirVigia($raiz, $pasta, $cfg);
        }
    } else {
        gravarJson($pasta . DIRECTORY_SEPARATOR . 'comando.json', ['acao' => $cmd]);
    }
    responder(200, ['ok' => true, 'online' => (bool) $online, 'subiu' => $subiu]);
}

responder(400, ['erro' => 'ação desconhecida']);
