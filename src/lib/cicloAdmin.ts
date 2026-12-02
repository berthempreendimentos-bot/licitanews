"use client";

import { useSyncExternalStore } from "react";
import { abrirNoComprasnet, detectarExtensao, escutarCaptura, fecharNoComprasnet, pedirEstadoCaptura, verificarSeHaNovidade } from "./extensao";
import { fetchAdmin } from "./useAdmin";
import { serviceClient } from "./supabase";
import type { CompraAdmin } from "@/app/api/admin/monitoramento/route";
import type { Empresa } from "@/lib/types";

/**
 * Robô do administrador: atualiza no Comprasnet as compras monitoradas por TODOS os usuários
 * (a captura do administrador é gravada para cada usuário que monitora a compra).
 * Fica neste módulo, e não numa página, para continuar rodando enquanto o administrador navega.
 */

/**
 * Cada lote abre JANELAS janelas minimizadas com ABAS_POR_JANELA compras cada.
 * Poucas abas por vez: cada uma passa pelo captcha do portal ao carregar e, com muitas juntas,
 * o Comprasnet recusa o acesso.
 */
export const JANELAS = 2;
export const ABAS_POR_JANELA = 3;
/** Intervalo entre uma abertura e a próxima (espalha os captchas). */
const ESPACO_ABERTURAS_MS = 4000;
/** Uma volta pela fila nunca dura menos que isto (compras puladas por "sem novidades" são rápidas). */
const VOLTA_MINIMA_MS = 60000;
export const TAMANHO_LOTE = JANELAS * ABAS_POR_JANELA;
/** Tempo máximo para uma compra importar o chat antes de passar para a próxima. */
export const TEMPO_LIMITE_MS = 5 * 60000;
/** A compra precisa responder (portal carregado e logado) em até este tempo; senão é pulada. */
const TEMPO_RESPOSTA_MS = 60000;
/** Compras do mesmo lote com "acesso não autorizado" no portal a partir das quais o ciclo espera antes do próximo lote. */
const RECUSAS_PARA_PAUSAR = 2;
/** Quanto o ciclo espera (sem parar) depois de várias recusas do portal. */
const ESPERA_SEM_ACESSO_MS = 2 * 60000;
/** Quanto o ciclo espera (sem parar) depois de um erro inesperado. */
const ESPERA_APOS_ERRO_MS = 30000;
/** Tempo entre tentativas de retomar o ciclo quando a extensão ainda não respondeu. */
const RETOMAR_MS = 15000;
const CHAVE_ATIVO = "peppa_ciclo_ativo";
/** Nome da trava (Web Locks) que garante um único ciclo rodando neste navegador. */
const TRAVA_CICLO = "peppa-ciclo-admin";
/** De quanto em quanto tempo procura compras novas cadastradas pelos usuários. */
export const VERIFICAR_NOVAS_MS = 20000;
/** Versão mínima da extensão (avisa o fim da captura e reenvia o estado de abas já abertas). */
const VERSAO_MINIMA = "1.0.0";

export type EstadoCiclo = "fila" | "abrindo" | "capturando" | "captcha" | "concluido" | "incompleto" | "encerrado" | "nao_monitorada" | "sem_resposta" | "sem_chat" | "sem_acesso" | "tempo" | "erro" | "parado";
export type Situacao = { estado: EstadoCiclo; synced?: number; detalhe?: string };

/** rodando: robô ligado. ciclo: volta atual pela fila (ao terminar uma, começa a próxima sem pausa). */
export type CicloEstado = {
  compras: CompraAdmin[];
  recentes: string[];
  situacao: Record<string, Situacao>;
  rodando: boolean;
  ciclo: number;
  lote: number;
  carregando: boolean;
  erro: string;
  aviso: string;
  tempos_ciclo: Record<string, number[]>;
};

