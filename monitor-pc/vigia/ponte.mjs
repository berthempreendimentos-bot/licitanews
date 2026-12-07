// Ponte entre o Monitor PC (Node) e a extensão PEPPACORP Monitor do Chrome.
//
// Antes, o ciclo rodava numa aba do PEPPACORP e falava com a extensão por postMessage. Agora o ciclo
// roda aqui, e a extensão (no Chrome de verdade, sem automação) se conecta a este servidor local:
//   Node → extensão: { id, acao: 'abrir', url, janela } | { id, acao: 'fechar', codigo } | { acao: 'ping' }
//   extensão → Node: { tipo: 'ola', versao, ua } | { tipo: 'resultado', id, ok, ... }
//                    | { tipo: 'estado', codigo, estado, synced } | { tipo: 'pong' }
// WebSocket (e não HTTP) porque a atividade na conexão mantém vivo o service worker da extensão,
// que o Chrome desligaria após ~30 s parado. O servidor só escuta 127.0.0.1 e só aceita quem se
// apresenta como extensão do navegador (Origin chrome-extension://), nunca uma página da web.
// Implementação mínima do protocolo (RFC 6455) para não depender de pacote npm.
import http from 'node:http';
import crypto from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_QUADRO = 4 * 1024 * 1024;

function quadro(opcode, dados) {
  const corpo = Buffer.isBuffer(dados) ? dados : Buffer.from(dados || '');
  const n = corpo.length;
  const cab = n < 126 ? Buffer.from([0x80 | opcode, n]) : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255]) : (() => {
    const b = Buffer.alloc(10); b[0] = 0x80 | opcode; b[1] = 127; b.writeBigUInt64BE(BigInt(n), 2); return b;
  })();
  return Buffer.concat([cab, corpo]); // do servidor para o cliente, sem máscara
}

/** Lê quadros de um buffer acumulado; devolve { mensagens: [{opcode, dados}], resto } ou null se o quadro for inválido. */
function lerQuadros(buf) {
  const mensagens = [];
  for (;;) {
    if (buf.length < 2) break;
    const op = buf[0] & 0x0f, mascarado = (buf[1] & 0x80) !== 0;
    let n = buf[1] & 0x7f, pos = 2;
    if (n === 126) { if (buf.length < 4) break; n = buf.readUInt16BE(2); pos = 4; }
    else if (n === 127) { if (buf.length < 10) break; const g = buf.readBigUInt64BE(2); if (g > BigInt(MAX_QUADRO)) return null; n = Number(g); pos = 10; }
    if (n > MAX_QUADRO || !mascarado) return null; // o cliente SEMPRE manda mascarado
    if (buf.length < pos + 4 + n) break;
    const mask = buf.subarray(pos, pos + 4);
    const dados = Buffer.from(buf.subarray(pos + 4, pos + 4 + n));
    for (let i = 0; i < n; i++) dados[i] ^= mask[i & 3];
    mensagens.push({ opcode: op, fin: (buf[0] & 0x80) !== 0, dados });
    buf = buf.subarray(pos + 4 + n);
  }
  return { mensagens, resto: buf };
}

/**
 * Sobe o servidor da ponte.
 * opcoes.aceitarSemOrigem: só para testes (o Node de teste não manda Origin).
 * Devolve { conectada(), info(), abrir(), fechar(), aoEstado(f), aoMudarConexao(f), encerrar() }.
 */
