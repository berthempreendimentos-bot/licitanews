// PEPPACORP Monitor — service worker.
// Entrega as mensagens capturadas ao PEPPACORP:
//  1. POST {servidor}/api/monitoramento/ingest com a chave de ingestão (modo nuvem, Supabase).
//  2. Se o servidor estiver em modo demonstração (503), entrega à aba do PEPPACORP aberta
//     neste navegador (ponte), que grava nos dados locais com as mesmas regras.

const BRIDGE_HOSTS = /^(http:\/\/(localhost|127\.0\.0\.1|[^/]+\.localhost|192\.168\.18\.28)(:\d+)?|https:\/\/[^/]+\.vercel\.app)\//;
let servidorOrigem = null;
chrome.storage.local.get('peppa_server').then((c) => { if (c && c.peppa_server) servidorOrigem = originOf(c.peppa_server); });
chrome.storage.onChanged.addListener((m, area) => { if (area === 'local' && m.peppa_server) servidorOrigem = originOf(m.peppa_server.newValue || ''); });
const ehPeppacorp = (url) => !!url && (BRIDGE_HOSTS.test(url) || (!!servidorOrigem && originOf(url) === servidorOrigem));

async function getConfig() {
  const cfg = await chrome.storage.local.get(['peppa_server', 'peppa_key', 'peppa_user_id']);
  let server = (cfg && cfg.peppa_server) ? String(cfg.peppa_server).trim().replace(/\/+$/, '') : '';
  if (!server) {
    try {
      const tabs = await chrome.tabs.query({});
      const peppa = tabs.find((t) => ehPeppacorp(t.url));
      if (peppa && peppa.url) server = originOf(peppa.url) || '';
    } catch (e) {}
  }
  if (!server) server = 'http://localhost:3000';
  return {
    peppa_server: server,
    peppa_key: cfg && cfg.peppa_key,
    peppa_user_id: (cfg && cfg.peppa_user_id) || '',
  };
}

function originOf(url) {
  try { return new URL(url).origin; } catch (e) { return null; }
}

async function viaServer(cfg, codigo, messages) {
  const r = await fetch(cfg.peppa_server.replace(/\/+$/, '') + '/api/monitoramento/ingest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-ingest-key': cfg.peppa_key },
    body: JSON.stringify({ codigo_compra: codigo, messages: messages }),
  });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { /* resposta não-JSON */ }
  return { status: r.status, data: data };
}

/** Domínio fora do manifesto: registra a ponte nele (precisa da permissão concedida no popup). */
async function registrarPonte(server) {
  const origem = originOf(server);
  if (!origem || BRIDGE_HOSTS.test(origem + '/')) return;
  if (!(await chrome.permissions.contains({ origins: [origem + '/*'] }))) return;
  await chrome.scripting.unregisterContentScripts({ ids: ['ponte-dominio'] }).catch(() => {});
  await chrome.scripting.registerContentScripts([{ id: 'ponte-dominio', matches: [origem + '/*'], js: ['bridge.js'], runAt: 'document_start' }]);
}

async function viaBridge(cfg, codigo, messages) {
  const origin = originOf(cfg.peppa_server);
  // As mensagens (e a chave) só vão para a aba do endereço configurado ou para o PEPPACORP local
  // (ex.: o sistema mudou de porta). Nunca para outro site *.vercel.app: qualquer um publica lá.
  const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1|[^/]+\.localhost|192\.168\.18\.28)(:\d+)?\//;
  const tabs = (await chrome.tabs.query({})).filter((t) => t.url && (originOf(t.url) === origin || (LOCAL.test(t.url) && LOCAL.test(origin + '/'))));
  // Primeiro a aba do endereço configurado. Cada aba confere a chave antes de gravar.
  tabs.sort((a, b) => (originOf(b.url) === origin) - (originOf(a.url) === origin));
  let lastError = null;
  const msg = { action: 'peppa_bridge_ingest', key: cfg.peppa_key, codigo_compra: codigo, messages: messages };
  for (const tab of tabs) {
    let resp = null;
    try {
      resp = await chrome.tabs.sendMessage(tab.id, msg);
    } catch (e) {
      // Aba aberta antes da instalação/atualização: injeta a ponte e tenta de novo.
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['bridge.js'] });
        resp = await chrome.tabs.sendMessage(tab.id, msg);
      } catch (e2) { /* não é o PEPPACORP ou a aba não aceita scripts */ }
    }
    if (resp && resp.ok) return resp;
    if (resp) lastError = resp.error;
  }
  if (lastError) return { ok: false, error: lastError };
  if (!tabs.length) return { ok: false, error: 'abra o PEPPACORP (' + origin + ') neste navegador' };
  return { ok: false, error: 'recarregue a aba do PEPPACORP (F5)' };
}

