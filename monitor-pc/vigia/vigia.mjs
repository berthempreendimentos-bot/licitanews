// PEPPACORP Monitor PC — sistema à parte que roda o ciclo de monitoramento.
// Este programa decide quais compras atualizar e quando (ciclo.mjs). O Chrome do usuário, com a extensão
// PEPPACORP Monitor, só abre as páginas do Comprasnet e captura o chat (sem automação: o portal enxerga
// o mesmo navegador de sempre). A extensão se conecta aqui por uma ponte local (ponte.mjs). Este programa:
//   • roda o ciclo (prioridades, vagas, tempos) e comanda a extensão: abrir compra, fechar compra;
//   • liga o Chrome (minimizado, em branco) se ele não estiver aberto, para a extensão ter onde rodar;
//   • impede o Windows de suspender;
//   • lê o Supabase e alimenta a tela de acompanhamento (painel PHP).
// Nada precisa estar aberto no PEPPACORP: nenhuma página do sistema é aberta no Chrome.
// Uso: node vigia/vigia.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { criarEstado } from './estado.mjs';
import { criarBanco } from './banco.mjs';
import { criarNavegador, manterAcordado } from './navegador.mjs';
import { criarPonte } from './ponte.mjs';
import { criarCiclo } from './ciclo.mjs';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, '..');
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));

const PADRAO = {
  servidor: '', // só informativo (aparece na tela); a leitura do banco usa o supabase_env
  supabase_env: '../.env.local',
  navegador: 'chrome',
  perfil: 'Default',
  porta_extensao: 8787,
  manter_acordado: true,
  abrir_painel: true,      // abre a tela do painel (Edge) ao iniciar; em servidor pode ser false
  painel_porta: 8080,
  alerta_sem_captura_min: 45,
  // De quanto em quanto tempo o ciclo quer rever cada tipo de compra (minutos).
  revisita_alta_min: 5,    // favoritas e com o nome da empresa citado
  revisita_ativa_min: 8,   // com mensagem nova nas últimas 6 h
  revisita_demais_min: 60,
  mencao_dias: 7,          // quantos dias uma citação do nome da empresa mantém a compra como prioridade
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
  for (const k of ['pasta_estado', 'supabase_env']) if (cfg[k] && !path.isAbsolute(cfg[k])) cfg[k] = path.join(raiz, cfg[k]);
  if (!fs.existsSync(cfg.supabase_env)) {
    // Em outro computador a pasta monitor-pc costuma ir sozinha (sem o projeto em volta): aceita um
    // .env.local dentro dela, só com NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY.
    const dentro = path.join(raiz, '.env.local');
    if (fs.existsSync(dentro)) cfg.supabase_env = dentro;
    else throw new Error(`não achei o arquivo com as chaves do Supabase (${cfg.supabase_env}). Crie o arquivo ${dentro} com duas linhas: NEXT_PUBLIC_SUPABASE_URL=... e SUPABASE_SERVICE_ROLE_KEY=... (as mesmas do .env.local do projeto).`);
  }
  const porta = Number(cfg.porta_extensao);
  if (!Number.isInteger(porta) || porta < 1024 || porta > 65535 || porta === Number(cfg.painel_porta)) throw new Error(`config.json: "porta_extensao" deve ser um número entre 1024 e 65535 (não ${cfg.painel_porta}, que é da tela).`);
  cfg.porta_extensao = porta;
  return cfg;
}

/**
 * Liga o vigia. `opcoes.banco`, `opcoes.navegador` e `opcoes.ponte` existem para os testes; `opcoes.tick_ms` é
 * o intervalo do laço (2 s por padrão) e `opcoes.tempos` ajusta os tempos do ciclo.
 */
