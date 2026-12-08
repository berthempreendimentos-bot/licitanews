// Estado do vigia: o que a tela (PHP) mostra e os comandos que ela manda.
// Tudo em arquivos na pasta "estado": o PHP e o Node não precisam falar por rede.
//   estado.json      → fotografia atual (reescrita ~1x por segundo, com o "batimento")
//   comando.json     → pedido da tela (iniciar, parar, encerrar); o vigia lê e apaga
//   preferencia.json → se o ciclo deve rodar (lembra o "Parar ciclo" mesmo depois de reiniciar o PC)
//   verificacoes.json → quando cada compra foi conferida no portal pela última vez
//   log.txt          → histórico em texto
import fs from 'node:fs';
import path from 'node:path';

const MAX_LOG_MEMORIA = 150;
const MAX_LOG_ARQUIVO = 5 * 1024 * 1024;

export function criarEstado(dir, inicial = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const arqEstado = path.join(dir, 'estado.json');
  const arqLog = path.join(dir, 'log.txt');
  const arqComando = path.join(dir, 'comando.json');
  const arqPref = path.join(dir, 'preferencia.json');
  const arqVerif = path.join(dir, 'verificacoes.json');
  let verifSuja = false;
  let verificadas = {};
  try { const v = JSON.parse(fs.readFileSync(arqVerif, 'utf8')); if (v && typeof v === 'object') verificadas = v; } catch { /* primeira vez */ }

  const e = {
    vigia: { pid: process.pid, iniciado: new Date().toISOString(), batimento: new Date().toISOString(), versao: '2.0.0' },
    navegador: { nome: 'chrome', perfil: 'Default', rodando: false, aberturas: 0, ultima_abertura: null },
    // Extensão PEPPACORP Monitor conectada à ponte local (é ela que abre e captura as páginas do portal).
    extensao: { conectada: false, versao: '', desde: null, porta: 0 },
    // O ciclo (rodando aqui): volta atual, quantas compras feitas e abertas agora, o que está esperando.
    ciclo: { ligado: false, volta: 1, feitas: 0, em_andamento: 0, ativas: 0, aguardando: '', aviso: '' },
    // codigo_compra → quando o ciclo conferiu a compra no portal pela última vez (mesmo sem mensagem nova). Sobrevive a reinícios.
    verificadas,
    prioridade: {}, // codigo_compra → 'alta' (favorita / nome citado) | 'media' (chat em movimento) | 'baixa'
    situacao: {}, // codigo_compra → { estado, synced, detalhe, em }: o que o ciclo está fazendo com cada compra
    pausado: false,
    resumo: { compras: 0, nunca_capturadas: 0, favoritas: 0, capturadas_1h: 0, mensagens_1h: null, ultima_captura: null },
    compras: [],
    banco: { ok: null, erro: '', lido_em: null },
    aviso: '',
    erro: '',
    log: [],
    ...inicial,
  };

  function gravar() {
    e.vigia.batimento = new Date().toISOString();
    const tmp = arqEstado + '.tmp';
    if (verifSuja) {
      verifSuja = false;
      try { fs.writeFileSync(arqVerif, JSON.stringify(e.verificadas)); } catch { verifSuja = true; }
    }
    try {
      fs.writeFileSync(tmp, JSON.stringify(e));
      fs.renameSync(tmp, arqEstado);
    } catch {
      // O PHP pode estar lendo o arquivo nesse instante: tenta direto e, se falhar, na próxima batida.
      try { fs.writeFileSync(arqEstado, JSON.stringify(e)); } catch { /* próxima batida */ }
    }
  }
  const batida = setInterval(gravar, 1000);
  batida.unref?.();
  gravar();

  /** Mistura `parcial` no estado (objetos como navegador/resumo/banco são mesclados, o resto substitui). */
  function set(parcial) {
    for (const [k, v] of Object.entries(parcial)) {
      if (v && typeof v === 'object' && !Array.isArray(v) && e[k] && typeof e[k] === 'object' && !Array.isArray(e[k])) Object.assign(e[k], v);
      else e[k] = v;
    }
  }
  /** Registra que a compra acabou de ser conferida no portal (gravado em verificacoes.json na próxima batida). */
  function verificada(codigo) { e.verificadas[codigo] = new Date().toISOString(); verifSuja = true; }
  function log(texto, nivel = 'info') {
    const linha = { t: new Date().toISOString(), n: nivel, m: String(texto) };
    e.log.push(linha);
    if (e.log.length > MAX_LOG_MEMORIA) e.log.splice(0, e.log.length - MAX_LOG_MEMORIA);
    try {
      if (fs.existsSync(arqLog) && fs.statSync(arqLog).size > MAX_LOG_ARQUIVO) fs.renameSync(arqLog, arqLog + '.antigo');
      fs.appendFileSync(arqLog, `${linha.t} [${nivel}] ${linha.m}\n`);
    } catch { /* sem disco: segue sem o arquivo */ }
    console.log(`${linha.t.slice(11, 19)} [${nivel}] ${linha.m}`);
  }

  /** Pedido da tela: lê e apaga (cada comando vale uma vez). */
  function lerComando() {
    try {
      const txt = fs.readFileSync(arqComando, 'utf8');
      fs.unlinkSync(arqComando);
      const c = JSON.parse(txt);
      return c && typeof c.acao === 'string' ? c : null;
    } catch {
      return null;
    }
  }

  function lerPref() {
    try {
      const p = JSON.parse(fs.readFileSync(arqPref, 'utf8'));
      return { vigiando: p.vigiando !== false };
    } catch {
      return { vigiando: true };
    }
  }
  function gravarPref(p) {
    try { fs.writeFileSync(arqPref, JSON.stringify(p)); } catch { /* segue */ }
  }

  return { e, set, log, verificada, gravar, lerComando, lerPref, gravarPref, parar: () => clearInterval(batida) };
}
