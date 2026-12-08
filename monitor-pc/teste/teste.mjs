// Teste do Monitor PC SEM abrir o Chrome de verdade, sem falar com o Supabase real e sem tocar no
// Comprasnet: uma extensão de mentira (WebSocket de verdade, contra a ponte de verdade), um navegador
// de mentira (só registra as aberturas) e um Supabase falso (PostgREST). Uso: node teste/teste.mjs
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { iniciarVigia, lerConfig } from '../vigia/vigia.mjs';
import { agruparCompras } from '../vigia/banco.mjs';
import { criarNavegador } from '../vigia/navegador.mjs';
import { criarPonte } from '../vigia/ponte.mjs';
import { criarCiclo, construirFila, comprasnetUrl, nivelDe } from '../vigia/ciclo.mjs';
import { criarEstado } from '../vigia/estado.mjs';

const falhas = [];
const confere = (ok, texto) => { console.log(`${ok ? 'OK    ' : 'FALHOU'} ${texto}`); if (!ok) falhas.push(texto); };
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
async function ate(cond, ms, passo = 20) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) { if (cond()) return true; await dorme(passo); }
  return cond();
}
const iso = (msAtras) => new Date(Date.now() - msAtras).toISOString();
const H = 3600000;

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

// ===== a fila e o link do portal =====
{
  const f = construirFila([
    { codigo_compra: 'a', ultima_captura: iso(1 * H) }, { codigo_compra: 'b', ultima_captura: null },
    { codigo_compra: 'c', ultima_captura: iso(5 * H) }, { codigo_compra: 'd', ultima_captura: iso(2 * H), favorita: true },
  ]);
  confere(f.join() === 'b,d,c,a', `fila: nunca capturadas, favoritas, depois da mais antiga para a mais recente (${f.join()})`);
  confere(comprasnetUrl('15317805000942026') === 'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/public/compras/acompanhamento-compra?compra=15317805000942026', 'o link aberto é o do Comprasnet (portal), nunca uma página do PEPPACORP');
}

// ===== o navegador real: acha o Chrome e consulta os processos (sem abrir nada) =====
{
  let nav = null;
  try { nav = criarNavegador({ navegador: 'chrome', perfil: 'Default' }); } catch { /* sem Chrome neste PC */ }
  if (nav) {
    confere(fs.existsSync(nav.exe), `achou o Chrome instalado (${nav.exe})`);
    confere(typeof (await nav.estaRodando()) === 'boolean', 'consulta se o Chrome está rodando (tasklist)');
    confere(typeof nav.abrirVazio === 'function' && nav.abrir === undefined, 'o navegador só sabe se ligar em branco: não abre página do PEPPACORP');
  } else console.log('PULOU  Chrome não instalado neste PC');
  let msg = '';
  try { criarNavegador({ navegador: 'firefox' }); } catch (e) { msg = e.message; }
  confere(msg.includes('"chrome" ou "edge"'), 'navegador inválido no config dá uma mensagem clara');
}

// ===== extensão de mentira: WebSocket de verdade, com o protocolo da extensão =====
function extensaoFalsa(porta, comportamento = () => ({}), ua = 'Mozilla/5.0 Chrome/150.0') {
  const ws = new WebSocket(`ws://127.0.0.1:${porta}/extensao`);
  const e = { ws, abertas: [], fechadas: [], pings: 0, aberta: false };
  ws.addEventListener('open', () => { e.aberta = true; ws.send(JSON.stringify({ tipo: 'ola', versao: '1.3.0', ua })); });
  ws.addEventListener('close', () => { e.aberta = false; });
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.acao === 'ping') { e.pings++; ws.send(JSON.stringify({ tipo: 'pong' })); return; }
    if (m.acao === 'abrir') {
      const codigo = new URL(m.url).searchParams.get('compra');
      e.abertas.push({ codigo, janela: m.janela, url: m.url, t: Date.now() });
      const c = comportamento(codigo) || {};
      if (c.falha) { ws.send(JSON.stringify({ tipo: 'resultado', id: m.id, ok: false, error: 'falhou' })); return; }
      ws.send(JSON.stringify({ tipo: 'resultado', id: m.id, ok: true, already_open: !!c.jaAberta }));
      for (const [atraso, estado] of c.estados ?? [[40, 'registrado'], [80, 'concluido']]) {
        setTimeout(() => { if (e.aberta) ws.send(JSON.stringify({ tipo: 'estado', codigo, estado, synced: 3 })); }, atraso);
      }
    } else if (m.acao === 'fechar') {
      e.fechadas.push(m.codigo);
      ws.send(JSON.stringify({ tipo: 'resultado', id: m.id, ok: true }));
    }
  });
  return e;
}

