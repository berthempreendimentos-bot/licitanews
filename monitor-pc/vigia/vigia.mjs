// PEPPACORP Monitor PC — vigia do ciclo de monitoramento.
// A captura é a do sistema: o SEU Chrome, com a extensão PEPPACORP Monitor, rodando o ciclo da página
// do PEPPACORP (o mesmo de sempre, sem automação). Este programa só mantém isso de pé no PC:
//   • abre o Chrome na página do ciclo e reabre se ele for fechado;
//   • impede o Windows de suspender;
//   • lê o Supabase e alimenta a tela de acompanhamento (painel PHP).
// Uso: node vigia/vigia.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { criarEstado } from './estado.mjs';
import { criarBanco } from './banco.mjs';
import { criarNavegador, manterAcordado } from './navegador.mjs';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, '..');
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));

const PADRAO = {
  servidor: '',
  supabase_env: '../.env.local',
  navegador: 'chrome',
  perfil: 'Default',
  pagina_do_ciclo: '/monitoramento/admin',
  manter_acordado: true,
  alerta_sem_captura_min: 45,
  reabrir_se_inativo: false,
  leitura_s: 20,
  pasta_estado: 'estado',
};

export function lerConfig(arquivo = path.join(raiz, 'config.json')) {
  let u;
  try {
    u = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  } catch (e) {
    throw new Error(`não consegui ler ${arquivo}: ${e.message}. Copie config.example.json para config.json e preencha.`);
  }
  const cfg = { ...PADRAO, ...u };
  if (!/^https?:\/\//.test(String(cfg.servidor)) || /SEU-APP/i.test(String(cfg.servidor))) {
    throw new Error('config.json: "servidor" deve ser o endereço real do PEPPACORP (ex.: https://licitanews.vercel.app).');
  }
  for (const k of ['pasta_estado', 'supabase_env']) if (cfg[k] && !path.isAbsolute(cfg[k])) cfg[k] = path.join(raiz, cfg[k]);
  if (!fs.existsSync(cfg.supabase_env)) throw new Error(`config.json: "supabase_env" aponta para um arquivo que não existe (${cfg.supabase_env}).`);
  return cfg;
}

/**
 * Liga o vigia. `opcoes.banco` e `opcoes.navegador` existem para os testes; `opcoes.tick_ms` é o
 * intervalo do laço (2 s por padrão).
 */
