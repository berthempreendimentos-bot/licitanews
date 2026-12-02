// Teste do vigia SEM abrir o Chrome de verdade nem falar com o Supabase real: um navegador de mentira
// (só registra as aberturas) e um Supabase falso (PostgREST). Uso: node teste/teste.mjs
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { iniciarVigia } from '../vigia/vigia.mjs';
import { agruparCompras } from '../vigia/banco.mjs';
import { criarNavegador } from '../vigia/navegador.mjs';

const falhas = [];
const confere = (ok, texto) => { console.log(`${ok ? 'OK    ' : 'FALHOU'} ${texto}`); if (!ok) falhas.push(texto); };
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
async function ate(cond, ms, passo = 100) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) { if (cond()) return true; await dorme(passo); }
  return cond();
}

// ===== agrupar as compras (uma por código, encerradas fora, nunca capturadas primeiro) =====
{
  const r = agruparCompras([
    { user_id: 'u1', data: { codigo_compra: '1111111111', titulo: 'A', status: 'Capturando', ultima_captura: '2026-12-01T10:00:00.000Z', mensagens: 5 } },
    { user_id: 'u2', data: { codigo_compra: '1111111111', titulo: 'A', status: 'Capturando', ultima_captura: '2026-12-01T12:00:00.000Z', mensagens: 9, favorita: true } },
    { user_id: 'u1', data: { codigo_compra: '2222222222', titulo: 'B', status: 'Aguardando captura', ultima_captura: null } },
    { user_id: 'u1', data: { codigo_compra: '3333333333', titulo: 'C', status: 'Encerrado' } },
  ]);
  confere(r.length === 2 && r[0].codigo_compra === '2222222222' && r[1].codigo_compra === '1111111111', 'compras: nunca capturada primeiro, encerrada fora, uma por código');
  confere(r[1].usuarios === 2 && r[1].favorita && r[1].mensagens === 9 && r[1].ultima_captura === '2026-12-01T12:00:00.000Z', 'compra de 2 contas: junta usuários, maior nº de mensagens, captura mais recente, favorita');
}

// ===== o navegador real: acha o Chrome e consulta os processos (sem abrir nada) =====
{
  let nav = null;
  try { nav = criarNavegador({ navegador: 'chrome', perfil: 'Default' }); } catch { /* sem Chrome neste PC */ }
  if (nav) {
    confere(fs.existsSync(nav.exe), `achou o Chrome instalado (${nav.exe})`);
    confere(typeof (await nav.estaRodando()) === 'boolean', 'consulta se o Chrome está rodando (tasklist)');
  } else console.log('PULOU  Chrome não instalado neste PC');
  let msg = '';
  try { criarNavegador({ navegador: 'firefox' }); } catch (e) { msg = e.message; }
  confere(msg.includes('"chrome" ou "edge"'), 'navegador inválido no config dá uma mensagem clara');
}