async function ingest(codigo, messages) {
  const cfg = await getConfig();
  if (!cfg.peppa_server || !cfg.peppa_key) return { ok: false, error: 'extensão não conectada' };
  let res;
  try {
    res = await viaServer(cfg, codigo, messages);
  } catch (e) {
    return { ok: false, error: 'PEPPACORP fora do ar (' + (e && e.message || e) + ')' };
  }
  if (res.status === 503 || res.status === 401) {
    const b = await viaBridge(cfg, codigo, messages);
    if (b.ok) {
      b.via = 'ponte';
      return b;
    }
  }
  if (res.status === 401) return { ok: false, error: 'token inválido' };
  if (res.status < 200 || res.status >= 300) return { ok: false, error: (res.data && res.data.error) || 'HTTP ' + res.status };
  return { ok: true, via: 'servidor', data: res.data || {} };
}

// Abas de compra abertas aqui: aba -> código da compra. Quando o portal recusa o acesso, ele
// redireciona a aba para /acesso-nao-autorizado (sem o código na URL) e só assim dá para saber qual era.
async function abasLembradas() {
  return (await chrome.storage.session.get('peppa_abas')).peppa_abas || {};
}
// Uma alteração de cada vez: várias abas abrindo/fechando juntas não podem sobrescrever umas às outras.
let filaAbas = Promise.resolve();
function alterarAbas(fn) {
  filaAbas = filaAbas.then(async () => {
    const m = await abasLembradas();
    if (fn(m) !== false) await chrome.storage.session.set({ peppa_abas: m });
  }).catch(() => {});
  return filaAbas;
}
function lembrarAba(tabId, code) {
  return alterarAbas((m) => { m[tabId] = code; });
}
chrome.tabs.onRemoved.addListener((tabId) => {
  alterarAbas((m) => { if (!(tabId in m)) return false; delete m[tabId]; });
});

// Sessão do gov.br expirada ou verificação recusada: avisa o ciclo do administrador.
const SEM_ACESSO = /^https:\/\/cnetmobile\.estaleiro\.serpro\.gov\.br\/.*\/(acesso-nao-autorizado|sessao-encerrada)/;
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (!info.url || !SEM_ACESSO.test(info.url)) return;
  const code = (await abasLembradas())[tabId];
  if (code) avisarEstado(code, 'sem_acesso', 0);
});

// Andamento da captura de uma compra: repassa ao Monitor PC (ciclo do administrador no PC) e às
// abas do PEPPACORP (ciclo da página, o modo antigo).
function avisarEstado(codigo, estado, synced) {
  pcEnviar({ tipo: 'estado', codigo: codigo, estado: estado, synced: synced });
  chrome.tabs.query({}).then((tabs) => {
    for (const t of tabs) {
      if (ehPeppacorp(t.url)) chrome.tabs.sendMessage(t.id, { action: 'peppa_capture_state', codigo_compra: codigo, estado: estado, synced: synced }).catch(() => {});
    }
  });
}