let estado: CicloEstado = {
  compras: [], recentes: [], situacao: {}, rodando: false, ciclo: 0, lote: 0, carregando: false, erro: "", aviso: "", tempos_ciclo: {},
};
const ouvintes = new Set<() => void>();
function set(parcial: Partial<CicloEstado>) {
  estado = { ...estado, ...parcial };
  ouvintes.forEach((f) => f());
}
function marcar(codigo: string, s: Situacao) {
  set({ situacao: { ...estado.situacao, [codigo]: s } });
}

export function useCiclo(): CicloEstado {
  return useSyncExternalStore(
    (f) => { ouvintes.add(f); return () => ouvintes.delete(f); },
    () => estado,
    () => estado,
  );
}

// Fila: as compras novas (prioridade) passam na frente das demais.
let parar = false;
let prioridade: string[] = [];
let fila: string[] = [];
let ativas = new Set<string>();
let conhecidas: Set<string> | null = null;
let vigia: ReturnType<typeof setInterval> | null = null;

/** "0.10.0" > "0.5.0" (comparação por partes, não por texto). */
function versaoMinima(versao: string, minima: string) {
  const a = versao.split(".").map(Number), b = minima.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return true;
}

/**
 * Relógio do ciclo. Com a aba escondida ou minimizada o Chrome reduz os timers da página a um
 * disparo por minuto: cada espera de 1 s passaria a durar até 1 min e o ciclo ficaria dezenas de
 * vezes mais lento, como se tivesse parado. Os timers de um Worker não são reduzidos.
 */
const batidas = new Set<() => void>();
let relogio: Worker | null | undefined;
function assinarRelogio(f: () => void): () => void {
  if (relogio === undefined) {
    try {
      const url = URL.createObjectURL(new Blob(["setInterval(function(){postMessage(0)},500)"], { type: "text/javascript" }));
      relogio = new Worker(url);
      relogio.onmessage = () => batidas.forEach((b) => b());
    } catch {
      relogio = null;
    }
  }
  batidas.add(f);
  return () => { batidas.delete(f); };
}

/** Espera `ms`, ou até parar, ou até `acordar()` responder true. */
function esperar(ms: number, acordar: () => boolean = () => false) {
  return new Promise<void>((resolve) => {
    const fim = Date.now() + ms;
    const conferir = () => {
      if (parar || acordar() || Date.now() >= fim) { desligar(); resolve(); }
    };
    // O timer da página fica de reserva, caso o Worker não possa ser criado.
    const t = setInterval(conferir, 500);
    const soltar = assinarRelogio(conferir);
    const desligar = () => { clearInterval(t); soltar(); };
  });
}

const CHAVE_RECARGA = "peppa_ciclo_recarga";
/** Intervalo mínimo entre duas recargas automáticas da página (evita laço de recarga). */
const RECARGA_MINIMA_MS = 10 * 60000;
/** Lotes seguidos em que a extensão não abriu nenhuma compra, a partir dos quais se considera que ela parou de responder. */
const LOTES_SEM_EXTENSAO = 2;

/**
 * A extensão foi atualizada/recarregada: o script dela nesta página fica órfão e não responde mais,
 * e o ciclo giraria sem abrir nada. Recarregar a página reconecta (o ciclo volta sozinho, pela marca
 * de "ativo"). Devolve false se já recarregou há pouco (aí só avisa).
 */
function recarregarSeExtensaoMorta(): boolean {
  try {
    const ultima = Number(sessionStorage.getItem(CHAVE_RECARGA) || 0);
    if (Date.now() - ultima < RECARGA_MINIMA_MS) return false;
    sessionStorage.setItem(CHAVE_RECARGA, String(Date.now()));
  } catch {
    return false;
  }
  set({ aviso: "A extensão parou de responder (foi atualizada ou reiniciada). Recarregando a página para reconectar; o ciclo volta sozinho." });
  setTimeout(() => window.location.reload(), 1500);
  return true;
}

/**
 * Busca a lista no servidor. Compras que não estavam na lista (cadastradas agora por algum usuário)
 * vão para o topo e, com o ciclo rodando, para a frente da fila, sem interromper o que está aberto.
 */
