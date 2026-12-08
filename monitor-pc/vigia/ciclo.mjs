// O ciclo de monitoramento, agora dentro do Monitor PC (antes rodava numa aba do PEPPACORP no Chrome).
// Este módulo decide QUAL compra abrir e QUANDO; o Chrome só abre as páginas do Comprasnet e a
// extensão PEPPACORP Monitor captura o chat (ela fala com este programa pela ponte, ver ponte.mjs).
// É a mesma lógica do antigo src/lib/cicloAdmin.ts, com os mesmos tempos:
//   • JANELAS janelas minimizadas × ABAS_POR_JANELA abas = vagas; cada vaga que fica livre já abre a próxima compra
//     (uma abertura a cada 4 s);
//   • cada compra tem 1 min para o portal responder e 5 min para importar o chat;
//   • a próxima compra é a que está mais atrasada para a SUA prioridade: nunca capturadas primeiro; depois
//     as de prioridade alta (favoritas e com o nome da empresa citado) e as ativas (mensagem nova há pouco)
//     voltam bem mais vezes que as demais (ver nivelDe/TEMPOS.revisita_*);
//   • uma mesma compra não é aberta de novo antes de 1 min;
//   • duas recusas do portal entre as últimas compras (sessão expirada) = espera 2 min antes de abrir mais.

export const TEMPOS = {
  janelas: 2,
  abas_por_janela: 3,
  espaco_aberturas_ms: 4000,
  volta_minima_ms: 60000,        // nenhuma compra é aberta de novo antes disso
  revisita_alta_ms: 5 * 60000,   // favoritas e com o nome da empresa citado: alvo de revisita
  revisita_ativa_ms: 8 * 60000, // com mensagem nova há menos de ativa_ms
  revisita_demais_ms: 60 * 60000,
  ativa_ms: 6 * 3600000,
  tempo_limite_ms: 5 * 60000,
  tempo_resposta_ms: 60000,
  recusas_para_pausar: 2,
  espera_sem_acesso_ms: 2 * 60000,
  espera_apos_erro_ms: 30000,
  lotes_sem_extensao: 2,
  espera_extensao_ms: 2 * 60000,
  passo_ms: 500,
};

const ERRO_NAO_ABRIU = 'a extensão não abriu a compra';
const CODIGO_OK = /^\d{10,}$/;

export function comprasnetUrl(codigo) {
  return `https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/public/compras/acompanhamento-compra?compra=${codigo}`;
}

/**
 * Prioridade da compra: 'alta' (favorita marcada pelo usuário ou com o nome da empresa citado recentemente), 'media' (mensagem nova há pouco,
 * chat em movimento) ou 'baixa' (as demais).
 */
export function nivelDe(c, mencionadas, agora = Date.now(), ativaMs = TEMPOS.ativa_ms) {
  // A favorita automática (por menção antiga) não conta: senão quase tudo viraria prioridade alta.
  if ((c.favorita_manual ?? c.favorita) || (mencionadas && mencionadas.has(c.codigo_compra))) return 'alta';
  const t = Date.parse(c.ultima_captura || '');
  if (t && agora - t <= ativaMs) return 'media';
  return 'baixa';
}

/** Fila inicial: nunca capturadas, depois favoritas, depois as demais da mais antiga para a mais recente. */
export function construirFila(compras) {
  const novas = [], favoritas = [], demais = [];
  for (const c of compras) {
    if (!c.ultima_captura) novas.push(c);
    else if (c.favorita) favoritas.push(c);
    else demais.push(c);
  }
  const porCaptura = (a, b) => String(a.ultima_captura || '').localeCompare(String(b.ultima_captura || ''));
  return [...novas, ...favoritas.sort(porCaptura), ...demais.sort(porCaptura)].map((c) => c.codigo_compra);
}

