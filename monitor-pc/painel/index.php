<?php
header('Cache-Control: no-store');
?><!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Monitor PC</title>
<style>
  :root {
    --bg: #f5f5f4; --card: #fff; --txt: #1c1917; --mut: #78716c; --borda: #e7e5e4;
    --ok: #15803d; --ok-bg: #dcfce7; --aviso: #b45309; --aviso-bg: #fef3c7; --erro: #b91c1c; --erro-bg: #fee2e2;
    --info: #1d4ed8; --info-bg: #dbeafe; --cinza-bg: #e7e5e4; --btn: #1c1917; --btn-txt: #fff; --log-bg: #fafaf9;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0c0a09; --card: #1c1917; --txt: #fafaf9; --mut: #a8a29e; --borda: #44403c;
      --ok: #4ade80; --ok-bg: #14532d; --aviso: #fbbf24; --aviso-bg: #422006; --erro: #f87171; --erro-bg: #450a0a;
      --info: #93c5fd; --info-bg: #1e3a8a; --cinza-bg: #292524; --btn: #fafaf9; --btn-txt: #1c1917; --log-bg: #0c0a09;
    }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--txt); font: 14px/1.45 "Segoe UI", system-ui, sans-serif; }
  main { max-width: 1120px; margin: 0 auto; padding: 20px 16px 48px; }
  header { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-bottom: 16px; }
  h1 { font-size: 20px; margin: 0; flex: 1 1 auto; }
  h1 small { display: block; font-size: 12px; font-weight: 400; color: var(--mut); }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .05em; color: var(--mut); margin: 0 0 10px; }
  .pill { display: inline-flex; align-items: center; gap: 7px; padding: 5px 12px; border-radius: 999px; font-weight: 600; font-size: 13px; background: var(--cinza-bg); }
  .pill i { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
  .pill.ok { background: var(--ok-bg); color: var(--ok); } .pill.ok i { animation: pulsa 1.6s infinite; }
  .pill.aviso { background: var(--aviso-bg); color: var(--aviso); }
  .pill.erro { background: var(--erro-bg); color: var(--erro); }
  @keyframes pulsa { 50% { opacity: .25; } }
  button { font: inherit; font-weight: 600; border: 1px solid var(--borda); background: var(--card); color: var(--txt); padding: 7px 14px; border-radius: 8px; cursor: pointer; }
  button.principal { background: var(--btn); color: var(--btn-txt); border-color: var(--btn); }
  button:disabled { opacity: .5; cursor: default; }
  .faixa { padding: 10px 14px; border-radius: 8px; margin-bottom: 12px; font-weight: 500; }
  .faixa.aviso { background: var(--aviso-bg); color: var(--aviso); }
  .faixa.erro { background: var(--erro-bg); color: var(--erro); }
  .faixa.info { background: var(--info-bg); color: var(--info); }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 16px; }
  .card { background: var(--card); border: 1px solid var(--borda); border-radius: 10px; padding: 12px 14px; }
  .card .n { font-size: 24px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .card .r { font-size: 12px; color: var(--mut); }
  section.bloco { background: var(--card); border: 1px solid var(--borda); border-radius: 10px; padding: 14px; margin-bottom: 16px; }
  .rolagem { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 12px; color: var(--mut); font-weight: 600; padding: 6px 8px; border-bottom: 1px solid var(--borda); white-space: nowrap; }
  td { padding: 8px; border-bottom: 1px solid var(--borda); vertical-align: top; }
  tr:last-child td { border-bottom: 0; }
  td.cod { font-family: Consolas, monospace; font-size: 12.5px; white-space: nowrap; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  td small { display: block; color: var(--mut); }
  .tag { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; background: var(--cinza-bg); white-space: nowrap; }
  .tag.ok { background: var(--ok-bg); color: var(--ok); }
  .tag.ativo { background: var(--info-bg); color: var(--info); }
  .tag.aviso { background: var(--aviso-bg); color: var(--aviso); }
  .tag.erro { background: var(--erro-bg); color: var(--erro); }
  #log { font: 12px/1.5 Consolas, monospace; background: var(--log-bg); border: 1px solid var(--borda); border-radius: 8px; padding: 10px; max-height: 280px; overflow: auto; white-space: pre-wrap; word-break: break-word; }
  #log .aviso { color: var(--aviso); } #log .erro { color: var(--erro); } #log .t { color: var(--mut); }
  .vazio { color: var(--mut); padding: 14px 4px; }
  footer { color: var(--mut); font-size: 12px; margin-top: 8px; }
</style>
</head>
<body>
<main>
  <header>
    <h1>Monitor PC <small id="servidor">PEPPACORP — vigia do ciclo de monitoramento</small></h1>
    <span class="pill" id="pill"><i></i><span id="pillTxt">Conectando…</span></span>
    <button id="btnPagina" title="Abre a página do ciclo no seu Chrome (o ciclo retoma sozinho se estava ligado)">Abrir página do ciclo</button>
    <button id="btnAcao" class="principal" disabled>…</button>
  </header>

  <div id="faixas"></div>
  <div class="faixa info">A captura é feita pela extensão no seu Chrome, na página do ciclo. Aqui você acompanha o que chega ao banco de dados.</div>

  <div class="cards" id="cards"></div>

  <section class="bloco">
    <h2>Compras monitoradas <input id="busca" type="search" placeholder="Filtrar por código ou descrição" style="float:right;font:inherit;padding:4px 10px;border:1px solid var(--borda);border-radius:8px;background:var(--card);color:var(--txt);min-width:230px"></h2>
    <div class="rolagem">
      <table>
        <thead><tr><th>Compra</th><th>Descrição</th><th>Situação</th><th class="num">Mensagens</th><th>Última captura</th></tr></thead>
        <tbody id="corpo"></tbody>
      </table>
    </div>
    <div class="vazio" id="vazio" hidden>Nenhuma compra para mostrar.</div>
    <div style="margin-top:8px"><button id="btnTodas" hidden>Mostrar todas</button></div>
  </section>

  <section class="bloco">
    <h2>Registro do vigia</h2>
    <div id="log"></div>
  </section>
  <footer id="rodape"></footer>
</main>

<script>
(function () {
  'use strict';
  var LIMITE = 100;
  var ultimo = null, enviando = false, mostrarTodas = false;

  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function hora(iso) { if (!iso) return '—'; var d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleTimeString('pt-BR'); }
  function dataHora(iso) { if (!iso) return 'nunca'; var d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); }
  function duracao(ms) {
    var s = Math.max(0, Math.floor(ms / 1000)), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
    return d ? d + 'd ' + h + 'h' : h ? h + 'h ' + m + 'min' : m ? m + 'min' : s + 's';
  }
  function atras(iso) { if (!iso) return '—'; var s = (Date.now() - new Date(iso).getTime()) / 1000; return s < 5 ? 'agora' : 'há ' + duracao(s * 1000); }

  /** Rótulo da compra pela idade da última captura gravada no banco. */
  function situacao(iso) {
    if (!iso) return ['Nunca capturada', 'aviso'];
    var min = (Date.now() - new Date(iso).getTime()) / 60000;
    if (min < 10) return ['Atualizada agora', 'ok'];
    if (min < 60) return ['Atualizada há ' + Math.round(min) + ' min', 'ok'];
    if (min < 360) return ['Atualizada há ' + Math.round(min / 60) + ' h', ''];
    return ['Sem captura há ' + duracao(min * 60000), 'aviso'];
  }

  async function api(acao, opts) {
    var r = await fetch('api.php?acao=' + acao, opts);
    var d = await r.json().catch(function () { return {}; });
    if (!r.ok) throw new Error(d.erro || ('HTTP ' + r.status));
    return d;
  }

  async function comando(acao) {
    if (enviando) return;
    enviando = true; render(ultimo);
    try {
      await api('comando', { method: 'POST', headers: { 'X-Painel': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ acao: acao }) });
    } catch (e) { alert('Não consegui enviar o comando: ' + e.message); }
    enviando = false;
    setTimeout(atualizar, 700);
  }

  function render(d) {
    var pill = document.getElementById('pill'), txt = document.getElementById('pillTxt');
    var btn = document.getElementById('btnAcao'), btnPagina = document.getElementById('btnPagina');
    var faixas = document.getElementById('faixas'); faixas.textContent = '';
    if (!d) { pill.className = 'pill erro'; txt.textContent = 'Painel sem conexão'; btn.disabled = true; btn.textContent = '…'; return; }

    var e = d.estado || {}, nav = e.navegador || {}, res = e.resumo || {}, banco = e.banco || {};
    if (d.servidor) document.getElementById('servidor').textContent = 'Servidor: ' + d.servidor;

    var estadoTxt, cls, acao, rotuloBtn;
    if (!d.config_ok) { estadoTxt = 'Falta configurar'; cls = 'erro'; acao = null; rotuloBtn = 'Ligar vigia'; }
    else if (!d.online) { estadoTxt = 'Vigia desligado'; cls = ''; acao = 'iniciar'; rotuloBtn = 'Ligar vigia'; }
    else if (e.pausado) { estadoTxt = 'Pausado'; cls = 'aviso'; acao = 'iniciar'; rotuloBtn = 'Retomar'; }
    else if (nav.rodando) { estadoTxt = 'Chrome aberto'; cls = 'ok'; acao = 'parar'; rotuloBtn = 'Pausar'; }
    else { estadoTxt = 'Abrindo o Chrome…'; cls = 'aviso'; acao = 'parar'; rotuloBtn = 'Pausar'; }
    pill.className = 'pill ' + cls; txt.textContent = estadoTxt;
    btn.textContent = rotuloBtn; btn.disabled = !acao || enviando; btn.onclick = function () { if (acao) comando(acao); };
    btnPagina.disabled = enviando || !d.config_ok; btnPagina.onclick = function () { comando('abrir_pagina'); };

    function faixa(cls2, t2) { faixas.appendChild(el('div', 'faixa ' + cls2, t2)); }
    if (!d.config_ok) faixa('erro', 'Preencha o servidor no config.json (pasta monitor-pc) e recarregue esta página.');
    else if (!d.online) faixa('info', 'O vigia não está rodando. Clique em "Ligar vigia" ou execute iniciar.cmd.');
    if (d.online && e.aviso) faixa('aviso', e.aviso);
    if (d.online && e.pausado) faixa('info', 'Vigilância pausada: o Chrome não será reaberto sozinho. O ciclo que já está rodando na página continua até você pará-lo lá.');
    if (d.online && banco.ok === false) faixa('erro', 'Não consegui ler o Supabase: ' + banco.erro);

    // Cartões
    var compras = e.compras || [];
    var ult = res.ultima_captura;
    var cards = [
      [res.compras || 0, 'compras monitoradas'],
      [res.capturadas_1h || 0, 'capturadas na última hora'],
      [res.mensagens_1h == null ? '—' : res.mensagens_1h, 'mensagens gravadas na última hora'],
      [res.nunca_capturadas || 0, 'nunca capturadas'],
      [ult ? atras(ult) : '—', 'última captura'],
      [d.online ? (nav.rodando ? 'Aberto' : 'Fechado') : '—', 'Chrome' + (nav.perfil ? ' (perfil ' + nav.perfil + ')' : '')],
      [d.online && e.vigia ? duracao(Date.now() - new Date(e.vigia.iniciado).getTime()) : '—', 'vigia ligado há']
    ];
    var c = document.getElementById('cards'); c.textContent = '';
    cards.forEach(function (x) { var k = el('div', 'card'); k.appendChild(el('div', 'n', String(x[0]))); k.appendChild(el('div', 'r', x[1])); c.appendChild(k); });

    // Tabela: as capturadas mais recentemente primeiro (mostra a atividade); as nunca capturadas no fim.
    var filtro = (document.getElementById('busca').value || '').trim().toLowerCase();
    var linhas = compras.filter(function (cp) {
      return !filtro || (cp.codigo_compra + ' ' + (cp.titulo || '') + ' ' + (cp.orgao || '')).toLowerCase().indexOf(filtro) !== -1;
    }).sort(function (a, b) { return (b.ultima_captura || '').localeCompare(a.ultima_captura || ''); });
    var total = linhas.length, visiveis = mostrarTodas ? linhas : linhas.slice(0, LIMITE);
    var corpo = document.getElementById('corpo'); corpo.textContent = '';
    visiveis.forEach(function (cp) {
      var tr = el('tr'), s = situacao(cp.ultima_captura);
      tr.appendChild(el('td', 'cod', cp.codigo_compra));
      var td = el('td'); td.appendChild(document.createTextNode(cp.titulo || '—'));
      var sub = [cp.orgao, cp.uf].filter(Boolean).join(' · '); if (sub) td.appendChild(el('small', '', sub));
      if (cp.favorita) td.appendChild(el('small', '', '★ favorita'));
      tr.appendChild(td);
      td = el('td'); td.appendChild(el('span', 'tag ' + s[1], s[0]));
      if (cp.situacao_monitoramento) td.appendChild(el('small', '', cp.situacao_monitoramento));
      tr.appendChild(td);
      tr.appendChild(el('td', 'num', cp.mensagens ? String(cp.mensagens) : '—'));
      tr.appendChild(el('td', '', dataHora(cp.ultima_captura)));
      corpo.appendChild(tr);
    });
    document.getElementById('vazio').hidden = total > 0;
    var bt = document.getElementById('btnTodas');
    bt.hidden = mostrarTodas || total <= LIMITE; bt.textContent = 'Mostrar todas (' + total + ')';

    // Registro (mais novo embaixo; mantém a rolagem se a pessoa está lendo o topo)
    var logEl = document.getElementById('log'), noFim = logEl.scrollTop + logEl.clientHeight >= logEl.scrollHeight - 30;
    logEl.textContent = '';
    (e.log || []).forEach(function (l) {
      var linha = el('div', l.n === 'aviso' || l.n === 'erro' ? l.n : '');
      linha.appendChild(el('span', 't', hora(l.t) + '  ')); linha.appendChild(document.createTextNode(l.m));
      logEl.appendChild(linha);
    });
    if (noFim) logEl.scrollTop = logEl.scrollHeight;
    document.getElementById('rodape').textContent = 'Atualiza sozinho a cada 2 s · banco lido ' + (banco.lido_em ? atras(banco.lido_em) : 'ainda não') + ' · sinal do vigia: ' + (d.online ? atras(e.vigia && e.vigia.batimento) : (e.vigia ? 'desligado desde ' + dataHora(e.vigia.batimento) : 'nunca ligado'));
  }

  async function atualizar() {
    try { ultimo = await api('estado'); } catch (e2) { ultimo = null; }
    render(ultimo);
  }
  document.getElementById('busca').addEventListener('input', function () { render(ultimo); });
  document.getElementById('btnTodas').addEventListener('click', function () { mostrarTodas = true; render(ultimo); });
  atualizar();
  setInterval(atualizar, 2000);
})();
</script>
</body>
</html>