export async function carregar(silencioso = false): Promise<CompraAdmin[]> {
  if (!silencioso) set({ carregando: true });
  try {
    const { compras: lista } = (await fetchAdmin("/api/admin/monitoramento")) as { compras: CompraAdmin[] };
    const antes = conhecidas;
    const novas = antes ? lista.filter((c) => !antes.has(c.codigo_compra)).map((c) => c.codigo_compra) : [];
    conhecidas = new Set(lista.map((c) => c.codigo_compra));
    ativas = conhecidas;
    let recentes = estado.recentes;
    if (novas.length) {
      recentes = [...novas, ...recentes.filter((c) => !novas.includes(c))];
      if (estado.rodando) {
        for (const c of novas) {
          if (prioridade.includes(c)) continue;
          prioridade.push(c);
          marcar(c, { estado: "fila" });
        }
      }
    }
    // Novas no topo (a mais recente primeiro); depois as demais, as mais desatualizadas primeiro.
    const novasCompras = lista.filter((c) => recentes.includes(c.codigo_compra) || !c.ultima_captura);
    const comCaptura = lista.filter((c) => !novasCompras.some((nc) => nc.codigo_compra === c.codigo_compra));
    comCaptura.sort((a, b) => (a.ultima_captura || "").localeCompare(b.ultima_captura || ""));
    set({ erro: "", recentes, compras: [...novasCompras, ...comCaptura] });
    return lista;
  } catch (e) {
    set({ erro: (e as Error).message });
    return [];
  } finally {
    if (!silencioso) set({ carregando: false });
  }
}

/** Procura compras novas de tempos em tempos (chamado ao entrar como administrador). */
export function vigiar() {
  if (vigia) return;
  void carregar();
  vigia = setInterval(() => void carregar(true), VERIFICAR_NOVAS_MS);
}

// As aberturas saem uma de cada vez: a primeira aba de cada janela é quem cria a janela.
let aberturas: Promise<unknown> = Promise.resolve();
function abrirEmOrdem(codigo: string, janela: number) {
  const r = aberturas.then(() => abrirNoComprasnet(codigo, false, janela));
  aberturas = r.catch(() => {}).then(() => esperar(ESPACO_ABERTURAS_MS));
  return r;
}

/** Próxima compra da fila: primeiro as novas, depois as demais (pula as que saíram do monitoramento). */
function proxima(): string | null {
  while (prioridade.length || fila.length) {
    const codigo = (prioridade.length ? prioridade : fila).shift()!;
    fila = fila.filter((c) => c !== codigo);
    if (ativas.has(codigo)) return codigo;
  }
  return null;
}

/**
 * Lotes de JANELAS janelas × ABAS_POR_JANELA abas. Ao iniciar cada lote,
 * abre todas as páginas do Comprasnet de uma vez (espaçadas de 4s),
 * processa as capturas conforme terminam e fecha cada aba individualmente.
 * Ao parar o ciclo, todas as páginas abertas são fechadas automaticamente.
 */