export function criarCiclo({ ponte, estado, tempos = {} }) {
  const T = { ...TEMPOS, ...tempos };
  const TAMANHO_LOTE = T.janelas * T.abas_por_janela;

  let parar = true;
  let rodandoLaco = null;
  let compras = [];
  let ativas = new Set();
  let conhecidas = null;
  let mencionadas = new Set();      // compras com alerta de menção (nome da empresa citado)
  const ultimaVisita = new Map();   // codigo → quando o ciclo terminou de abrir a compra pela última vez (ms)
  let prioridade = [];
  let aberturas = Promise.resolve();
  const emCaptura = new Map(); // codigo → promise da captura em andamento (para fechar tudo ao parar)
  const escutas = new Map();   // codigo → função que recebe os estados vindos da extensão
  let volta = 1, feitas = 0;   // feitas = compras já tratadas nesta volta
  let aguardaPausa = async () => {};
  let avisoDoCiclo = '';

  ponte.aoEstado((codigo, est, synced) => { const f = escutas.get(codigo); if (f) f(est, synced); });

  const s = () => estado.e.situacao;
  function marcar(codigo, sit) { estado.set({ situacao: { [codigo]: { ...sit, em: new Date().toISOString() } } }); }
  function publicar(extra = {}) {
    estado.set({ ciclo: { ligado: !parar, volta, em_andamento: emCaptura.size, feitas, ativas: ativas.size, ...extra } });
  }
  function aviso(texto) {
    if (texto === avisoDoCiclo) return;
    avisoDoCiclo = texto;
    estado.set({ ciclo: { aviso: texto } });
    if (texto) estado.log(texto, 'aviso');
  }

  /** Espera `ms`, ou até parar, ou até `acordar()` responder true. */
  function esperar(ms, acordar = () => false) {
    return new Promise((resolve) => {
      const fim = Date.now() + ms;
      const t = setInterval(() => {
        if (parar || acordar() || Date.now() >= fim) { clearInterval(t); resolve(); }
      }, Math.min(T.passo_ms, 250));
    });
  }

  /** Quanto tempo a compra pode esperar entre uma visita e a próxima (a menor das prioridades que ela tem). */
  function intervaloDe(c, agora) {
    const alvos = [];
    if (nivelDe(c, mencionadas, agora, T.ativa_ms) === 'alta') alvos.push(T.revisita_alta_ms);
    if (Date.parse(c.ultima_captura || '') > agora - T.ativa_ms) alvos.push(T.revisita_ativa_ms); // chat em movimento
    return alvos.length ? Math.min(...alvos) : T.revisita_demais_ms;
  }
  function publicarNiveis() {
    const agora = Date.now();
    const niveis = {};
    for (const c of compras) niveis[c.codigo_compra] = nivelDe(c, mencionadas, agora, T.ativa_ms);
    estado.e.prioridade = niveis;
  }

  /** Recebe a lista de compras (lida do Supabase) e, se vier, quais têm o nome da empresa citado. As cadastradas agora passam na frente. */
  function atualizarCompras(lista, citadas = null) {
    if (citadas) mencionadas = new Set(citadas);
    compras = lista.filter((c) => CODIGO_OK.test(String(c.codigo_compra)));
    ativas = new Set(compras.map((c) => c.codigo_compra));
    const antes = conhecidas;
    conhecidas = new Set(ativas);
    if (antes && !parar) {
      for (const c of compras) {
        if (antes.has(c.codigo_compra) || prioridade.includes(c.codigo_compra)) continue;
        prioridade.push(c.codigo_compra);
        marcar(c.codigo_compra, { estado: 'fila' });
        estado.log(`Compra nova ${c.codigo_compra}: vai na frente.`);
      }
    }
    for (const k of Object.keys(s())) if (!ativas.has(k)) delete s()[k];
    // As conferências ficam guardadas mesmo que a compra saia da lista por um instante (leitura parcial do banco);
    // só somem as de compras que não aparecem há mais de 30 dias.
    const corte = Date.now() - 30 * 86400000;
    for (const [k, quando] of Object.entries(estado.e.verificadas)) if (!ativas.has(k) && Date.parse(quando) < corte) delete estado.e.verificadas[k];
    publicarNiveis();
    publicar();
  }

  /**
   * A próxima compra: as recém-cadastradas primeiro; depois a mais atrasada para a sua prioridade
   * (tempo desde a última visita ÷ intervalo desejado). Nunca visitadas/capturadas têm atraso máximo.
   */
  function proxima() {
    while (prioridade.length) {
      const codigo = prioridade.shift();
      if (ativas.has(codigo) && !emCaptura.has(codigo)) return codigo;
    }
    const agora = Date.now();
    let melhor = null, melhorAtraso = -1;
    for (const c of compras) {
      const k = c.codigo_compra;
      if (emCaptura.has(k)) continue;
      const ult = Math.max(ultimaVisita.get(k) || 0, Date.parse(estado.e.verificadas[k] || '') || 0, Date.parse(c.ultima_captura || '') || 0);
      if (ult && agora - ult < T.volta_minima_ms) continue;
      const atraso = (agora - ult) / intervaloDe(c, agora);
      if (atraso > melhorAtraso) { melhor = k; melhorAtraso = atraso; }
    }
    return melhor;
  }

  // As aberturas saem uma de cada vez (a primeira aba de cada janela é quem cria a janela).
  function abrirEmOrdem(codigo, janela) {
    const r = aberturas.then(async () => {
      await aguardaPausa(); // durante uma pausa (recusas, extensão parada) nada novo é aberto
      return parar ? { ok: false, error: 'parado' } : ponte.abrir(comprasnetUrl(codigo), janela);
    });
    aberturas = r.catch(() => {}).then(() => esperar(T.espaco_aberturas_ms));
    return r;
  }

  async function abrirCaptura(codigo, janela) {
    marcar(codigo, { estado: 'abrindo' });
    const fim = { s: null, respondeu: false };
    escutas.set(codigo, (e, synced) => {
      fim.respondeu = true;
      if (e === 'captcha') marcar(codigo, { estado: 'captcha', synced });
      else if (e !== 'registrado') fim.s = { estado: e, synced };
    });
    try {
      const r = await abrirEmOrdem(codigo, janela);
      if (!r.ok) {
        marcar(codigo, parar ? { estado: 'parado' } : { estado: 'erro', detalhe: ERRO_NAO_ABRIU });
        return;
      }
      if (!fim.s) marcar(codigo, { estado: 'capturando' });
      const inicio = Date.now();
      while (!fim.s && !parar && Date.now() - inicio < T.tempo_limite_ms) {
        if (!fim.respondeu && Date.now() - inicio > T.tempo_resposta_ms) {
          fim.s = { estado: 'sem_resposta', detalhe: 'o Comprasnet não carregou a compra (confira se está logado)' };
          break;
        }
        await esperar(1000, () => !!fim.s);
      }
      marcar(codigo, fim.s ?? { estado: parar ? 'parado' : 'tempo' });
      if (fim.s?.estado === 'concluido') estado.verificada(codigo);
      if (!r.already_open) await ponte.fechar(codigo);
    } finally {
      escutas.delete(codigo);
    }
  }

  // Fila contínua: TAMANHO_LOTE "vagas" (janelas × abas). Quando uma compra termina (ou é pulada),
  // a vaga dela já abre a próxima, sem esperar as outras do grupo. Antes cada lote esperava a compra
  // mais lenta (ex.: 1 min por uma compra "em fase de início" que não abre o chat) com as demais vagas paradas.
  async function rodarFila() {
    let pausaAte = 0;          // até quando ninguém abre compra nova (recusas, extensão parada, volta mínima)
    let fimDaPausa = 0;        // aberturas feitas depois disso provam que o problema passou
    let semAbrir = 0;          // pedidos seguidos que a extensão não atendeu
    const recentes = [];       // últimos resultados (para contar recusas do portal)

    const pausar = (ms) => { pausaAte = Math.max(pausaAte, Date.now() + ms); fimDaPausa = pausaAte; };
    const esperarPausa = async () => { while (!parar && Date.now() < pausaAte) await esperar(pausaAte - Date.now()); };
    // Antes de abrir de fato: respeita a pausa e não manda abrir com a extensão desconectada.
    aguardaPausa = async () => {
      await esperarPausa();
      while (!parar && !ponte.conectada()) await esperar(1000, () => ponte.conectada());
    };

    function aoTerminar(codigo, abriuEm) {
      const sit = s()[codigo];
      const est = sit?.estado;
      if (sit && ['sem_acesso', 'erro', 'tempo', 'sem_resposta'].includes(est)) {
        estado.log(`Compra ${codigo}: ${est}${sit.detalhe ? ' — ' + sit.detalhe : ''}.`, 'aviso');
      }
      ultimaVisita.set(codigo, Date.now());
      feitas++;

      // Extensão que não abre nada, vez após vez = ela parou de responder.
      const naoAbriu = est === 'erro' && sit.detalhe === ERRO_NAO_ABRIU;
      semAbrir = naoAbriu ? semAbrir + 1 : 0;
      if (semAbrir >= T.lotes_sem_extensao * TAMANHO_LOTE && !parar) {
        semAbrir = 0;
        aviso('A extensão PEPPACORP Monitor não está abrindo as compras. Confira a extensão em chrome://extensions (recarregue-a). O ciclo continua tentando a cada 2 minutos.');
        pausar(T.espera_extensao_ms);
      }

      // Várias recusas entre as últimas compras = sessão do gov.br expirada: abrir mais abas só piora.
      recentes.push(est);
      if (recentes.length > TAMANHO_LOTE) recentes.shift();
      const recusadas = recentes.filter((e) => e === 'sem_acesso').length;
      if (recusadas >= T.recusas_para_pausar && !parar) {
        recentes.length = 0;
        aviso('O Comprasnet recusou o acesso (sessão expirada ou verificação). Entre de novo no Comprasnet no Chrome: o ciclo continua tentando sozinho a cada 2 minutos.');
        pausar(T.espera_sem_acesso_ms);
      } else if (avisoDoCiclo && !naoAbriu && est !== 'sem_acesso' && abriuEm >= fimDaPausa) {
        aviso('');
      }

      // Uma "volta" é o mesmo número de visitas que há compras (as prioritárias entram mais de uma vez).
      if (ativas.size > 0 && feitas >= ativas.size) {
        volta++;
        feitas = 0;
      }
      publicar();
    }

    async function vaga(i) {
      const janela = Math.floor(i / T.abas_por_janela);
      while (!parar) {
        try {
          if (!ponte.conectada()) {
            aviso('Aguardando a extensão PEPPACORP Monitor conectar ao Monitor PC (o Chrome precisa estar aberto com a extensão v1.3.0 ou mais nova).');
            publicar({ aguardando: 'extensão' });
            await esperar(2000, () => ponte.conectada());
            continue;
          }
          if (Date.now() < pausaAte) { await esperarPausa(); continue; }
          if (!ativas.size) {
            publicar({ aguardando: 'compras' });
            await esperar(2000, () => ativas.size > 0);
            continue;
          }
          if (avisoDoCiclo.startsWith('Aguardando a extensão')) aviso('');
          const codigo = proxima();
          if (!codigo) { await esperar(1000); continue; } // todas visitadas há menos de 1 min ou em andamento

          const abriuEm = Date.now();
          publicar({ aguardando: '' });
          const p = abrirCaptura(codigo, janela).catch((e) => {
            marcar(codigo, { estado: 'erro', detalhe: (e && e.message) || 'erro inesperado' });
          });
          emCaptura.set(codigo, p);
          await p;
          emCaptura.delete(codigo);
          aoTerminar(codigo, abriuEm);
        } catch (e) {
          estado.log(`Erro no ciclo (${(e && e.message) || e}). Tenta de novo em ${Math.round(T.espera_apos_erro_ms / 1000)} s.`, 'erro');
          await esperar(T.espera_apos_erro_ms);
        }
      }
    }

    await Promise.all(Array.from({ length: TAMANHO_LOTE }, (_, i) => vaga(i)));
  }

  async function laco() {
    while (!parar) {
      try {
        await rodarFila();
      } catch (e) {
        estado.log(`Erro no ciclo (${(e && e.message) || e}). Tenta de novo em ${Math.round(T.espera_apos_erro_ms / 1000)} s.`, 'erro');
        await esperar(T.espera_apos_erro_ms);
      }
    }
  }

  /** Liga o ciclo (não faz nada se já estiver ligado). */
  function ligar() {
    if (!parar) return;
    parar = false;
    volta = 1; feitas = 0; prioridade = []; avisoDoCiclo = '';
    for (const c of compras) marcar(c.codigo_compra, { estado: 'fila' });
    estado.log('Ciclo ligado.');
    publicar({ aguardando: '', aviso: '' });
    rodandoLaco = laco().finally(() => { publicar({ aguardando: '' }); });
  }

  /** Desliga o ciclo e fecha no Chrome as páginas que ele abriu. */
  async function desligar() {
    if (parar) return;
    parar = true;
    estado.log('Ciclo parado; fechando as páginas do Comprasnet abertas por ele.');
    const codigos = [...emCaptura.keys()];
    await Promise.allSettled(codigos.map((c) => ponte.fechar(c)));
    await rodandoLaco;
    rodandoLaco = null;
    emCaptura.clear();
    for (const k of Object.keys(s())) if (['fila', 'abrindo', 'capturando', 'captcha'].includes(s()[k].estado)) delete s()[k];
    avisoDoCiclo = '';
    publicar({ aguardando: '', aviso: '' });
  }

  return { ligar, desligar, atualizarCompras, ligado: () => !parar };
}
