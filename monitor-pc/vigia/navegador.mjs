// O Chrome (ou Edge) de verdade, o mesmo do seu dia a dia, onde a extensão PEPPACORP Monitor está
// instalada. O vigia só confere se ele está aberto (e o liga, minimizado, se não estiver): nada de
// automação, então o portal enxerga o mesmo navegador de sempre. Quem abre as páginas do Comprasnet
// e captura é a extensão, a pedido do ciclo.
import fs from 'node:fs';
import { execFile, spawn } from 'node:child_process';

const NAVEGADORES = {
  chrome: {
    proc: 'chrome.exe',
    caminhos: [
      '%PROGRAMFILES%\\Google\\Chrome\\Application\\chrome.exe',
      '%PROGRAMFILES(X86)%\\Google\\Chrome\\Application\\chrome.exe',
      '%LOCALAPPDATA%\\Google\\Chrome\\Application\\chrome.exe',
    ],
  },
  edge: {
    proc: 'msedge.exe',
    caminhos: [
      '%PROGRAMFILES(X86)%\\Microsoft\\Edge\\Application\\msedge.exe',
      '%PROGRAMFILES%\\Microsoft\\Edge\\Application\\msedge.exe',
    ],
  },
};

const expandir = (c) => c.replace(/%([^%]+)%/g, (_, v) => process.env[v] || '');

export function criarNavegador(cfg) {
  const nome = String(cfg.navegador || 'chrome').toLowerCase();
  const def = NAVEGADORES[nome];
  if (!def) throw new Error(`config.json: "navegador" deve ser "chrome" ou "edge" (veio "${cfg.navegador}").`);
  const exe = cfg.navegador_exe || def.caminhos.map(expandir).find((c) => c && fs.existsSync(c));
  if (!exe) throw new Error(`Não achei o ${nome === 'edge' ? 'Edge' : 'Chrome'} instalado. Informe o caminho em "navegador_exe" no config.json.`);
  const perfil = cfg.perfil || 'Default';

  /** Há algum processo do navegador aberto? (qualquer janela ou aba, de qualquer perfil) */
  function estaRodando() {
    return new Promise((resolve) => {
      execFile('tasklist', ['/FI', `IMAGENAME eq ${def.proc}`, '/FO', 'CSV', '/NH'], { windowsHide: true }, (err, out) => {
        resolve(!err && String(out).toLowerCase().includes(def.proc));
      });
    });
  }

  /**
   * Liga o navegador (perfil que tem a extensão) numa janela MINIMIZADA e em branco. Só serve para a
   * extensão ter onde rodar: quem abre as páginas do Comprasnet é ela, a pedido do ciclo.
   * Se o navegador já estiver aberto, a janela em branco entra nele (minimizada) e não atrapalha.
   */
  function abrirVazio() {
    const linha = `start "" /min "${exe}" --profile-directory="${perfil}" about:blank`;
    const filho = spawn('cmd.exe', ['/d', '/s', '/c', linha], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
    filho.on('error', () => {});
    filho.unref();
  }

  return { nome, perfil, exe, estaRodando, abrirVazio };
}

/**
 * Impede o Windows de suspender enquanto o vigia roda (a tela pode apagar). Um PowerShell filho mantém
 * o pedido e encerra sozinho quando o vigia sai.
 */
export function manterAcordado(scriptPs1) {
  try {
    const filho = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPs1, '-PaiPid', String(process.pid)], {
      stdio: 'ignore', windowsHide: true,
    });
    filho.on('error', () => {});
    return () => { try { filho.kill(); } catch { /* já saiu */ } };
  } catch {
    return () => {};
  }
}