async function rodarFila() {
  let processadasNoCiclo = 0;
  let cicloAtual = estado.ciclo || 1;
  let inicioVolta = Date.now();
  let lotesSemExtensao = 0;

  while (!parar) {
    if (!prioridade.length && !fila.length) {
      await esperar(VERIFICAR_NOVAS_MS, () => prioridade.length > 0 || fila.length > 0);
      continue;
    }

    const lote: string[] = [];
    for (let c = proxima(); c; c = lote.length < TAMANHO_LOTE ? proxima() : null) lote.push(c);
    if (!lote.length) {
      await esperar(1000);
      continue;
    }

    set({ lote: estado.lote + 1 });

    // Abre todas as páginas do lote de uma vez (espaçadas por abrirEmOrdem).
    for (let i = 0; i < lote.length; i++) {
      const codigo = lote[i];
      const janela = Math.floor(i / ABAS_POR_JANELA);
      // Uma compra com erro não derruba o lote: fica marcada como erro e o ciclo segue.
      const capturePromise = abrirCaptura(codigo, janela).catch((e) => {
        marcar(codigo, { estado: "erro", detalhe: (e as Error).message || "erro inesperado" });
      });
      capturesAtivas.set(codigo, capturePromise);
    }

    // Aguarda todas as capturas do lote completarem.
    await Promise.all(lote.map((c) => capturesAtivas.get(c)!));

    // Atualiza o horário de captura das compras REALMENTE capturadas. A pulada ("sem novidades") não
    // entra: renovar a data dela adiaria a próxima verificação toda vez e ela nunca seria reaberta.
    const agoraIso = new Date().toISOString();
    for (const codigo of lote) {
      const sit = estado.situacao[codigo];
      if (sit?.estado === "concluido" && sit.detalhe !== "sem novidades") {
        const item = estado.compras.find((x) => x.codigo_compra === codigo);
        if (item) item.ultima_captura = agoraIso;
      }
    }

    // 1. As compras que acabaram de ser atualizadas vão para o FINAL DA FILA (fazendo o loop contínuo)
    for (const codigo of lote) {
      if (ativas.has(codigo)) {
        fila.push(codigo);
      }
    }

    // 2. Move os itens do lote para o final da lista exibida na tabela
    const loteSet = new Set(lote);
    const naoProcessadas = estado.compras.filter((c) => !loteSet.has(c.codigo_compra));
    const processadas = lote.map((cod) => estado.compras.find((c) => c.codigo_compra === cod)).filter(Boolean) as CompraAdmin[];
    set({ compras: [...naoProcessadas, ...processadas] });

    // 3. Incrementa o ciclo quando uma rodada completa de compras ativas for concluída
    processadasNoCiclo += lote.length;
    if (ativas.size > 0 && processadasNoCiclo >= ativas.size) {
      cicloAtual++;
      processadasNoCiclo = 0;
      set({ ciclo: cicloAtual });
      // Com a maioria das compras pulada ("sem novidades"), a volta termina em segundos: sem uma
      // volta mínima, o ciclo consultaria o servidor sem parar.
      const duracao = Date.now() - inicioVolta;
      if (duracao < VOLTA_MINIMA_MS) await esperar(VOLTA_MINIMA_MS - duracao);
      inicioVolta = Date.now();
    }

    // Lote inteiro sem a extensão abrir nada, várias vezes seguidas = a extensão parou de responder.
    const semExtensao = lote.every((c) => estado.situacao[c]?.estado === "erro" && estado.situacao[c]?.detalhe === "a extensão não abriu a compra");
    lotesSemExtensao = semExtensao ? lotesSemExtensao + 1 : 0;
    if (lotesSemExtensao >= LOTES_SEM_EXTENSAO) {
      lotesSemExtensao = 0;
      if (recarregarSeExtensaoMorta()) { await esperar(RECARGA_MINIMA_MS); continue; }
      set({ aviso: "A extensão PEPPACORP Monitor não está abrindo as compras. Recarregue esta página (F5) ou confira a extensão em chrome://extensions. O ciclo continua tentando a cada 2 minutos." });
      await esperar(ESPERA_SEM_ACESSO_MS);
      continue;
    }

    // Várias recusas no mesmo lote = sessão do gov.br expirada: abrir mais abas só piora.
    // O ciclo NÃO para (só para quando a página fecha ou o usuário clica em Parar): espera um
    // tempo, para não insistir no portal, e tenta o próximo lote — volta a capturar sozinho
    // assim que a pessoa entrar de novo no Comprasnet.
    const recusadas = lote.filter((c) => estado.situacao[c]?.estado === "sem_acesso").length;
    if (recusadas >= RECUSAS_PARA_PAUSAR) {
      set({ aviso: "O Comprasnet recusou o acesso (sessão expirada ou verificação). Entre de novo no Comprasnet neste navegador: o ciclo continua tentando sozinho a cada 2 minutos." });
      await esperar(ESPERA_SEM_ACESSO_MS);
    } else if (estado.aviso) {
      set({ aviso: "" });
    }
  }
}

