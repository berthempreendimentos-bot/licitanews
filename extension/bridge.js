// PEPPACORP Monitor — ponte com a aba do PEPPACORP.
// Repassa à página do app as mensagens capturadas (modo demonstração, dados no
// navegador) e recebe da página o pedido "Conectar extensão" (endereço + chave).
(function () {
  'use strict';
  if (window.__PEPPA_BRIDGE__) return;
  window.__PEPPA_BRIDGE__ = true;

  function isContextValid() {
    try {
      return typeof chrome !== 'undefined' && !!chrome.runtime && !!chrome.runtime.id;
    } catch (e) {
      return false;
    }
  }

  var VERSION = isContextValid() ? chrome.runtime.getManifest().version : '1.2.0';
  var pending = {};
  var seq = 0;

  // Anuncia a presença da extensão por mensagem (não mexe no HTML: o React
  // acusaria diferença entre o HTML do servidor e o da página).
  function announce() {
    if (!isContextValid()) return;
    try {
      chrome.storage.local.get(['peppa_server', 'peppa_key'], function (cfg) {
        if (!isContextValid() || (chrome.runtime && chrome.runtime.lastError)) return;
        window.postMessage({
          type: 'PEPPA_EXT_HELLO', version: VERSION,
          server: (cfg && cfg.peppa_server) || null,
          keyTail: (cfg && cfg.peppa_key) ? String(cfg.peppa_key).slice(-6) : null,
        }, window.location.origin);
      });
    } catch (e) {}
  }
  announce();

  try {
    if (isContextValid() && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener(function (changes, area) {
        if (!isContextValid()) return;
        if (area === 'local' && (changes.peppa_server || changes.peppa_key)) announce();
      });
    }
  } catch (e) {}

  window.addEventListener('message', function (ev) {
    if (ev.source !== window || !ev.data) return;
    if (!isContextValid()) return;
    var d = ev.data;
    try {
      if (d.type === 'PEPPA_EXT_PING') { announce(); return; }
      if (d.type === 'PEPPA_EXT_CONNECT') {
        chrome.runtime.sendMessage({ action: 'peppa_save_config', server: window.location.origin, key: d.key, userId: d.userId }, function (resp) {
          if (!isContextValid() || (chrome.runtime && chrome.runtime.lastError)) return;
          window.postMessage({ type: 'PEPPA_EXT_CONNECT_RESULT', ok: !!(resp && resp.ok), error: resp && resp.error }, window.location.origin);
        });
        return;
      }
      if (d.type === 'PEPPA_EXT_OPEN') {
        chrome.runtime.sendMessage({ action: 'peppa_open', url: d.url, show: !!d.show, janela: d.janela }, function (resp) {
          if (!isContextValid() || (chrome.runtime && chrome.runtime.lastError)) return;
          window.postMessage({ type: 'PEPPA_EXT_OPEN_RESULT', reqId: d.reqId, ok: !!(resp && resp.ok), already_open: !!(resp && resp.already_open), shown: !!(resp && resp.shown) }, window.location.origin);
        });
        return;
      }
      if (d.type === 'PEPPA_EXT_CAPTURE_RESET') {
        chrome.runtime.sendMessage({ action: 'peppa_capture_reset', codigo_compra: d.codigo_compra });
        return;
      }
      if (d.type === 'PEPPA_EXT_CLOSE') {
        chrome.runtime.sendMessage({ action: 'peppa_close', codigo_compra: d.codigo_compra }, function (resp) {
          if (!isContextValid() || (chrome.runtime && chrome.runtime.lastError)) return;
          window.postMessage({ type: 'PEPPA_EXT_CLOSE_RESULT', reqId: d.reqId, ok: !!(resp && resp.ok) }, window.location.origin);
        });
        return;
      }
      if (d.type === 'PEPPA_PAGE_ALARM_CLAIM') {
        chrome.runtime.sendMessage({ action: 'peppa_claim', id: d.id, claim: !!d.claim }, function (resp) {
          if (!isContextValid() || (chrome.runtime && chrome.runtime.lastError)) return;
          window.postMessage({ type: 'PEPPA_PAGE_ALARM_CLAIM_RESULT', reqId: d.reqId, status: (resp && resp.status) || 'liberado' }, window.location.origin);
        });
        return;
      }
      if (d.type === 'PEPPA_EXT_SILENCE') { chrome.runtime.sendMessage({ action: 'peppa_silence' }); return; }
      if (d.type === 'PEPPA_EXT_TEST_ALARM') { chrome.runtime.sendMessage({ action: 'peppa_test_alarm', alertas: d.alertas }); return; }
      if (d.type === 'PEPPA_EXT_ALARM_STATUS') {
        chrome.runtime.sendMessage({ action: 'peppa_alarm_status' }, function (r) {
          if (!isContextValid() || (chrome.runtime && chrome.runtime.lastError)) return;
          window.postMessage({ type: 'PEPPA_EXT_ALARM', on: !!(r && r.on) }, window.location.origin);
        });
        return;
      }
      if (d.type === 'PEPPA_EXT_INGEST_RESULT' && pending[d.reqId]) {
        pending[d.reqId](d.result);
        delete pending[d.reqId];
      }
    } catch (e) {}
  });

  chrome.runtime.onMessage.addListener(function (req, sender, sendResponse) {
    if (req.action === 'peppa_capture_state') {
      window.postMessage({ type: 'PEPPA_EXT_CAPTURE', codigo_compra: req.codigo_compra, estado: req.estado, synced: req.synced }, window.location.origin);
      return false;
    }
    if (req.action === 'peppa_alarm_state') {
      window.postMessage({ type: 'PEPPA_EXT_ALARM', on: !!req.on }, window.location.origin);
      return false;
    }
    if (req.action !== 'peppa_bridge_ingest') return false;
    var reqId = 'r' + (++seq) + '-' + Date.now();
    var timer = setTimeout(function () {
      if (!pending[reqId]) return;
      delete pending[reqId];
      sendResponse({ ok: false, error: 'a aba do PEPPACORP não respondeu' });
    }, 10000);
    pending[reqId] = function (result) { clearTimeout(timer); sendResponse(result || { ok: false, error: 'sem resposta' }); };
    window.postMessage({
      type: 'PEPPA_EXT_INGEST', reqId: reqId, key: req.key, codigo_compra: req.codigo_compra, messages: req.messages,
    }, window.location.origin);
    return true;
  });
})();