// Pede às abas da compra que avisem de novo o estado da captura.
// Aba com o script antigo (extensão atualizada depois que ela abriu) não responde: recarrega.
function resetarCaptura(code) {
  return chrome.tabs.query({}).then((tabs) => {
    for (const t of tabs) {
      if (!t.url || t.url.indexOf('cnetmobile.estaleiro.serpro.gov.br') === -1 || t.url.indexOf('compra=' + code) === -1) continue;
      chrome.tabs.sendMessage(t.id, { action: 'peppa_capture_reset', codigo_compra: code }).catch(() => chrome.tabs.reload(t.id).catch(() => {}));
    }
  });
}

// Fecha as abas da compra (o ciclo do administrador fecha as que ele mesmo abriu).
async function fecharCompra(code) {
  if (!/^\d{10,}$/.test(code)) return { ok: false };
  const [tabs, lembradas] = await Promise.all([chrome.tabs.query({}), abasLembradas()]);
  // Inclui as abas que o portal redirecionou (ex.: acesso não autorizado), já sem o código na URL.
  const ids = tabs.filter((t) => lembradas[t.id] === code || (t.url && t.url.indexOf('cnetmobile.estaleiro.serpro.gov.br') !== -1 && t.url.indexOf('compra=' + code) !== -1)).map((t) => t.id);
  if (ids.length) await chrome.tabs.remove(ids).catch(() => {});
  return { ok: true, closed: ids.length };
}

// ===== Monitor PC (sistema à parte que roda o ciclo) =====
// O ciclo do administrador roda no programa Monitor PC, não numa página do PEPPACORP. Este cliente se
// conecta ao servidor local dele (ws://127.0.0.1:porta/extensao); ele manda abrir/fechar as páginas
// do Comprasnet e esta extensão devolve o andamento da captura. Sem o Monitor PC ligado, nada muda.
// A conexão tem tráfego a cada ~20 s (ping do Monitor PC): isso mantém o service worker acordado.
const PC_PORTA_PADRAO = 8787;
let pcWs = null;
async function pcPorta() {
  const c = await chrome.storage.local.get('peppa_pc_porta');
  const n = Number(c && c.peppa_pc_porta);
  return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : PC_PORTA_PADRAO;
}
const pcConectado = () => !!pcWs && pcWs.readyState === 1;
function pcEnviar(obj) {
  if (!pcConectado()) return false;
  try { pcWs.send(JSON.stringify(obj)); return true; } catch (e) { return false; }
}
function pcConectar() {
  if (pcWs && (pcWs.readyState === 0 || pcWs.readyState === 1)) return;
  pcPorta().then((porta) => {
    if (pcWs && (pcWs.readyState === 0 || pcWs.readyState === 1)) return;
    let ws;
    try { ws = new WebSocket('ws://127.0.0.1:' + porta + '/extensao'); } catch (e) { return; }
    pcWs = ws;
    ws.onopen = () => pcEnviar({ tipo: 'ola', versao: chrome.runtime.getManifest().version, ua: navigator.userAgent });
    ws.onmessage = (ev) => { pcComando(ev.data).catch(() => {}); };
    ws.onclose = () => { if (pcWs === ws) pcWs = null; };
    ws.onerror = () => {};
  }).catch(() => {});
}
async function pcComando(texto) {
  let m;
  try { m = JSON.parse(texto); } catch (e) { return; }
  if (!m || typeof m !== 'object') return;
  if (m.acao === 'ping') { pcEnviar({ tipo: 'pong' }); return; }
  let r;
  try {
    if (m.acao === 'abrir') {
      r = await openComprasnet(String(m.url || ''), false, Number.isInteger(m.janela) ? m.janela : 0);
      // Compra que já estava aberta: o script dela só avisa os estados novos se pedirmos de novo.
      if (r && r.ok && r.already_open) resetarCaptura(new URL(m.url).searchParams.get('compra'));
    } else if (m.acao === 'fechar') {
      r = await fecharCompra(String(m.codigo || ''));
    } else {
      r = { ok: false, error: 'comando desconhecido' };
    }
  } catch (e) {
    r = { ok: false, error: String(e && e.message || e) };
  }
  pcEnviar(Object.assign({ tipo: 'resultado', id: m.id }, r));
}
pcConectar(); // cada vez que o service worker acorda
chrome.runtime.onStartup.addListener(pcConectar);