/**
 * Mantém o ciclo rodando sem parar: um erro inesperado em qualquer lote não derruba o robô,
 * ele avisa, espera um pouco e recomeça de onde estava. Só sai quando `parar` for acionado
 * (botão Parar, sair da conta) — fechar a página encerra o robô junto.
 */
async function rodarSemParar() {
  while (!parar) {
    try {
      await rodarFila();
    } catch (e) {
      console.error("[ciclo] erro no lote, tentando de novo:", e);
      set({ aviso: `Erro no ciclo (${(e as Error).message}). O ciclo continua e tenta de novo em 30 segundos.` });
      await esperar(ESPERA_APOS_ERRO_MS);
    }
  }
}

/**
 * Mapa de capturas ativas do lote atual. Usado para fechar todas as páginas
 * do Comprasnet quando o ciclo é parado.
 */
const capturesAtivas = new Map<string, Promise<void>>();

/**
 * Abre a página da compra e aguarda a extensão avisar que a captura terminou.
 * Registra a promise no mapa de capturas ativas.
 */
async function abrirCaptura(codigo: string, janela: number): Promise<void> {
  marcar(codigo, { estado: "abrindo" });

  // Sync incremental: verifica se há mensagens novas ANTES de abrir o browser.
  const pregaoAtual = estado.compras.find((c) => c.codigo_compra === codigo);
  const since = pregaoAtual?.ultima_captura ? String(pregaoAtual.ultima_captura) : null;

  if (since) {
    try {
      const sb = serviceClient();
      if (!sb) throw new Error("no_supabase");
      const { data: session } = await sb.auth.getSession();
      const uid = session?.session?.user?.id;
      if (uid) {
        const { data: empRow } = await sb
          .from("records")
          .select("data")
          .eq("user_id", uid)
          .eq("collection", "empresa")
          .maybeSingle();
        const ingestKey = empRow?.data?.ingest_key as string | undefined;
        if (ingestKey) {
          const temNovidade = await verificarSeHaNovidade(codigo, since, ingestKey);
          if (!temNovidade) {
            console.log(`[ciclo] SKIP sync-incremental compra=${codigo} since=${since} → sem novidades`);
            const tempo = Date.now();
            const historico = estado.tempos_ciclo?.[codigo] || [];
            set({ tempos_ciclo: { ...estado.tempos_ciclo, [codigo]: [...historico.slice(-4), 0] } });
            marcar(codigo, { estado: "concluido", synced: 0, detalhe: "sem novidades" });
            return;
          }
          console.log(`[ciclo] SYNC-INCREMENTAL: há novidade compra=${codigo} since=${since} → abre browser`);
        } else {
          console.log(`[ciclo] SEM INGEST-KEY user=${uid} → abre browser sem verificação`);
        }
      }
    } catch (e) {
      console.log(`[ciclo] FALHA sync check compra=${codigo}: ${(e as Error).message} → abre browser`);
    }
  } else {
    console.log(`[ciclo] compra=${codigo} sem captura anterior (primeira vez) → abre browser`);
  }

  const inicioProcessamento = Date.now();
  const fim: { s: Situacao | null; respondeu: boolean } = { s: null, respondeu: false };

  const pararDeEscutar = escutarCaptura(codigo, (e, synced) => {
    fim.respondeu = true;
    if (e === "captcha") marcar(codigo, { estado: "captcha", synced });
    else if (e !== "registrado") fim.s = { estado: e, synced };
  });

  try {
    const r = await abrirEmOrdem(codigo, janela);
    if (!r.ok) {
      const tempo = Date.now() - inicioProcessamento;
      const historico = estado.tempos_ciclo?.[codigo] || [];
      set({ tempos_ciclo: { ...estado.tempos_ciclo, [codigo]: [...historico.slice(-4), tempo] } });
      marcar(codigo, { estado: "erro", detalhe: "a extensão não abriu a compra" });
      return;
    }
    if (r.jaAberta) pedirEstadoCaptura(codigo);
    if (!fim.s) marcar(codigo, { estado: "capturando" });

    const inicio = Date.now();
    while (!fim.s && !parar && Date.now() - inicio < TEMPO_LIMITE_MS) {
      if (!fim.respondeu && Date.now() - inicio > TEMPO_RESPOSTA_MS) {
        fim.s = { estado: "sem_resposta", detalhe: "o Comprasnet não carregou a compra (confira se está logado)" };
        break;
      }
      await esperar(1000);
    }
    marcar(codigo, fim.s ?? { estado: parar ? "parado" : "tempo" });
    const tempo = Date.now() - inicioProcessamento;
    const historico = estado.tempos_ciclo?.[codigo] || [];
    set({ tempos_ciclo: { ...estado.tempos_ciclo, [codigo]: [...historico.slice(-4), tempo] } });
    if (!r.jaAberta) await fecharNoComprasnet(codigo);
  } finally {
    pararDeEscutar();
  }
}