export function criarPonte({ porta, navegador = 'chrome', log = () => {}, aceitarSemOrigem = false, pingMs = 20000 }) {
  const clientes = new Set(); // { socket, versao, ua, desde, navegadorDoCliente }
  const pendentes = new Map(); // id → { resolve, timer }
  const ouvintesEstado = new Set();
  const ouvintesConexao = new Set();
  let seq = 0;

  const ehEdge = (ua) => /\bEdg\//.test(ua || '');
  /** O cliente do navegador configurado (o mais recente, se houver vários perfis). */
  function escolhido() {
    let melhor = null;
    for (const c of clientes) {
      if (!c.pronto) continue;
      if ((navegador === 'edge') !== ehEdge(c.ua)) continue;
      if (!melhor || c.desde > melhor.desde) melhor = c;
    }
    return melhor;
  }
  const avisarConexao = () => ouvintesConexao.forEach((f) => { try { f(); } catch { /* ouvinte com defeito não derruba a ponte */ } });

  const enviar = (c, obj) => { try { c.socket.write(quadro(0x1, JSON.stringify(obj))); return true; } catch { return false; } };

  function tratar(c, msg) {
    if (msg.tipo === 'ola') {
      c.versao = String(msg.versao || ''); c.ua = String(msg.ua || ''); c.pronto = true; c.desde = Date.now();
      log(`Extensão conectada (v${c.versao}, ${ehEdge(c.ua) ? 'Edge' : 'Chrome'}).`);
      avisarConexao();
    } else if (msg.tipo === 'resultado' && pendentes.has(msg.id)) {
      const p = pendentes.get(msg.id); clearTimeout(p.timer); pendentes.delete(msg.id); p.resolve(msg);
    } else if (msg.tipo === 'estado' && c === escolhido()) {
      ouvintesEstado.forEach((f) => { try { f(String(msg.codigo || ''), String(msg.estado || ''), Number(msg.synced) || 0); } catch { /* idem */ } });
    }
  }

  const servidor = http.createServer((req, res) => { res.writeHead(426, { 'Content-Type': 'text/plain' }); res.end('Monitor PC: use a extensão PEPPACORP Monitor.'); });
  servidor.on('upgrade', (req, socket) => {
    const origem = String(req.headers.origin || '');
    const ok = req.url === '/extensao' && String(req.headers.upgrade).toLowerCase() === 'websocket' && req.headers['sec-websocket-key']
      && (origem.startsWith('chrome-extension://') || (aceitarSemOrigem && !origem));
    if (!ok) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
    const aceite = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + GUID).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${aceite}\r\n\r\n`);
    socket.setNoDelay(true);
    const c = { socket, versao: '', ua: '', pronto: false, desde: Date.now() };
    clientes.add(c);
    let buf = Buffer.alloc(0), texto = [];
    const sair = () => { if (clientes.delete(c) && c.pronto) { log('Extensão desconectada.'); avisarConexao(); } try { socket.destroy(); } catch { /* já fechado */ } };
    socket.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      const r = lerQuadros(buf);
      if (!r) return sair();
      buf = r.resto;
      for (const m of r.mensagens) {
        if (m.opcode === 0x8) { try { socket.write(quadro(0x8, m.dados.subarray(0, 2))); } catch { /* fechando */ } return sair(); }
        if (m.opcode === 0x9) { try { socket.write(quadro(0xa, m.dados)); } catch { /* fechando */ } continue; }
        if (m.opcode === 0xa) continue;
        if (m.opcode === 0x1 || m.opcode === 0x0) {
          texto.push(m.dados);
          if (m.fin) {
            const t = Buffer.concat(texto).toString('utf8'); texto = [];
            let obj = null; try { obj = JSON.parse(t); } catch { /* lixo: ignora */ }
            if (obj && typeof obj === 'object') tratar(c, obj);
          }
        }
      }
    });
    socket.on('close', sair); socket.on('error', sair);
  });
  servidor.listen(porta, '127.0.0.1');
  const pronto = new Promise((resolve, reject) => { servidor.once('listening', resolve); servidor.once('error', reject); });

  // Tráfego a cada 20 s: é o que mantém o service worker da extensão acordado.
  const batida = setInterval(() => { for (const c of clientes) if (c.pronto) enviar(c, { acao: 'ping' }); }, pingMs);
  batida.unref?.();

  /** Manda um comando para a extensão e espera o resultado (ou ok:false por tempo/desconexão). */
  function comando(obj, tempoMs = 8000) {
    const c = escolhido();
    if (!c) return Promise.resolve({ ok: false, error: 'extensão não conectada' });
    const id = `c${++seq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { pendentes.delete(id); resolve({ ok: false, error: 'a extensão não respondeu' }); }, tempoMs);
      pendentes.set(id, { resolve, timer });
      if (!enviar(c, { ...obj, id })) { clearTimeout(timer); pendentes.delete(id); resolve({ ok: false, error: 'extensão não conectada' }); }
    });
  }

  return {
    pronto,
    porta: () => servidor.address().port,
    conectada: () => !!escolhido(),
    info: () => { const c = escolhido(); return c ? { versao: c.versao, desde: new Date(c.desde).toISOString(), navegador: ehEdge(c.ua) ? 'edge' : 'chrome' } : null; },
    /** Abre a página do Comprasnet numa janela minimizada (janela = 0, 1…). */
    abrir: (url, janela) => comando({ acao: 'abrir', url, janela }),
    fechar: (codigo) => comando({ acao: 'fechar', codigo }, 8000),
    aoEstado: (f) => { ouvintesEstado.add(f); return () => ouvintesEstado.delete(f); },
    aoMudarConexao: (f) => { ouvintesConexao.add(f); return () => ouvintesConexao.delete(f); },
    encerrar: () => new Promise((resolve) => {
      clearInterval(batida);
      for (const c of clientes) { try { c.socket.destroy(); } catch { /* já fechado */ } }
      for (const p of pendentes.values()) clearTimeout(p.timer);
      pendentes.clear();
      servidor.close(() => resolve());
    }),
  };
}
