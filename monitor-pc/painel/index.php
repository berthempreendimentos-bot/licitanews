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
  main { max-width: 1040px; margin: 0 auto; padding: 20px 16px 48px; }
  header { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-bottom: 16px; }
  h1 { font-size: 18px; margin: 0; flex: 1 1 auto; }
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
  .total { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 14px; margin-bottom: 14px; }
  .total .n { font-size: 44px; font-weight: 700; line-height: 1; font-variant-numeric: tabular-nums; }
  .total .t { font-size: 16px; font-weight: 600; }
  .total .s { color: var(--mut); flex-basis: 100%; }
  section.bloco { background: var(--card); border: 1px solid var(--borda); border-radius: 10px; padding: 14px; margin-bottom: 16px; }
  .busca { font: inherit; padding: 6px 12px; border: 1px solid var(--borda); border-radius: 8px; background: var(--card); color: var(--txt); width: 100%; max-width: 320px; margin-bottom: 10px; }
  .rolagem { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 12px; color: var(--mut); font-weight: 600; padding: 6px 8px; border-bottom: 1px solid var(--borda); white-space: nowrap; }
  td { padding: 8px; border-bottom: 1px solid var(--borda); vertical-align: top; }
  tr:last-child td { border-bottom: 0; }
  td.cod { font-family: Consolas, monospace; font-size: 12.5px; white-space: nowrap; }
  td small { display: block; color: var(--mut); }
  .tag { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; background: var(--cinza-bg); white-space: nowrap; }
  .tag.ok { background: var(--ok-bg); color: var(--ok); }
  .tag.ativo { background: var(--info-bg); color: var(--info); }
  .tag.aviso { background: var(--aviso-bg); color: var(--aviso); }
  .tag.erro { background: var(--erro-bg); color: var(--erro); }
  #log { font: 12px/1.5 Consolas, monospace; background: var(--log-bg); border: 1px solid var(--borda); border-radius: 8px; padding: 10px; max-height: 260px; overflow: auto; white-space: pre-wrap; word-break: break-word; margin-top: 8px; }
  #log .aviso { color: var(--aviso); } #log .erro { color: var(--erro); } #log .t { color: var(--mut); }
  .vazio { color: var(--mut); padding: 14px 4px; }
  footer { color: var(--mut); font-size: 12px; margin-top: 8px; }
  footer a { color: inherit; }
  details summary { cursor: pointer; color: var(--mut); font-size: 12px; }
</style>
</head>
<body>
<main>
  <header>
    <h1>Monitor PC</h1>
    <span class="pill" id="pill"><i></i><span id="pillTxt">Conectando…</span></span>
    <button id="btnAcao" class="principal" disabled>…</button>
  </header>

  <div id="faixas"></div>

  <div class="total">
    <span class="n" id="total">—</span>
    <span class="t">licitações monitoradas</span>
    <span class="s" id="resumo"></span>
  </div>

  <section class="bloco">
    <input id="busca" class="busca" type="search" placeholder="Filtrar por código ou descrição">
    <div class="rolagem">
      <table>
        <thead><tr><th>Compra</th><th>Descrição</th><th>Situação</th><th>Última verificação</th></tr></thead>
        <tbody id="corpo"></tbody>
      </table>
    </div>
    <div class="vazio" id="vazio" hidden>Nenhuma licitação para mostrar.</div>
  </section>

  <details>
    <summary>Registro do Monitor PC</summary>
    <div id="log"></div>
  </details>
  <footer id="rodape"></footer>
</main>