/**
 * Fecha todas as páginas do Comprasnet abertas no lote atual.
 * Chamado quando o ciclo é parado.
 */
async function closeLoteAtual() {
  const closes = [...capturesAtivas.entries()].map(async ([codigo, promise]) => {
    try {
      // Aguarda até 3s pela captura terminar naturalmente; senão, força fechamento.
      await Promise.race([promise, esperar(3000)]);
    } catch {
      // Timeout ou erro: força fechar a aba.
    }
    try {
      await fecharNoComprasnet(codigo);
    } catch {
      // Ignora erro de fechamento (aba pode já estar fechada).
    }
  });
  capturesAtivas.clear();
  await Promise.allSettled(closes);
}

/**
 * Constrói a fila contínua de monitoramento:
 * 1. NOVAS compras (em `recentes` ou nunca capturadas) → FRENTE da fila
 * 2. FAVORITAS → logo após as novas (prioridade no ciclo)
 * 3. DEMAIS → ordenadas das mais antigas (meio) para as mais recentemente atualizadas (FIM da fila)
 * Isso cria um loop contínuo onde quem acabou de atualizar aguarda o fim da fila para rodar de novo.
 */
function construirFila(): string[] {
  const capturaMap = new Map<string, string | null>();
  const favoritaMap = new Map<string, boolean>();
  for (const c of estado.compras) {
    capturaMap.set(c.codigo_compra, c.ultima_captura);
    favoritaMap.set(c.codigo_compra, !!c.favorita);
  }

  const ativasList = [...ativas];

  // 1. NOVAS: em estado.recentes ou que nunca tiveram nenhuma captura (ultima_captura nula)
  const novas = ativasList.filter((c) => estado.recentes.includes(c) || !capturaMap.get(c));

  // 2. FAVORITAS (já capturadas) + 3. DEMAIS
  const comCaptura = ativasList.filter((c) => !novas.includes(c));
  const favoritas = comCaptura.filter((c) => favoritaMap.get(c));
  const demais = comCaptura.filter((c) => !favoritaMap.get(c));

  // Ordena demais: as que têm a última captura mais antiga vêm primeiro,
  // e as atualizadas mais recentemente vão para o FINAL DA FILA.
  demais.sort((a, b) => {
    const ta = capturaMap.get(a) || "";
    const tb = capturaMap.get(b) || "";
    return ta.localeCompare(tb);
  });

  // Fila: [NOVAS na frente] -> [FAVORITAS em seguida] -> [Demais (mais antigas primeiro)]
  return [...novas, ...favoritas, ...demais];
}

/** A marca "ciclo ativo" continua no navegador? (sem acesso ao armazenamento, considera ativa) */
function marcaAtiva() {
  try { return localStorage.getItem(CHAVE_ATIVO) === "1"; } catch { return true; }
}