// ===== Supabase falso =====
const agora = Date.now();
let linhas = [];
const srv = http.createServer((req, res) => {
  if (!req.url.startsWith('/rest/v1/records')) { res.writeHead(404); return res.end(); }
  if (req.headers.apikey !== 'service-teste') { res.writeHead(401); return res.end('{}'); }
  const q = new URL(req.url, 'http://x').searchParams;
  if (q.get('collection') === 'eq.chat_messages') { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Range': '*/42' }); return res.end('[]'); }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(linhas));
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const porta = srv.address().port;
const iso = (msAtras) => new Date(agora - msAtras).toISOString();
const preg = (cod, ult, extra = {}) => ({ user_id: 'u1', data: { codigo_compra: cod, titulo: `Pregão ${cod}`, status: 'Capturando', ultima_captura: ult, ...extra } });
linhas = [preg('1111111111', iso(2 * 3600000)), preg('2222222222', iso(5 * 3600000)), preg('3333333333', null), preg('4444444444', iso(1000), { status: 'Encerrado' })];

// ===== o vigia =====
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-pc-teste-'));
const envArq = path.join(tmp, 'env');
fs.writeFileSync(envArq, `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:${porta}\nSUPABASE_SERVICE_ROLE_KEY=service-teste\n`);
const cfg = {
  servidor: 'https://exemplo.test', pagina_do_ciclo: '/monitoramento/admin', supabase_env: envArq, pasta_estado: path.join(tmp, 'estado'),
  leitura_s: 1, alerta_sem_captura_min: 45, reabrir_se_inativo: false, manter_acordado: false,
};
const falso = { nome: 'chrome', perfil: 'Default', rodando: false, aberturas: [], estaRodando() { return Promise.resolve(this.rodando); }, abrir(url) { this.aberturas.push(url); setTimeout(() => { this.rodando = true; }, 150); } };
const v = await iniciarVigia(cfg, { navegador: falso, tick_ms: 100, espera_abertura_ms: 700 });
const e = v.estado.e;
const arqEstado = path.join(cfg.pasta_estado, 'estado.json');
const comando = (acao) => fs.writeFileSync(path.join(cfg.pasta_estado, 'comando.json'), JSON.stringify({ acao }));

try {
  // 1. Chrome fechado ao ligar: abre a página do ciclo, uma vez só.
  confere(await ate(() => falso.aberturas.length === 1, 5000), 'Chrome fechado: o vigia abre o ciclo');
  confere(falso.aberturas[0] === 'https://exemplo.test/monitoramento/admin', `a página aberta é a do ciclo (${falso.aberturas[0]})`);
  await dorme(900);
  confere(falso.aberturas.length === 1, 'não abre de novo enquanto o Chrome está de pé');

  // 2. Leitura do banco para a tela.
  confere(await ate(() => e.banco.ok === true && e.resumo.mensagens_1h === 42, 8000), 'lê o Supabase (compras e mensagens da última hora)');
  confere(e.resumo.compras === 3 && e.resumo.nunca_capturadas === 1, `resumo: 3 compras (encerrada fora), 1 nunca capturada (${e.resumo.compras}/${e.resumo.nunca_capturadas})`);
  confere(e.resumo.capturadas_1h === 0, 'nenhuma captura na última hora ainda');

  // 3. Sem capturas há muito tempo com o Chrome aberto: avisa.
  confere(await ate(() => /Sem capturas há 120 min/.test(e.aviso), 5000), `avisa a falta de capturas (${e.aviso.slice(0, 40)}…)`);
  confere(falso.aberturas.length === 1, 'o aviso não reabre a página sozinho (reabrir_se_inativo desligado)');

  // 4. Captura nova: o aviso some.
  linhas = [preg('1111111111', iso(60000)), ...linhas.slice(1)];
  confere(await ate(() => e.resumo.capturadas_1h === 1 && e.aviso === '', 6000), 'captura recente: conta na última hora e o aviso some');

  // 5. O que a tela (PHP) lê.
  await dorme(1200);
  const lido = JSON.parse(fs.readFileSync(arqEstado, 'utf8'));
  confere(lido.compras.length === 3 && lido.navegador.rodando === true && lido.log.length > 0, 'estado.json traz compras, navegador e registro');
  confere(Date.now() - Date.parse(lido.vigia.batimento) < 5000, 'o batimento do vigia está fresco');

  // 6. Chrome fechado pela pessoa: o vigia reabre.
  falso.rodando = false;
  confere(await ate(() => falso.aberturas.length === 2, 5000), 'Chrome fechado depois: o vigia reabre');

  // 7. Pausar pela tela: Chrome fechado não é reaberto; iniciar volta a vigiar.
  await ate(() => falso.rodando, 2000);
  comando('parar');
  confere(await ate(() => e.pausado === true, 3000), 'comando "parar" da tela pausa a vigilância');
  confere(JSON.parse(fs.readFileSync(path.join(cfg.pasta_estado, 'preferencia.json'), 'utf8')).vigiando === false, 'a pausa fica lembrada (preferencia.json)');
  falso.rodando = false;
  await dorme(1800);
  confere(falso.aberturas.length === 2, 'pausado: não reabre o Chrome');
  comando('iniciar');
  confere(await ate(() => falso.aberturas.length === 3, 5000), 'comando "iniciar": volta a vigiar e reabre');

  // 8. Botão "Abrir página do ciclo".
  await ate(() => falso.rodando, 2000);
  comando('abrir_pagina');
  confere(await ate(() => falso.aberturas.length === 4, 4000), 'comando "abrir_pagina" abre a página mesmo com o Chrome aberto');
} catch (err) {
  confere(false, `exceção no teste: ${err.stack || err}`);
} finally {
  await v.encerrar();
  srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ===== reabrir_se_inativo (opcional) =====
{
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-pc-teste2-'));
  const srv2 = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Range': '*/0' }); res.end(req.url.includes('chat_messages') ? '[]' : JSON.stringify(linhas.map((l) => ({ ...l, data: { ...l.data, ultima_captura: iso(3 * 3600000) } })))); });
  await new Promise((r) => srv2.listen(0, '127.0.0.1', r));
  const env2 = path.join(tmp2, 'env');
  fs.writeFileSync(env2, `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:${srv2.address().port}\nSUPABASE_SERVICE_ROLE_KEY=x\n`);
  const nav2 = { nome: 'chrome', perfil: 'Default', rodando: true, aberturas: [], estaRodando() { return Promise.resolve(true); }, abrir(u) { this.aberturas.push(u); } };
  const v2 = await iniciarVigia({ ...cfg, supabase_env: env2, pasta_estado: path.join(tmp2, 'estado'), reabrir_se_inativo: true }, { navegador: nav2, tick_ms: 100 });
  confere(await ate(() => nav2.aberturas.length === 1, 6000), 'reabrir_se_inativo ligado: abre a página do ciclo quando passa muito tempo sem capturas');
  await dorme(1500);
  confere(nav2.aberturas.length === 1, '...mas só uma vez por período (não abre aba em loop)');
  await v2.encerrar();
  srv2.close();
  fs.rmSync(tmp2, { recursive: true, force: true });
}

console.log(falhas.length ? `\n${falhas.length} falha(s).` : '\nTudo certo.');
process.exit(falhas.length ? 1 : 0);