<script>
(function () {
  'use strict';
  var ultimo = null, enviando = false;

  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function hora(iso) { if (!iso) return '—'; var d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleTimeString('pt-BR'); }
  function dataHora(iso) { if (!iso) return 'nunca'; var d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); }
  function duracao(ms) {
    var s = Math.max(0, Math.floor(ms / 1000)), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
    return d ? d + 'd ' + h + 'h' : h ? h + 'h ' + m + 'min' : m ? m + 'min' : s + 's';
  }
  function atras(iso) { if (!iso) return '—'; var s = (Date.now() - new Date(iso).getTime()) / 1000; return s < 5 ? 'agora' : 'há ' + duracao(s * 1000); }

  /** O que o ciclo está fazendo com a compra agora (ou fez há pouco): [rótulo, classe]. */
  var ROTULO = {
    fila: ['Na fila', ''], abrindo: ['Abrindo no Comprasnet…', 'ativo'], capturando: ['Capturando…', 'ativo'],
    captcha: ['Resolva o captcha no Chrome', 'aviso'], concluido: ['Verificada', 'ok'], incompleto: ['Captura incompleta', 'aviso'],
    encerrado: ['Encerrada no portal', ''], nao_monitorada: ['Não monitorada', ''], sem_chat: ['Sem chat no portal', ''],
    sem_acesso: ['Portal recusou o acesso', 'erro'], sem_resposta: ['Portal não respondeu', 'erro'], tempo: ['Demorou demais', 'aviso'],
    erro: ['Não abriu', 'erro'], parado: ['Parada', '']
  };
  var ORDEM = { alta: 1, media: 2, baixa: 3 };
  function emAndamento(s) { return !!s && (s.estado === 'abrindo' || s.estado === 'capturando' || s.estado === 'captcha'); }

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
    var btn = document.getElementById('btnAcao');
    var faixas = document.getElementById('faixas'); faixas.textContent = '';
    if (!d) { pill.className = 'pill erro'; txt.textContent = 'Painel sem conexão'; btn.disabled = true; btn.textContent = '…'; return; }

    var e = d.estado || {}, nav = e.navegador || {}, banco = e.banco || {}, ext = e.extensao || {}, ciclo = e.ciclo || {}, sit = (d.online && !e.pausado) ? (e.situacao || {}) : {}, verif = e.verificadas || {}, prio = e.prioridade || {}; // com o ciclo parado, o que estava "em andamento" ficou velho

    var estadoTxt, cls, acao, rotuloBtn;
    if (!d.config_ok) { estadoTxt = 'Falta configurar'; cls = 'erro'; acao = null; rotuloBtn = 'Ligar vigia'; }
    else if (!d.online) { estadoTxt = 'Vigia desligado'; cls = ''; acao = 'iniciar'; rotuloBtn = 'Ligar vigia'; }
    else if (e.pausado) { estadoTxt = 'Ciclo parado'; cls = 'aviso'; acao = 'iniciar'; rotuloBtn = 'Iniciar ciclo'; }
    else if (!nav.rodando) { estadoTxt = 'Ligando o Chrome…'; cls = 'aviso'; acao = 'parar'; rotuloBtn = 'Parar ciclo'; }
    else if (!ext.conectada) { estadoTxt = 'Aguardando a extensão'; cls = 'aviso'; acao = 'parar'; rotuloBtn = 'Parar ciclo'; }
    else { estadoTxt = 'Ciclo rodando'; cls = 'ok'; acao = 'parar'; rotuloBtn = 'Parar ciclo'; }
    pill.className = 'pill ' + cls; txt.textContent = estadoTxt;
    btn.textContent = rotuloBtn; btn.disabled = !acao || enviando; btn.onclick = function () { if (acao) comando(acao); };

    // Só o que precisa de atenção vira faixa.
    function faixa(c2, t2) { faixas.appendChild(el('div', 'faixa ' + c2, t2)); }
    if (!d.config_ok) faixa('erro', 'Falta o config.json na pasta monitor-pc (copie config.example.json) e recarregue esta página.');
    else if (!d.online) faixa('info', 'O Monitor PC não está rodando. Clique em "Ligar vigia" ou execute iniciar.cmd.');
    if (d.online && e.aviso) faixa('aviso', e.aviso);
    if (d.online && ciclo.aviso && ciclo.aviso !== e.aviso) faixa('aviso', ciclo.aviso);
    if (d.online && banco.ok === false) faixa('erro', 'Não consegui ler o Supabase: ' + banco.erro);

    // Número de licitações e a linha de andamento.
    var compras = e.compras || [];
    document.getElementById('total').textContent = String(compras.length);
    var ultVerif = '';
    Object.keys(verif).forEach(function (k) { if (verif[k] > ultVerif) ultVerif = verif[k]; });
    var partes = [];
    if (d.online && !e.pausado) partes.push('Volta ' + (ciclo.volta || 1) + ': ' + (ciclo.feitas || 0) + ' de ' + (ciclo.ativas || compras.length) + ' verificadas');
    if (ultVerif) partes.push('última verificação ' + atras(ultVerif));
    document.getElementById('resumo').textContent = partes.join(' · ');

    // Lista: o que está sendo aberto agora vem primeiro; depois as verificadas mais recentemente.
    var filtro = (document.getElementById('busca').value || '').trim().toLowerCase();
    var linhas = compras.filter(function (cp) {
      return !filtro || (cp.codigo_compra + ' ' + (cp.titulo || '') + ' ' + (cp.orgao || '')).toLowerCase().indexOf(filtro) !== -1;
    }).sort(function (a, b) {
      var fa = emAndamento(sit[a.codigo_compra]) ? 1 : 0, fb = emAndamento(sit[b.codigo_compra]) ? 1 : 0;
      if (fa !== fb) return fb - fa;
      var pa = ORDEM[prio[a.codigo_compra]] || 3, pb = ORDEM[prio[b.codigo_compra]] || 3;
      if (pa !== pb) return pa - pb;
      return (verif[b.codigo_compra] || '').localeCompare(verif[a.codigo_compra] || '');
    });
    var corpo = document.getElementById('corpo'); corpo.textContent = '';
    linhas.forEach(function (cp) {
      var tr = el('tr'), s = sit[cp.codigo_compra], vf = verif[cp.codigo_compra];
      tr.appendChild(el('td', 'cod', cp.codigo_compra));
      var td = el('td'); td.appendChild(document.createTextNode(cp.titulo || '—'));
      var sub = [cp.orgao, cp.uf].filter(Boolean).join(' · '); if (sub) td.appendChild(el('small', '', sub));
      if (prio[cp.codigo_compra] === 'alta') td.appendChild(el('small', '', '★ prioridade alta' + (cp.favorita ? ' (favorita)' : ' (nome citado)')));
      else if (prio[cp.codigo_compra] === 'media') td.appendChild(el('small', '', '● chat ativo (mensagem recente)'));
      tr.appendChild(td);

      td = el('td');
      var r = s && ROTULO[s.estado];
      if (r && (emAndamento(s) || s.estado === 'fila')) td.appendChild(el('span', 'tag ' + r[1], r[0]));
      else if (r && s.estado !== 'concluido') td.appendChild(el('span', 'tag ' + r[1], r[0]));
      else if (vf) td.appendChild(el('span', 'tag ok', 'Verificada' + (s && s.estado === 'concluido' && s.synced ? ' (+' + s.synced + ' msg)' : '')));
      else td.appendChild(el('span', 'tag', 'Ainda não verificada'));
      if (s && s.detalhe) td.appendChild(el('small', '', s.detalhe));
      if (cp.ultima_captura) td.appendChild(el('small', '', 'Última mensagem nova: ' + dataHora(cp.ultima_captura)));
      else if (cp.situacao_monitoramento) td.appendChild(el('small', '', cp.situacao_monitoramento));
      tr.appendChild(td);

      td = el('td', '', vf ? dataHora(vf) : '—');
      if (vf) td.appendChild(el('small', '', atras(vf)));
      tr.appendChild(td);
      corpo.appendChild(tr);
    });
    document.getElementById('vazio').hidden = linhas.length > 0;

    // Registro (mais novo embaixo; mantém a rolagem se a pessoa está lendo o topo)
    var logEl = document.getElementById('log'), noFim = logEl.scrollTop + logEl.clientHeight >= logEl.scrollHeight - 30;
    logEl.textContent = '';
    (e.log || []).forEach(function (l) {
      var linha = el('div', l.n === 'aviso' || l.n === 'erro' ? l.n : '');
      linha.appendChild(el('span', 't', hora(l.t) + '  ')); linha.appendChild(document.createTextNode(l.m));
      logEl.appendChild(linha);
    });
    if (noFim) logEl.scrollTop = logEl.scrollHeight;

    var rod = document.getElementById('rodape');
    rod.textContent = 'Atualiza sozinho a cada 2 s · ' + (d.servidor ? 'servidor ' + d.servidor + ' · ' : '') + (ext.conectada && ext.versao ? 'extensão v' + ext.versao + ' · ' : '');
    var a = el('a', '', 'Baixar extensão'); a.href = 'extensao.php'; rod.appendChild(a);
  }

  async function atualizar() {
    try { ultimo = await api('estado'); } catch (e2) { ultimo = null; }
    render(ultimo);
  }
  document.getElementById('busca').addEventListener('input', function () { render(ultimo); });
  atualizar();
  setInterval(atualizar, 2000);
})();
</script>
</body>
</html>