let iniciando = false;

/**
 * Liga o ciclo. Ele roda até a página fechar ou o usuário parar (botão Parar / sair da conta).
 * `retomando`: chamada automática ao abrir/recarregar a página com o ciclo ligado. Aí, se a
 * extensão ainda não respondeu, a marca de "ativo" fica e ele tenta de novo sozinho.
 */
export async function iniciar(retomando = false) {
  if (estado.rodando || iniciando) return;
  iniciando = true;
  try {
    localStorage.setItem(CHAVE_ATIVO, "1");
  } catch {}
  set({ aviso: "" });
  const versao = await detectarExtensao(3000);

  // Parou (botão Parar) enquanto procurava a extensão: não liga.
  if (!marcaAtiva()) { iniciando = false; return; }

  const falhou = (aviso: string) => {
    iniciando = false;
    if (retomando) setTimeout(() => { if (marcaAtiva()) void iniciar(true); }, RETOMAR_MS);
    else { try { localStorage.removeItem(CHAVE_ATIVO); } catch {} }
    set({ aviso });
  };
  if (!versao) return falhou("Extensão PEPPACORP Monitor não encontrada neste navegador. Instale-a em Conectar Robô.");
  if (!versaoMinima(versao, VERSAO_MINIMA)) {
    return falhou(`A extensão está na v${versao}. O ciclo precisa da v${VERSAO_MINIMA} ou mais nova: baixe de novo em Conectar Robô.`);
  }
  const executar = async () => {
    parar = false;
    prioridade = [];
    iniciando = false;
    set({ rodando: true, ciclo: 1, lote: 0 });
    try {
      await carregar(true);
      fila = construirFila();
      const mapCompras = new Map(estado.compras.map((c) => [c.codigo_compra, c]));
      const comprasOrdenadas = fila.map((cod) => mapCompras.get(cod)).filter(Boolean) as CompraAdmin[];
      set({
        compras: comprasOrdenadas.length ? comprasOrdenadas : estado.compras,
        situacao: Object.fromEntries(fila.map((c) => [c, { estado: "fila" as EstadoCiclo }])),
      });
      await rodarSemParar();
    } finally {
      set({ rodando: false });
      void carregar(true);
    }
  };

  // Um ciclo só por navegador, mesmo com a página aberta em duas abas (ou reaberta pelo vigia do PC):
  // dois ciclos abririam as mesmas compras em dobro e o Comprasnet recusa o acesso.
  // A trava vale enquanto o ciclo roda e se solta sozinha quando ele para ou a aba fecha.
  if (typeof navigator === "undefined" || !navigator.locks) return executar();
  await navigator.locks.request(TRAVA_CICLO, { ifAvailable: true }, async (trava) => {
    if (!trava) {
      iniciando = false;
      set({ aviso: "O ciclo já está rodando em outra aba deste navegador. Esta aba assume sozinha se aquela fechar." });
      // Retomada automática: se a outra aba fechar, esta pega o ciclo (a menos que alguém clique em Parar).
      if (retomando) setTimeout(() => { if (marcaAtiva()) void iniciar(true); }, RETOMAR_MS);
      return;
    }
    await executar();
  });
}

export function pararCiclo() {
  parar = true;

  // Fecha todas as páginas do Comprasnet abertas pelo ciclo.
  closeLoteAtual();

  try {
    localStorage.removeItem(CHAVE_ATIVO);
  } catch {}
  set({ rodando: false });
}

/** Ao sair da conta: para o ciclo e a vigia e esquece a lista. */
export function encerrarSessao() {
  parar = true;
  try {
    localStorage.removeItem(CHAVE_ATIVO);
  } catch {}
  if (vigia) clearInterval(vigia);
  vigia = null;
  conhecidas = null;
  set({ compras: [], recentes: [], situacao: {}, ciclo: 0, lote: 0, erro: "", aviso: "", tempos_ciclo: {} });
}