// Aviso (no máximo 1 a cada 10 min) quando alguém liga o ciclo da página com o Monitor PC já rodando o ciclo.
let avisoCicloDuploEm = 0;
function avisarCicloDuplo() {
  if (Date.now() - avisoCicloDuploEm < 600000) return;
  avisoCicloDuploEm = Date.now();
  chrome.notifications.create('peppa-ciclo-duplo', {
    type: 'basic', iconUrl: 'icon.png', priority: 1,
    title: 'O ciclo já roda no Monitor PC',
    message: 'Dois ciclos abririam as mesmas compras em dobro e o Comprasnet recusa acessos em excesso. Pare o ciclo da página (botão Parar).',
  });
}

// Abre o acompanhamento da compra numa janela minimizada e sem som, reaproveitada
// para todas as compras. Se a compra já estiver aberta em alguma aba, não abre de novo.
// show = true (botão "Abrir no Comprasnet"): mostra a aba para a pessoa ver o portal.
// janela = 0, 1, 2… (ciclo do administrador): cada número tem a sua janela minimizada.
async function openComprasnet(url, show, janela) {
  let u;
  try { u = new URL(url); } catch (e) { return { ok: false, error: 'link inválido' }; }
  const code = u.searchParams.get('compra');
  if (u.hostname !== 'cnetmobile.estaleiro.serpro.gov.br' || !/^\d{10,}$/.test(code || '')) return { ok: false, error: 'link inválido' };
  const tabs = await chrome.tabs.query({});
  const open = tabs.find((t) => t.url && t.url.indexOf('compra=' + code) !== -1);
  if (open) {
    await lembrarAba(open.id, code);
    if (show) {
      await chrome.windows.update(open.windowId, { state: 'normal', focused: true });
      await chrome.tabs.update(open.id, { active: true });
    }
    return { ok: true, already_open: true, shown: !!show };
  }
  if (show) {
    const tab = await chrome.tabs.create({ url: url, active: true });
    await lembrarAba(tab.id, code);
    await chrome.windows.update(tab.windowId, { focused: true });
    return { ok: true, shown: true };
  }
  const chave = Number.isInteger(janela) && janela >= 0 ? 'peppa_window_' + janela : 'peppa_window';
  const salvo = (await chrome.storage.session.get(chave))[chave];
  if (salvo) {
    try {
      await chrome.windows.get(salvo);
      const tab = await chrome.tabs.create({ windowId: salvo, url: url, active: false });
      await lembrarAba(tab.id, code);
      await chrome.tabs.update(tab.id, { muted: true });
      return { ok: true };
    } catch (e) { /* janela fechada (pelo usuário ou ao fechar a última aba): cria outra */ }
  }
  const w = await chrome.windows.create({ url: url, state: 'minimized' });
  await chrome.storage.session.set({ [chave]: w.id });
  if (w.tabs && w.tabs[0]) {
    await lembrarAba(w.tabs[0].id, code);
    await chrome.tabs.update(w.tabs[0].id, { muted: true });
  }
  return { ok: true };
}

// ===== Avisos: pop-up do Windows e alarme sonoro =====
// A configuração (quais eventos, som, volume, repetir) vem do PEPPACORP junto com a resposta da ingestão.
const ALARME_PADRAO = { popup: true, som: true, tipo_som: 'sirene', volume: 0.8, repetir: true };

async function ensureOffscreen() {
  const ctxs = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (ctxs.length) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html', reasons: ['AUDIO_PLAYBACK'], justification: 'Alarme sonoro de mensagens do pregão',
  });
}

