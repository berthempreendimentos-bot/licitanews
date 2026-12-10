// Diagnóstico do Monitor PC: confere, item por item, se este computador consegue rodar o monitoramento.
// Não abre o Chrome, não toca no Comprasnet e não mexe no ciclo que estiver rodando (testa o painel
// numa porta livre). Usado pelo instalador e pelo diagnostico.cmd.
// Uso: node vigia/verificar.mjs        (sai com código 1 se algum item falhar)
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lerConfig } from './vigia.mjs';
import { lerEnv } from './banco.mjs';
import { criarNavegador } from './navegador.mjs';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let falhas = 0;
let avisos = 0;
const ok = (t) => console.log(`  [ OK  ] ${t}`);
const falha = (t, dica) => { falhas++; console.log(`  [FALHA] ${t}`); if (dica) console.log(`          -> ${dica}`); };
const aviso = (t, dica) => { avisos++; console.log(`  [AVISO] ${t}`); if (dica) console.log(`          -> ${dica}`); };

const dorme = (ms) => new Promise((r) => setTimeout(r, ms));

/** A porta está livre neste computador? (127.0.0.1) */
function portaLivre(porta) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(porta, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

function portaQualquer() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

async function responde(url, ms = 3000) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
    return r.status;
  } catch { return 0; }
}

function acharPhp() {
  const local = path.join(raiz, 'php', 'php.exe');
  if (fs.existsSync(local)) return local;
  const r = spawnSync('php', ['-v'], { encoding: 'utf8', windowsHide: true });
  return !r.error && r.status === 0 ? 'php' : null;
}

console.log('');
console.log('PEPPACORP Monitor PC — verificação deste computador');
console.log('---------------------------------------------------');
console.log(`  Pasta: ${raiz}`);

// 1. Windows e Node
const winBuild = Number((os.release().split('.')[2]) || 0);
const so = `${os.type()} ${os.release()} (${os.arch()})`;
if (os.platform() !== 'win32') falha(`Sistema: ${so}`, 'O Monitor PC só roda no Windows.');
else if (os.arch() !== 'x64' && os.arch() !== 'arm64') falha(`Sistema: ${so}`, 'Precisa do Windows de 64 bits.');
else if (winBuild && winBuild < 14393) falha(`Windows antigo demais (${so})`, 'O Node 22+ exige Windows 10 ou Windows Server 2016 (ou mais novo).');
else ok(`Windows ${os.release()} (${os.arch()})`);

const major = Number(process.versions.node.split('.')[0]);
if (major >= 22) ok(`Node.js ${process.version}`);
else falha(`Node.js ${process.version} é antigo`, 'Precisa do Node 22 ou mais novo (o instalador já traz um; use o iniciar.cmd da pasta instalada).');

// 2. Configuração e chaves
let cfg = null;
try {
  cfg = lerConfig();
  ok(`config.json lido (servidor: ${cfg.servidor || 'não informado'}, navegador: ${cfg.navegador}, perfil: ${cfg.perfil})`);
} catch (e) {
  falha('config.json / chaves do Supabase', e.message);
}