export async function iniciarVigia(cfg, opcoes = {}) {
  const estado = criarEstado(cfg.pasta_estado);
  const banco = opcoes.banco || criarBanco(cfg);
  const nav = opcoes.navegador || criarNavegador(cfg);
  const url = String(cfg.servidor).replace(/\/+$/, '') + cfg.pagina_do_ciclo;
  estado.set({ navegador: { nome: nav.nome, perfil: nav.perfil }, pagina: url });

  let sair = false;
  let ultimaAbertura = 0;
  let ultimaLeitura = 0;
  let ultimaContagem = 0;
  let ultimaReabertura = 0;
  let avisoInatividade = false;
  const liberarEnergia = cfg.manter_acordado !== false && !opcoes.navegador ? manterAcordado(path.join(aqui, 'acordado.ps1')) : () => {};

  function abrirPagina(motivo) {
    nav.abrir(url);
    ultimaAbertura = Date.now();
    estado.e.navegador.aberturas++;
    estado.set({ navegador: { ultima_abertura: new Date().toISOString() } });
    estado.log(`${motivo}: abrindo a página do ciclo no ${nav.nome === 'edge' ? 'Edge' : 'Chrome'} (perfil ${nav.perfil}).`);
  }

  function comandos() {
    const c = estado.lerComando();
    if (!c) return;
    estado.log(`Comando da tela: ${c.acao}`);
    if (c.acao === 'parar') estado.gravarPref({ vigiando: false });
    else if (c.acao === 'iniciar') estado.gravarPref({ vigiando: true });
    else if (c.acao === 'abrir_pagina') abrirPagina('Pedido da tela');
    else if (c.acao === 'encerrar') sair = true;
  }

  async function lerBanco() {
    ultimaLeitura = Date.now();
    try {
      const compras = await banco.compras();
      const agora = Date.now();
      const hora = agora - 3600000;
      const capturas = compras.map((c) => c.ultima_captura).filter(Boolean).sort();
      estado.set({
        compras,
        banco: { ok: true, erro: '', lido_em: new Date().toISOString() },
        resumo: {
          compras: compras.length,
          nunca_capturadas: compras.filter((c) => !c.ultima_captura).length,
          favoritas: compras.filter((c) => c.favorita).length,
          capturadas_1h: compras.filter((c) => c.ultima_captura && Date.parse(c.ultima_captura) >= hora).length,
          ultima_captura: capturas.length ? capturas[capturas.length - 1] : null,
        },
      });
    } catch (e) {
      estado.set({ banco: { ok: false, erro: String(e.message || e).split('\n')[0] } });
    }
    // A contagem de mensagens é mais pesada: 1x por minuto.
    if (Date.now() - ultimaContagem >= 60000 || estado.e.resumo.mensagens_1h === null) {
      ultimaContagem = Date.now();
      try {
        estado.set({ resumo: { mensagens_1h: await banco.mensagensDesde(new Date(Date.now() - 3600000).toISOString()) } });
      } catch { /* a contagem fica como estava */ }
    }
  }

  /** Chrome aberto mas sem nenhuma captura há muito tempo: a aba do ciclo provavelmente fechou ou o ciclo parou. */
  function conferirInatividade(rodando, vigiando) {
    const ult = estado.e.resumo.ultima_captura;
    const min = ult ? (Date.now() - Date.parse(ult)) / 60000 : 0;
    if (rodando && vigiando && ult && min > cfg.alerta_sem_captura_min) {
      estado.set({ aviso: `Sem capturas há ${Math.round(min)} min. Confira se a página do ciclo está aberta e com o ciclo ligado (botão "Abrir página do ciclo").` });
      avisoInatividade = true;
      if (cfg.reabrir_se_inativo && Date.now() - ultimaReabertura > cfg.alerta_sem_captura_min * 60000) {
        ultimaReabertura = Date.now();
        abrirPagina(`Sem capturas há ${Math.round(min)} min`);
      }
    } else if (avisoInatividade) {
      avisoInatividade = false;
      estado.set({ aviso: '' });
    }
  }

  async function laco() {
    estado.log(`Vigia iniciado. Página do ciclo: ${url}`);
    while (!sair) {
      comandos();
      const vigiando = estado.lerPref().vigiando;
      estado.set({ pausado: !vigiando });

      let rodando = false;
      try { rodando = await nav.estaRodando(); } catch { /* tasklist indisponível: trata como fechado */ }
      estado.set({ navegador: { rodando } });
      // O Chrome pode demorar para aparecer na lista depois de aberto: espera 30 s antes de tentar de novo.
      if (!rodando && vigiando && Date.now() - ultimaAbertura > (opcoes.espera_abertura_ms ?? 30000)) abrirPagina('Chrome fechado');

      if (Date.now() - ultimaLeitura >= cfg.leitura_s * 1000) await lerBanco();
      conferirInatividade(rodando, vigiando);
      await dorme(opcoes.tick_ms || 2000);
    }
    liberarEnergia();
    estado.log('Vigia encerrado.');
    estado.gravar();
    estado.parar();
  }

  const fim = laco();
  return { estado, encerrar: async () => { sair = true; await fim; }, esperarFim: () => fim };
}

// Execução direta: node vigia/vigia.mjs
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.on('uncaughtException', (e) => console.error('[erro não tratado]', e));
  process.on('unhandledRejection', (e) => console.error('[promessa rejeitada]', e));
  let cfg;
  try {
    cfg = lerConfig();
    criarNavegador(cfg); // falha cedo se o navegador não existir
  } catch (e) {
    console.error(`\nERRO: ${e.message}\n`);
    process.exit(2); // 2: o iniciar.cmd não fica tentando de novo
  }
  // Um vigia só: dois abririam a página do ciclo em dobro.
  try {
    const anterior = JSON.parse(fs.readFileSync(path.join(cfg.pasta_estado, 'estado.json'), 'utf8')).vigia;
    const fresco = Date.now() - Date.parse(anterior.batimento) < 10000;
    let vivo = false;
    try { process.kill(anterior.pid, 0); vivo = true; } catch { /* processo não existe */ }
    if (fresco && vivo && anterior.pid !== process.pid) {
      console.log(`\nJá existe um vigia rodando (pid ${anterior.pid}). Use o painel para acompanhá-lo.\n`);
      process.exit(0); // 0: o iniciar.cmd não fica tentando de novo
    }
  } catch { /* sem estado anterior */ }
  const v = await iniciarVigia(cfg);
  const encerrar = () => { v.encerrar().then(() => process.exit(0)); };
  process.on('SIGINT', encerrar);
  process.on('SIGTERM', encerrar);
  await v.esperarFim();
  process.exit(0); // saída 0 = foi mandado encerrar; qualquer outra, o iniciar.cmd reabre
}