async function setAlarmState(on) {
  await chrome.storage.session.set({ peppa_alarm_on: on });
  chrome.action.setBadgeText({ text: on ? '!' : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
  // Avisa as abas do PEPPACORP (mostram a faixa "Silenciar alarme").
  const tabs = await chrome.tabs.query({});
  for (const t of tabs) {
    if (ehPeppacorp(t.url)) chrome.tabs.sendMessage(t.id, { action: 'peppa_alarm_state', on: on }).catch(() => {});
  }
}

async function startAlarm(cfg) {
  await ensureOffscreen();
  await chrome.runtime.sendMessage({ target: 'offscreen', action: 'play', tipo: cfg.tipo_som, volume: cfg.volume, repetir: cfg.repetir });
  await setAlarmState(true);
}

async function stopAlarm() {
  chrome.runtime.sendMessage({ target: 'offscreen', action: 'stop' }).catch(() => {});
  await setAlarmState(false);
}

// ===== Quem toca cada aviso: a página ou a extensão =====
// Todo aviso é gravado no banco com um id. A página do PEPPACORP, se estiver aberta, o recebe em tempo real
// e toca na hora; a extensão (resposta da ingestão ou busca a cada 30 s) é a reserva. Quem "reivindicar"
// o id primeiro toca; o outro não toca de novo.
const TRATADOS_MAX = 300;
let tratadosFila = Promise.resolve();

function reivindicar(id, claim) {
  const r = tratadosFila.then(async () => {
    const { peppa_disparos_tratados: lista = [] } = await chrome.storage.local.get('peppa_disparos_tratados');
    if (lista.includes(id)) return 'ja_tocou';
    if (!claim) return 'nao_reivindicado';
    lista.push(id);
    await chrome.storage.local.set({ peppa_disparos_tratados: lista.slice(-TRATADOS_MAX) });
    return 'liberado';
  });
  tratadosFila = r.catch(() => {});
  return r;
}

async function avisar(codigo, data) {
  const cfg = Object.assign({}, ALARME_PADRAO, (data && data.alertas) || {});
  let lista = (data && data.disparos) || null;
  // Servidor antigo (sem "disparos"): avisa só as menções, como antes.
  if (!lista) {
    lista = ((data && data.mentions) || []).map((m) => ({
      tipo: 'Menção', titulo: 'Menção a "' + (m.termo_encontrado || '') + '" — compra ' + codigo, mensagem: m.texto,
    }));
  }
  // Avisos que a página já tocou (ou que a extensão já tocou antes) ficam de fora.
  const novos = [];
  for (const d of lista) {
    if (d && d.id && (await reivindicar(d.id, true)) === 'ja_tocou') continue;
    novos.push(d);
  }
  lista = novos;
  if (!lista.length) return;
  if (cfg.popup) {
    const um = lista.length === 1;
    chrome.notifications.create('peppa-' + codigo + '-' + Date.now(), {
      type: 'basic', iconUrl: 'icon.png', priority: 2, requireInteraction: true,
      title: um ? lista[0].titulo : lista.length + ' avisos novos — compra ' + codigo,
      message: um
        ? String(lista[0].mensagem || '').slice(0, 200)
        : lista.slice(0, 3).map((d) => '• ' + d.tipo + ': ' + String(d.mensagem || '').slice(0, 60)).join('\n'),
      buttons: cfg.som ? [{ title: '🔇 Silenciar alarme' }] : [],
    });
  }
  if (cfg.som) startAlarm(cfg).catch(() => {});
}

// ===== Alarme para todos os usuários =====
// Quem captura é a extensão do administrador. A de cada usuário busca aqui, a cada 30 s,
// os avisos das licitações dele e toca o alarme / mostra o pop-up.
chrome.alarms.create('peppa-avisos', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name !== 'peppa-avisos') return;
  pcConectar(); // reconecta ao Monitor PC se a conexão caiu (ele reinicia, o worker é desligado…)
  buscarAvisos().catch(() => {});
});