// 3. Supabase
if (cfg) {
  let url = ''; let chave = '';
  try {
    const env = lerEnv(cfg.supabase_env);
    url = String(env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
    chave = String(env.SUPABASE_SERVICE_ROLE_KEY || '');
  } catch (e) { falha(`Não consegui ler ${cfg.supabase_env}`, e.message); }
  if (url && chave) {
    ok('Chaves do Supabase encontradas (NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY)');
    try {
      const r = await fetch(`${url}/rest/v1/records?select=id&limit=1`, {
        headers: { apikey: chave, Authorization: `Bearer ${chave}` }, signal: AbortSignal.timeout(15000),
      });
      if (r.ok) ok('Supabase respondeu (leitura do banco funcionando)');
      else if (r.status === 401 || r.status === 403) falha(`Supabase recusou a chave (HTTP ${r.status})`, 'Confira a SUPABASE_SERVICE_ROLE_KEY no .env.local (cópia errada ou cortada?).');
      else falha(`Supabase respondeu HTTP ${r.status}`, 'Confira a NEXT_PUBLIC_SUPABASE_URL no .env.local.');
    } catch (e) {
      falha(`Não consegui falar com o Supabase (${e && (e.cause?.code || e.message)})`, 'Este computador está sem internet, ou um firewall/VPN bloqueia o endereço do Supabase.');
    }
  } else if (!falhas) {
    falha('O arquivo de chaves não tem NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY');
  }
}

// 4. Navegador
if (cfg) {
  try {
    const nav = criarNavegador(cfg);
    ok(`${nav.nome === 'edge' ? 'Edge' : 'Chrome'} encontrado: ${nav.exe}`);
  } catch (e) {
    falha('Navegador', `${e.message} (instale o Google Chrome neste computador).`);
  }
}

// 5. Extensão (cópia que o instalador traz)
const pastaExt = path.join(raiz, 'extensao');
try {
  const m = JSON.parse(fs.readFileSync(path.join(pastaExt, 'manifest.json'), 'utf8'));
  ok(`Extensão PEPPACORP Monitor v${m.version} está em ${pastaExt}`);
} catch {
  aviso('A pasta "extensao" não está aqui', 'Baixe a extensão em PEPPACORP > Conectar Monitor e instale no Chrome em chrome://extensions.');
}

// 6. PHP e painel (numa porta livre: não atrapalha um painel que já esteja aberto)
const php = acharPhp();
if (!php) {
  falha('PHP não roda neste computador', 'Instale o "Visual C++ Redistributable 2015-2022 x64" (https://aka.ms/vs/17/release/vc_redist.x64.exe). Sem o PHP só o painel deixa de abrir; o monitoramento funciona.');
} else {
  const v = spawnSync(php, ['-v'], { encoding: 'utf8', windowsHide: true });
  ok(`PHP: ${String(v.stdout).split(/\r?\n/)[0]}`);
  let porta = 0;
  try { porta = await portaQualquer(); } catch { /* sem porta */ }
  if (porta) {
    const filho = spawn(php, ['-S', `127.0.0.1:${porta}`, '-t', path.join(raiz, 'painel')], { stdio: 'ignore', windowsHide: true });
    let status = 0;
    for (let i = 0; i < 20 && !status; i++) { await dorme(500); status = await responde(`http://127.0.0.1:${porta}/`); }
    try { filho.kill(); } catch { /* já saiu */ }
    if (status === 200) ok('O painel abre e responde (teste numa porta livre)');
    else falha(`O painel não respondeu (HTTP ${status || 'sem resposta'})`, 'Veja se o antivírus/firewall bloqueia o php.exe; o monitoramento segue sem o painel.');
  }
}

// 7. Portas
if (cfg) {
  const porExt = Number(cfg.porta_extensao);
  if (await portaLivre(porExt)) ok(`Porta da extensão ${porExt} livre`);
  else aviso(`Porta ${porExt} em uso`, 'Normal se o Monitor PC já está rodando aqui. Se não estiver, outro programa usa essa porta: troque "porta_extensao" no config.json.');
  const porPainel = Number(cfg.painel_porta);
  if (await portaLivre(porPainel)) ok(`Porta do painel ${porPainel} livre`);
  else if (await responde(`http://127.0.0.1:${porPainel}/`)) ok(`Painel já está aberto em http://127.0.0.1:${porPainel}`);
  else aviso(`Porta ${porPainel} ocupada por outro programa`, 'Troque "painel_porta" no config.json.');
}

console.log('---------------------------------------------------');
if (falhas) console.log(`  ${falhas} item(ns) com FALHA${avisos ? `, ${avisos} aviso(s)` : ''}.`);
else console.log(`  Tudo certo${avisos ? ` (${avisos} aviso(s))` : ''}.`);
console.log('');
process.exit(falhas ? 1 : 0);