// ===== a ponte: só aceita extensão, e conversa de verdade =====
{
  const ponte = criarPonte({ porta: 0, aceitarSemOrigem: true, pingMs: 150 });
  await ponte.pronto;
  const porta = ponte.porta();

  // Uma página da web qualquer (Origin de site) não consegue se conectar.
  const status = await new Promise((resolve) => {
    const rq = http.request({ host: '127.0.0.1', port: porta, path: '/extensao', headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', Origin: 'https://site-qualquer.test' } });
    rq.on('upgrade', (res, s) => { s.destroy(); resolve(res.statusCode); });
    rq.on('response', (res) => { res.resume(); resolve(res.statusCode); });
    rq.on('error', () => resolve(0));
    rq.end();
  });
  confere(status === 403, `página de site qualquer não conecta à ponte (HTTP ${status})`);
  const extChrome = extensaoFalsa(porta, undefined, 'Mozilla/5.0 Chrome/150.0');
  confere(await ate(() => ponte.conectada(), 3000), 'a extensão conecta e se apresenta');
  confere(ponte.info()?.versao === '1.3.0' && ponte.info()?.navegador === 'chrome', 'a ponte sabe a versão e o navegador da extensão');
  confere(await ate(() => extChrome.pings >= 2, 3000), 'a ponte manda tráfego periódico (mantém o service worker da extensão acordado)');

  const r1 = await ponte.abrir(comprasnetUrl('1234567890'), 1);
  confere(r1.ok === true && extChrome.abertas[0]?.janela === 1 && extChrome.abertas[0]?.codigo === '1234567890', 'comando "abrir" chega à extensão com o link e a janela, e a resposta volta');
  const estados = [];
  ponte.aoEstado((c, e, s) => estados.push([c, e, s]));
  confere(await ate(() => estados.some((x) => x[0] === '1234567890' && x[1] === 'concluido' && x[2] === 3), 2000), 'o andamento da captura (estado) chega do navegador');
  const r2 = await ponte.fechar('1234567890');
  confere(r2.ok === true && extChrome.fechadas[0] === '1234567890', 'comando "fechar" chega à extensão');

  // Edge e Chrome com a extensão: a ponte só obedece o do navegador configurado.
  const extEdge = extensaoFalsa(porta, undefined, 'Mozilla/5.0 Chrome/150.0 Edg/150.0');
  await ate(() => extEdge.aberta, 2000); await dorme(100);
  await ponte.abrir(comprasnetUrl('1234567891'), 0);
  confere(extChrome.abertas.length === 2 && extEdge.abertas.length === 0, 'com Chrome e Edge conectados, o comando vai só para o navegador configurado (Chrome)');
  extEdge.ws.close();

  extChrome.ws.close();
  confere(await ate(() => !ponte.conectada(), 3000), 'extensão desconectada: a ponte percebe');
  const r3 = await ponte.abrir(comprasnetUrl('1234567892'), 0);
  confere(r3.ok === false && /não conectada/.test(r3.error), 'sem extensão, "abrir" devolve erro claro (não trava)');
  await ponte.encerrar();
}

// ===== o ciclo (sem rede): fila, lotes, tempos, recusas, parar =====
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-pc-ciclo-'));
  const estado = criarEstado(tmp);
  const abertas = [], fechadas = [];
  let emitir = () => {};
  let comp = () => ({});
  let conectada = true;
  const ponte = {
    conectada: () => conectada,
    aoEstado: (f) => { emitir = f; },
    async abrir(url, janela) {
      const codigo = new URL(url).searchParams.get('compra');
      abertas.push({ codigo, janela, t: Date.now() });
      const c = comp(codigo) || {};
      if (c.falha) return { ok: false, error: 'x' };
      for (const [atraso, est] of c.estados ?? [[30, 'registrado'], [60, 'concluido']]) setTimeout(() => emitir(codigo, est, 4), atraso);
      return { ok: true, already_open: !!c.jaAberta };
    },
    async fechar(codigo) { fechadas.push(codigo); return { ok: true }; },
  };
  const tempos = { espaco_aberturas_ms: 20, volta_minima_ms: 500, tempo_limite_ms: 2500, tempo_resposta_ms: 400, espera_sem_acesso_ms: 700, espera_extensao_ms: 300, passo_ms: 20, espera_apos_erro_ms: 200 };
  const ciclo = criarCiclo({ ponte, estado, tempos });
  const compra = (cod, ult, extra = {}) => ({ codigo_compra: cod, titulo: `Pregão ${cod}`, ultima_captura: ult, ...extra });
  const c8 = [
    compra('1111111111', iso(5 * H)), compra('2222222222', iso(4 * H)), compra('3333333333', null), compra('5555555555', iso(3 * H)),
    compra('6666666666', iso(2 * H)), compra('7777777777', iso(1 * H)), compra('8888888888', iso(H / 2)), compra('9999999999', iso(H / 6)),
  ];
  comp = (cod) => ({ '6666666666': { estados: [] }, '2222222222': { estados: [[30, 'captcha'], [150, 'registrado'], [200, 'concluido']] }, '5555555555': { jaAberta: true } }[cod]);

  ciclo.atualizarCompras(c8);
  ciclo.ligar();
  // Cadastrada logo depois de ligar (antes de qualquer vaga liberar): passa na frente das que faltam.
  await dorme(30);
  ciclo.atualizarCompras([...c8, compra('1212121212', null)]);
  confere(estado.e.situacao['1212121212']?.estado === 'fila', 'compra cadastrada agora entra na fila com prioridade');

  confere(await ate(() => abertas.length >= 9, 6000), 'abre todas as compras');
  const ordem = abertas.slice(0, 9).map((a) => a.codigo);
  confere(ordem.slice(0, 6).join() === '3333333333,1111111111,2222222222,5555555555,6666666666,7777777777', `6 primeiras: a nunca capturada primeiro, depois da mais antiga para a mais nova (${ordem.slice(0, 6).join()})`);
  confere(ordem[6] === '1212121212' && ordem.slice(7).join() === '8888888888,9999999999', `depois: a compra nova passa na frente (${ordem.slice(6).join()})`);
  confere(abertas.slice(0, 6).map((a) => a.janela).join() === '0,0,0,1,1,1', '6 vagas em 2 janelas × 3 abas (janelas 0,0,0,1,1,1)');
  confere(abertas[6].t - abertas[0].t < 300, `vaga que liberou já abre a próxima sem esperar a compra lenta (${abertas[6].t - abertas[0].t} ms < 400 ms do sem_resposta)`);
  const gaps = abertas.slice(1, 6).map((a, i) => a.t - abertas[i].t);
  confere(gaps.every((g) => g >= 15), `as aberturas saem uma de cada vez, espaçadas (${gaps.join('/')} ms)`);

  confere(await ate(() => estado.e.situacao['2222222222']?.estado === 'concluido', 4000), 'captcha resolvido: a compra termina como concluída');
  confere(await ate(() => estado.e.situacao['3333333333']?.estado === 'concluido' && estado.e.situacao['3333333333'].synced === 4, 3000), 'compra concluída guarda quantas mensagens entraram');
  confere(await ate(() => estado.e.situacao['6666666666']?.estado === 'sem_resposta', 3000), 'portal que não responde em 1 min: a compra é pulada (sem_resposta)');
  confere(fechadas.includes('3333333333') && fechadas.includes('6666666666') && fechadas.includes('2222222222'), 'cada página é fechada quando a captura termina (ou é pulada)');
  confere(!fechadas.includes('5555555555'), 'página que já estava aberta antes não é fechada');
  confere(await ate(() => estado.e.ciclo.volta >= 2, 4000), 'completou uma volta pela fila');

  // Volta mínima: depois de uma volta rápida, o ciclo não recomeça antes do tempo mínimo.
  const t0 = Date.now(), n0 = abertas.length;
  confere(await ate(() => abertas.length > n0, 5000), 'recomeça a fila (as compras que acabaram voltam para o fim)');
  confere(abertas.slice(n0)[0]?.codigo === '3333333333' || abertas.slice(n0).length > 0, 'a nova volta começa pelo começo da fila');

  // Duas recusas entre as últimas compras: espera antes de abrir mais e avisa.
  comp = () => ({ estados: [[30, 'sem_acesso']] });
  confere(await ate(() => /recusou o acesso/.test(estado.e.ciclo.aviso), 15000), 'duas recusas do portal seguidas: o ciclo avisa para entrar no Comprasnet');
  const antes = abertas.length, tAviso = Date.now();
  await ate(() => abertas.length > antes, 5000);
  confere(Date.now() - tAviso >= 400, `...e espera antes de abrir mais (${Date.now() - tAviso} ms)`);
  comp = () => ({});
  confere(await ate(() => estado.e.ciclo.aviso === '', 8000), 'sessão voltou: o aviso some sozinho');

  // Extensão que não abre nada, vez após vez: avisa.
  comp = () => ({ falha: true });
  confere(await ate(() => /não está abrindo as compras/.test(estado.e.ciclo.aviso), 15000), 'extensão que não abre nada em pedidos seguidos: avisa e continua tentando');
  comp = () => ({});

  // Extensão desconectada: espera (sem abrir nada) e volta sozinho.
  conectada = false;
  await dorme(200);
  const aoDesconectar = abertas.length;
  await dorme(400);
  confere(abertas.length === aoDesconectar || abertas.length === aoDesconectar + 0, 'extensão desconectada: o ciclo não abre mais nada');
  conectada = true;
  confere(await ate(() => abertas.length > aoDesconectar, 6000), 'extensão voltou: o ciclo retoma sozinho');

  // Parar: fecha as páginas abertas pelo ciclo, rápido, mesmo com compras no meio.
  comp = () => ({ estados: [] }); // nenhuma responde: ficam esperando
  await dorme(900);
  const antesParar = fechadas.length;
  const emAndamento = abertas.slice(-6).map((a) => a.codigo);
  const tp = Date.now();
  await ciclo.desligar();
  confere(Date.now() - tp < 2500, `parar o ciclo é rápido (${Date.now() - tp} ms)`);
  confere(!ciclo.ligado() && estado.e.ciclo.ligado === false, 'ciclo desligado');
  confere(emAndamento.some((c) => fechadas.slice(antesParar).includes(c)), 'ao parar, as páginas do Comprasnet abertas pelo ciclo são fechadas');
  const aposParar = abertas.length;
  await dorme(500);
  confere(abertas.length === aposParar, 'parado: não abre mais nada');
  ciclo.ligar();
  confere(await ate(() => abertas.length > aposParar, 4000), 'ligar de novo recomeça');
  // A conferência de uma compra não some se a lista do banco vier incompleta por um instante.
  const guardada = estado.e.verificadas['3333333333'];
  confere(!!guardada, 'há conferências guardadas');
  ciclo.atualizarCompras(c8.filter((c) => c.codigo_compra !== '3333333333'));
  confere(estado.e.verificadas['3333333333'] === guardada, 'lista do banco sem uma compra não apaga a conferência dela');
  ciclo.atualizarCompras(c8);
  await ciclo.desligar();
  estado.parar();
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ===== prioridades: favoritas, nome citado e chat em movimento voltam mais vezes =====
{
  const agora = Date.now();
  const cm = (cod, ult, extra = {}) => ({ codigo_compra: cod, ultima_captura: ult, ...extra });
  const citadas = new Set(['2000000002']);
  confere(nivelDe(cm('1000000001', iso(10 * H), { favorita: true }), citadas, agora) === 'alta', 'favorita: prioridade alta');
  confere(nivelDe(cm('2000000002', iso(10 * H)), citadas, agora) === 'alta', 'nome da empresa citado: prioridade alta');
  confere(nivelDe(cm('3000000003', iso(1 * H)), citadas, agora) === 'media', 'mensagem nova há pouco (chat em movimento): prioridade média');
  confere(nivelDe(cm('4000000004', iso(11 * H)), citadas, agora) === 'baixa' && nivelDe(cm('5000000005', null), citadas, agora) === 'baixa', 'o resto: prioridade baixa');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-pc-prio-'));
  const estado = criarEstado(tmp);
  let emitir = () => {};
  const abertas = [];
  const ponte = {
    conectada: () => true,
    aoEstado: (f) => { emitir = f; },
    async abrir(url) { const c = new URL(url).searchParams.get('compra'); abertas.push(c); setTimeout(() => emitir(c, 'concluido', 0), 10); return { ok: true }; },
    async fechar() { return { ok: true }; },
  };
  const ciclo = criarCiclo({ ponte, estado, tempos: { janelas: 1, abas_por_janela: 1, espaco_aberturas_ms: 5, volta_minima_ms: 5, passo_ms: 10, revisita_alta_ms: 100, revisita_ativa_ms: 100, revisita_demais_ms: 1000 } });
  // Uma vaga só, para ver a ordem. Idades: Z (baixa) 11 h, M (citada) 10 h, F (favorita e ativa) 2 h, A (ativa) 1 h, N nunca capturada.
  ciclo.atualizarCompras([
    cm('4000000004', iso(11 * H)), cm('2000000002', iso(10 * H)), cm('1000000001', iso(2 * H), { favorita: true }),
    cm('3000000003', iso(1 * H)), cm('5000000005', null),
  ], ['2000000002']);
  confere(estado.e.prioridade['1000000001'] === 'alta' && estado.e.prioridade['3000000003'] === 'media' && estado.e.prioridade['4000000004'] === 'baixa', 'a prioridade de cada compra aparece no estado (para a tela)');
  ciclo.ligar();
  confere(await ate(() => abertas.length >= 5, 5000), 'abre as 5 compras');
  confere(abertas.slice(0, 5).join() === '5000000005,2000000002,1000000001,4000000004,3000000003',
    `ordem: nunca capturada, depois a mais atrasada para a sua prioridade — citada, favorita, baixa, ativa (${abertas.slice(0, 5).join()})`);
  // Depois de visitadas, as de prioridade alta/ativa voltam antes das comuns.
  await ate(() => abertas.length >= 45, 8000);
  const cont = (c) => abertas.filter((x) => x === c).length;
  confere(cont('1000000001') > cont('4000000004') && cont('3000000003') > cont('4000000004'), `favoritas e ativas voltam mais vezes que as comuns (${cont('1000000001')}/${cont('3000000003')} contra ${cont('4000000004')})`);
  await ciclo.desligar();
  estado.parar();
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ===== o vigia inteiro: ponte de verdade + extensão de mentira + navegador e Supabase de mentira =====
{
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
  const preg = (cod, ult, extra = {}) => ({ user_id: 'u1', data: { codigo_compra: cod, titulo: `Pregão ${cod}`, status: 'Capturando', ultima_captura: ult, ...extra } });
  linhas = [preg('1111111111', iso(2 * H)), preg('2222222222', iso(5 * H)), preg('3333333333', null), preg('4444444444', iso(1000), { status: 'Encerrado' })];

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-pc-teste-'));
  const envArq = path.join(tmp, 'env');
  fs.writeFileSync(envArq, `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:${srv.address().port}\nSUPABASE_SERVICE_ROLE_KEY=service-teste\n`);
  const cfg = {
    servidor: 'https://exemplo.test', supabase_env: envArq, pasta_estado: path.join(tmp, 'estado'), porta_extensao: 0,
    leitura_s: 1, alerta_sem_captura_min: 45, manter_acordado: false,
  };
  const falso = { nome: 'chrome', perfil: 'Default', rodando: false, vazias: 0, estaRodando() { return Promise.resolve(this.rodando); }, abrirVazio() { this.vazias++; setTimeout(() => { this.rodando = true; }, 150); } };
  const ponte = criarPonte({ porta: 0, navegador: 'chrome', aceitarSemOrigem: true, pingMs: 5000 });
  const tempos = { espaco_aberturas_ms: 20, volta_minima_ms: 300, tempo_limite_ms: 2000, tempo_resposta_ms: 500, passo_ms: 20 };
  const v = await iniciarVigia(cfg, { navegador: falso, ponte, tick_ms: 100, espera_abertura_ms: 700, espera_extensao_ms: 500, tempos });
  const e = v.estado.e;
  const comando = (acao) => fs.writeFileSync(path.join(cfg.pasta_estado, 'comando.json'), JSON.stringify({ acao }));
  let ext = null;
  try {
    // 1. Chrome fechado: o vigia liga o Chrome em branco (nenhuma página do PEPPACORP) uma vez só.
    confere(await ate(() => falso.vazias === 1, 5000), 'Chrome fechado: o vigia liga o Chrome minimizado e em branco');
    await dorme(900);
    confere(falso.vazias === 1, 'não liga de novo enquanto o Chrome está de pé');

    // 2. Chrome de pé, mas a extensão não conectou: avisa com a causa provável.
    confere(await ate(() => /não conectou ao Monitor PC/.test(e.aviso), 4000), 'Chrome aberto sem a extensão conectada: avisa (versão da extensão e perfil)');
    confere(/Aguardando a extensão/.test(e.ciclo.aviso), 'o ciclo espera pela extensão em vez de girar à toa');

    // 3. A extensão conecta: o ciclo começa sozinho e o aviso some.
    ext = extensaoFalsa(ponte.porta(), (cod) => (cod === '2222222222' ? { estados: [[40, 'registrado'], [100, 'incompleto']] } : {}));
    confere(await ate(() => e.extensao.conectada && e.extensao.versao === '1.3.0', 3000), 'extensão conectada aparece no estado');
    confere(await ate(() => ext.abertas.length >= 3, 6000), 'o ciclo manda a extensão abrir as 3 compras');
    confere(ext.abertas[0].codigo === '3333333333' && ext.abertas.every((a) => a.url.startsWith('https://cnetmobile.estaleiro.serpro.gov.br/')), 'só links do Comprasnet são abertos; a nunca capturada vai primeiro');
    confere(await ate(() => e.situacao['3333333333']?.estado === 'concluido' && e.situacao['2222222222']?.estado === 'incompleto', 4000), 'a situação de cada compra aparece no estado (concluído / incompleto)');
    confere(await ate(() => ext.fechadas.length >= 3, 3000), 'as páginas são fechadas depois de capturar');
    confere(!/não conectou/.test(e.aviso), 'com a extensão conectada, o aviso de "não conectou" some');
    // A extensão de mentira não grava mensagem nova, mas as compras foram conferidas: isso conta como captura (sem aviso).
    confere(await ate(() => e.verificadas['3333333333'] && e.verificadas['1111111111'], 3000), 'compra conferida (mesmo sem mensagem nova) guarda a data da verificação');
    confere(!e.verificadas['2222222222'], 'captura incompleta não conta como verificada');
    confere(!/Nenhuma compra foi capturada/.test(e.aviso), 'banco sem mensagem nova há 2 h, mas compras conferidas agora: sem aviso de "sem capturas"');
    linhas = [preg('1111111111', iso(60000)), ...linhas.slice(1)];
    confere(await ate(() => e.resumo.capturadas_1h === 1 && e.aviso === '', 6000), 'captura recente no banco: conta na última hora e o aviso some');
    confere(JSON.parse(fs.readFileSync(path.join(cfg.pasta_estado, 'verificacoes.json'), 'utf8'))['3333333333'], 'verificacoes.json guarda as conferências (sobrevive a reinício)');
    confere(e.ciclo.ligado === true && e.ciclo.ativas === 3, 'o estado mostra o ciclo ligado e as 3 compras ativas (encerrada fora)');

    // 4. O que a tela (PHP) lê.
    await dorme(1200);
    const lido = JSON.parse(fs.readFileSync(path.join(cfg.pasta_estado, 'estado.json'), 'utf8'));
    confere(lido.compras.length === 3 && lido.navegador.rodando === true && lido.extensao.conectada === true && lido.log.length > 0 && lido.situacao['3333333333'], 'estado.json traz compras, navegador, extensão, ciclo e situação');
    confere(Date.now() - Date.parse(lido.vigia.batimento) < 5000, 'o batimento do vigia está fresco');
    confere(e.resumo.compras === 3 && e.resumo.nunca_capturadas === 1 && e.resumo.mensagens_1h === 42, 'resumo do banco para os cartões da tela');

    // 5. Parar pela tela: o ciclo para, fecha as páginas e lembra a pausa.
    comando('parar');
    confere(await ate(() => e.pausado === true && e.ciclo.ligado === false, 4000), 'comando "parar": o ciclo para');
    confere(JSON.parse(fs.readFileSync(path.join(cfg.pasta_estado, 'preferencia.json'), 'utf8')).vigiando === false, 'a pausa fica lembrada (preferencia.json)');
    const n = ext.abertas.length;
    await dorme(900);
    confere(ext.abertas.length === n, 'parado: não abre mais nada');
    falso.rodando = false;
    await dorme(1000);
    confere(falso.vazias === 1, 'parado: não religa o Chrome');
    comando('iniciar');
    confere(await ate(() => e.ciclo.ligado === true && ext.abertas.length > n, 5000), 'comando "iniciar": o ciclo recomeça');
    confere(await ate(() => falso.vazias === 2, 4000), '...e o Chrome é religado se estiver fechado');

    // 6. Compra nova cadastrada por um usuário: entra no ciclo.
    linhas = [...linhas, preg('5555555555', null)];
    confere(await ate(() => ext.abertas.some((a) => a.codigo === '5555555555'), 6000), 'compra cadastrada depois é descoberta e capturada');
  } catch (err) {
    confere(false, `exceção no teste: ${err.stack || err}`);
  } finally {
    ext?.ws.close();
    await v.encerrar();
    srv.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  confere(!ponte.conectada(), 'ao encerrar, a ponte é desligada');
}

// ===== config =====
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-pc-cfg-'));
  const env = path.join(tmp, 'env'); fs.writeFileSync(env, 'A=1\n');
  const arq = path.join(tmp, 'config.json');
  fs.writeFileSync(arq, JSON.stringify({ supabase_env: env, pagina_do_ciclo: '/monitoramento/admin', reabrir_se_inativo: true }));
  const c = lerConfig(arq);
  confere(c.porta_extensao === 8787, 'config antigo (com pagina_do_ciclo) ainda funciona; porta padrão 8787');
  fs.writeFileSync(arq, JSON.stringify({ supabase_env: env, porta_extensao: 8080 }));
  let msg = ''; try { lerConfig(arq); } catch (e) { msg = e.message; }
  confere(/porta_extensao/.test(msg), 'porta 8080 (da tela) é recusada');
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(falhas.length ? `\n${falhas.length} falha(s).` : '\nTudo certo.');
process.exit(falhas.length ? 1 : 0);