async function buscarAvisos() {
  const cfg = await getConfig();
  if (!cfg.peppa_server || !cfg.peppa_key) return;
  const { peppa_avisos_desde: desde, peppa_avisos_id: idCursor } = await chrome.storage.local.get(['peppa_avisos_desde', 'peppa_avisos_id']);
  // O cursor é composto: o `desde` (created_at cru do banco) e o id da última linha.
  // Só o `desde` perde os avisos que nasceram no mesmo instante.
  const q = [];
  if (desde) q.push('desde=' + encodeURIComponent(desde));
  if (idCursor) q.push('id=' + encodeURIComponent(idCursor));
  const url = cfg.peppa_server.replace(/\/+$/, '') + '/api/monitoramento/avisos' + (q.length ? '?' + q.join('&') : '');
  const headers = { 'x-ingest-key': cfg.peppa_key };
  // A chave de ingestão pode ser compartilhada por várias contas: o id diz de quem são os avisos.
  if (cfg.peppa_user_id) headers['x-user-id'] = cfg.peppa_user_id;
  const r = await fetch(url, { headers });
  if (!r.ok) return;
  const d = await r.json();
  const guardado = {};
  if (d.desde) guardado.peppa_avisos_desde = d.desde;
  if (d.id !== undefined) guardado.peppa_avisos_id = d.id;
  if (Object.keys(guardado).length) await chrome.storage.local.set(guardado);
  const porCompra = {};
  for (const x of d.disparos || []) {
    // Na união (sem id de usuário), cada aviso traz a configuração do seu dono.
    (porCompra[x.codigo_compra] = porCompra[x.codigo_compra] || []).push(x);
  }
  for (const codigo of Object.keys(porCompra)) {
    // Cada aviso é avisado com a SUA configuração (som, volume, eventos).
    for (const dsp of porCompra[codigo]) {
      avisar(codigo, { disparos: [dsp], alertas: dsp.alertas || d.alertas });
    }
  }
}

// Clicar no pop-up (ou no botão) silencia; o clique no corpo do aviso abre a página de Alertas do PEPPACORP
// para o usuário conferir (usa a aba do sistema que já estiver aberta, ou abre uma nova).
chrome.notifications.onButtonClicked.addListener(() => { stopAlarm(); });
chrome.notifications.onClicked.addListener(async (id) => {
  stopAlarm();
  chrome.notifications.clear(id);
  if (id.indexOf('peppa-captcha-') === 0) return;
  const tabs = (await chrome.tabs.query({})).filter((t) => ehPeppacorp(t.url));
  // Os avisos de mensagem têm id "peppa-<codigo da compra>-<hora>"; os demais só trazem o sistema para a frente.
  const ehAviso = /^peppa-\d/.test(id);
  let alvo = null;
  if (ehAviso) {
    const cfg = await getConfig();
    const base = cfg && cfg.peppa_server ? String(cfg.peppa_server).trim().replace(/\/+$/, '') : '';
    if (base) alvo = base + '/alertas';
  }
  if (tabs[0]) {
    const props = { active: true };
    if (alvo && !String(tabs[0].url || '').startsWith(alvo)) props.url = alvo;
    chrome.windows.update(tabs[0].windowId, { focused: true }).catch(() => {});
    chrome.tabs.update(tabs[0].id, props).catch(() => {});
  } else if (alvo) {
    chrome.tabs.create({ url: alvo }).catch(() => {});
  }
});

// Ao instalar/atualizar, carrega os scripts nas abas que já estavam abertas
// (sem isso seria preciso dar F5 no PEPPACORP e no Comprasnet).
chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.url) continue;
    const target = { tabId: tab.id };
    if (ehPeppacorp(tab.url)) {
      chrome.scripting.executeScript({ target, files: ['bridge.js'] }).catch(() => {});
    } else if (/^https:\/\/([^/]+\.)?gov\.br\//.test(tab.url)) {
      chrome.scripting.executeScript({ target, files: ['probe.js'], world: 'MAIN' })
        .then(() => chrome.scripting.executeScript({ target, files: ['monitor.js'] }))
        .catch(() => {});
    }
  }
});

chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (req.action === 'peppa_ingest') {
    ingest(String(req.codigo_compra || ''), Array.isArray(req.messages) ? req.messages : [])
      .then((r) => {
        if (r.ok) avisar(req.codigo_compra, r.data);
        sendResponse(r);
      })
      .catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
  if (req.action === 'peppa_save_config') {
    const key = String(req.key || '').trim();
    if (key.length < 16) {
      sendResponse({ ok: false, error: 'O token deve ter pelo menos 16 caracteres.' });
      return false;
    }
    const server = req.server ? String(req.server).trim().replace(/\/+$/, '') : null;
    const toSave = { peppa_key: key };
    if (server) toSave.peppa_server = server;
    // O id do usuário: a chave de ingestão pode ser compartilhada por várias contas.
    const userId = req.userId ? String(req.userId).trim() : '';
    if (userId) toSave.peppa_user_id = userId;
    // Outra conta/servidor: os avisos recomeçam a partir de agora.
    chrome.storage.local.remove(['peppa_avisos_desde', 'peppa_avisos_id']);
    chrome.storage.local.set(toSave, () => {
      const s = toSave.peppa_server || 'http://localhost:3000';
      registrarPonte(s).catch(() => {}).finally(() => { sendResponse({ ok: true }); buscarAvisos().catch(() => {}); });
    });
    return true;
  }
  if (req.action === 'peppa_capture_state') {
    avisarEstado(req.codigo_compra, req.estado, req.synced);
    return false;
  }
  if (req.action === 'peppa_capture_reset') {
    resetarCaptura(String(req.codigo_compra || ''));
    return false;
  }
  if (req.action === 'peppa_close') {
    fecharCompra(String(req.codigo_compra || '')).then(sendResponse).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (req.action === 'peppa_captcha' && sender.tab) {
    // O portal pediu verificação humana: mostra a aba para a pessoa resolver.
    chrome.windows.update(sender.tab.windowId, { state: 'normal', focused: true }).catch(() => {});
    chrome.tabs.update(sender.tab.id, { active: true }).catch(() => {});
    chrome.notifications.create('peppa-captcha-' + req.codigo_compra, {
      type: 'basic', iconUrl: 'icon.png', priority: 2,
      title: 'Comprasnet pediu verificação — compra ' + req.codigo_compra,
      message: 'Resolva o captcha na janela do Comprasnet para o monitor continuar capturando o chat.',
    });
    return false;
  }
  if (req.action === 'peppa_open') {
    // Com o Monitor PC conectado, é ele quem roda o ciclo: o ciclo da página (abre com "janela" numérica,
    // sem mostrar) é recusado para não abrir tudo em dobro. "Abrir no Comprasnet" (show) segue normal.
    if (pcConectado() && !req.show && Number.isInteger(req.janela) && req.janela >= 0) {
      avisarCicloDuplo();
      sendResponse({ ok: false, error: 'o ciclo roda no Monitor PC' });
      return false;
    }
    openComprasnet(String(req.url || ''), !!req.show, req.janela).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (req.action === 'peppa_claim') {
    // A página recebeu um aviso em tempo real e pergunta se pode tocar (claim) ou só se já foi tocado.
    reivindicar(String(req.id || ''), !!req.claim).then((status) => sendResponse({ status })).catch(() => sendResponse({ status: 'liberado' }));
    return true;
  }
  if (req.action === 'peppa_silence' || req.action === 'peppa_alarm_finished') {
    stopAlarm().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (req.action === 'peppa_alarm_status') {
    chrome.storage.session.get('peppa_alarm_on').then((d) => sendResponse({ on: !!d.peppa_alarm_on }));
    return true;
  }
  if (req.action === 'peppa_test_alarm') {
    const cfg = Object.assign({}, ALARME_PADRAO, req.alertas || {});
    avisar('TESTE', { alertas: cfg, disparos: [{
      tipo: 'Teste', titulo: 'Teste de alarme — PEPPACORP',
      mensagem: 'É assim que você será avisado quando chegar uma mensagem importante no chat.',
    }] });
    sendResponse({ ok: true });
    return false;
  }
  if (req.action === 'peppa_test') {
    // Uma compra que não existe só confirma que servidor e chave respondem.
    ingest('0000000000', [])
      .then(sendResponse)
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  return false;
});