export async function iniciarVigia(cfg, opcoes = {}) {
  const estado = criarEstado(cfg.pasta_estado);
  const banco = opcoes.banco || criarBanco(cfg);
  const nav = opcoes.navegador || criarNavegador(cfg);
  const ponte = opcoes.ponte || criarPonte({ porta: cfg.porta_extensao, navegador: nav.nome, log: (m) => estado.log(m) });
  try {
    await ponte.pronto;
  } catch (e) {
    estado.parar();
    throw new Error(e && e.code === 'EADDRINUSE'
      ? `a porta ${cfg.porta_extensao} já está em uso (outro Monitor PC rodando?). Troque "porta_extensao" no config.json (e a mesma porta na extensão) ou feche o outro programa.`
      : `não consegui abrir a porta ${cfg.porta_extensao}: ${e && e.message}`);
  }
  const minutos = (v, padrao) => (Number(v) > 0 ? Number(v) : padrao) * 60000;
  const ciclo = criarCiclo({
    ponte, estado,
    tempos: {
      revisita_alta_ms: minutos(cfg.revisita_alta_min, 5), revisita_ativa_ms: minutos(cfg.revisita_ativa_min, 8),
      revisita_demais_ms: minutos(cfg.revisita_demais_min, 60), ...opcoes.tempos,
    },
  });
  let citadas = null, ultimaCitadas = 0;
  estado.set({ navegador: { nome: nav.nome, perfil: nav.perfil }, extensao: { porta: cfg.porta_extensao } });

  let sair = false;
  let ultimaAbertura = 0;
  let ultimaLeitura = 0;
  let ultimaContagem = 0;
  let semExtensaoDesde = 0;
  let avisoAtual = '';
  const liberarEnergia = cfg.manter_acordado !== false && !opcoes.navegador ? manterAcordado(path.join(aqui, 'acordado.ps1')) : () => {};

  function ligarNavegador(motivo) {
    nav.abrirVazio();
    ultimaAbertura = Date.now();
    estado.e.navegador.aberturas++;
    estado.set({ navegador: { ultima_abertura: new Date().toISOString() } });
    estado.log(`${motivo}: ligando o ${nav.nome === 'edge' ? 'Edge' : 'Chrome'} (perfil ${nav.perfil}) minimizado, para a extensão rodar o ciclo.`);
  }

  function comandos() {
    const c = estado.lerComando();
    if (!c) return;
    estado.log(`Comando da tela: ${c.acao}`);
    if (c.acao === 'parar') estado.gravarPref({ vigiando: false });
    else if (c.acao === 'iniciar') estado.gravarPref({ vigiando: true });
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
      // Quem teve o nome da empresa citado: relido de vez em quando (se falhar, vale a última leitura).
      if (Date.now() - ultimaCitadas > 300000 && typeof banco.mencionadas === 'function') {
        ultimaCitadas = Date.now();
        try { citadas = await banco.mencionadas(new Date(Date.now() - (Number(cfg.mencao_dias) > 0 ? Number(cfg.mencao_dias) : 7) * 86400000).toISOString()); } catch { /* segue com a última leitura */ }
      }
      ciclo.atualizarCompras(compras, citadas);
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

  /** O que merece um aviso na tela: extensão que não conecta, ou ciclo rodando sem gravar nada há muito tempo. */
  function conferirAvisos(rodando, vigiando, conectada) {
    let aviso = '';
    if (rodando && vigiando && !conectada && semExtensaoDesde && Date.now() - semExtensaoDesde > (opcoes.espera_extensao_ms ?? 60000)) {
      aviso = `O Chrome está aberto, mas a extensão PEPPACORP Monitor não conectou ao Monitor PC. Atualize a extensão (v1.3.0 ou mais nova) em chrome://extensions e confira se ela está no perfil "${nav.perfil}" (config.json).`;
    } else if (vigiando && conectada) {
      // Atividade = mensagem nova gravada OU compra conferida no portal (sem novidades também é captura que deu certo).
      // Conta a partir de agora se o vigia acabou de ligar: o que veio de antes não diz nada sobre o ciclo atual.
      const marcas = [estado.e.resumo.ultima_captura, estado.e.vigia.iniciado, ...Object.values(estado.e.verificadas)].filter(Boolean).map(Date.parse);
      const min = (Date.now() - Math.max(...marcas)) / 60000;
      if (min > cfg.alerta_sem_captura_min) {
        aviso = `Nenhuma compra foi capturada há ${Math.round(min)} min. Confira no Chrome se o Comprasnet está logado e sem pedido de verificação (captcha).`;
      }
    }
    if (aviso !== avisoAtual) { avisoAtual = aviso; estado.set({ aviso }); }
  }

  async function laco() {
    estado.log(`Vigia iniciado. A extensão se conecta na porta ${cfg.porta_extensao}.`);
    while (!sair) {
      comandos();
      const vigiando = estado.lerPref().vigiando;
      estado.set({ pausado: !vigiando });

      let rodando = false;
      try { rodando = await nav.estaRodando(); } catch { /* tasklist indisponível: trata como fechado */ }
      estado.set({ navegador: { rodando } });
      // O Chrome pode demorar para aparecer na lista depois de aberto: espera 30 s antes de tentar de novo.
      if (!rodando && vigiando && Date.now() - ultimaAbertura > (opcoes.espera_abertura_ms ?? 30000)) ligarNavegador('Chrome fechado');

      const info = ponte.info();
      estado.set({ extensao: { conectada: !!info, versao: info ? info.versao : '', desde: info ? info.desde : null } });
      if (info) semExtensaoDesde = 0; else if (!semExtensaoDesde) semExtensaoDesde = Date.now();

      if (vigiando && !ciclo.ligado()) ciclo.ligar();
      else if (!vigiando && ciclo.ligado()) await ciclo.desligar();

      if (Date.now() - ultimaLeitura >= cfg.leitura_s * 1000) await lerBanco();
      conferirAvisos(rodando, vigiando, !!info);
      await dorme(opcoes.tick_ms || 2000);
    }
    await ciclo.desligar();
    await ponte.encerrar();
    liberarEnergia();
    estado.log('Vigia encerrado.');
    estado.gravar();
    estado.parar();
  }

  const fim = laco();
  return { estado, ciclo, ponte, encerrar: async () => { sair = true; await fim; }, esperarFim: () => fim };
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
  // Um vigia só: dois comandariam a extensão em dobro.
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
  let v;
  try {
    v = await iniciarVigia(cfg);
  } catch (e) {
    console.error(`\nERRO: ${e.message}\n`);
    process.exit(2);
  }
  const encerrar = () => { v.encerrar().then(() => process.exit(0)); };
  process.on('SIGINT', encerrar);
  process.on('SIGTERM', encerrar);
  await v.esperarFim();
  process.exit(0); // saída 0 = foi mandado encerrar; qualquer outra, o iniciar.cmd reabre
}
