import type { Alert, AlertasChat, ChatMessage, Disparo } from "./types";

/** Extrai o código da compra (≥10 dígitos) de um link do Comprasnet. Links do PNCP não servem (o número ali é o CNPJ). */
export function codigoCompraFromLink(link: string): string | null {
  if (pncpFromLink(link)) return null;
  try {
    const u = new URL(link.trim());
    for (const k of ["compra", "chaveCompra", "idCompra", "chave"]) {
      const v = u.searchParams.get(k);
      if (v && /^\d{10,}$/.test(v)) return v;
    }
    const m = u.pathname.match(/compras\/(\d{10,})/);
    if (m) return m[1];
  } catch {
    /* não é URL */
  }
  // Código digitado sozinho: UASG (6) + modalidade (2) + número (5) + ano (4).
  const raw = link.trim().match(/^(\d{17})$/);
  return raw ? raw[1] : null;
}

/** Link de edital do PNCP: pncp.gov.br/app/editais/{cnpj}/{ano}/{seq}. */
export function pncpFromLink(link: string): { cnpj: string; ano: number; seq: number } | null {
  const m = link.match(/pncp\.gov\.br\/.*editais\/(\d{14})\/(\d{4})\/(\d+)/);
  return m ? { cnpj: m[1], ano: Number(m[2]), seq: Number(m[3]) } : null;
}

const MODALIDADES: Record<string, string> = {
  "01": "Convite", "02": "Tomada de Preços", "03": "Concorrência", "05": "Pregão", "06": "Dispensa", "07": "Inexigibilidade",
};

/** Código da compra no Comprasnet: UASG (6) + modalidade (2) + número (5) + ano (4). */
export function parseCodigoCompra(codigo: string) {
  const m = codigo.match(/^(\d{6})(\d{2})(\d{5})(\d{4})$/);
  if (!m) return null;
  return { uasg: m[1], modalidade: MODALIDADES[m[2]] ?? "Compra", numero: `${Number(m[3])}/${m[4]}` };
}

/** "UASG 155010 — Pregão 30/2026" (ou o título salvo, se o código não seguir o padrão). */
export function tituloPregao(p: { codigo_compra: string; titulo: string }) {
  const c = parseCodigoCompra(p.codigo_compra);
  return c ? `UASG ${c.uasg} — ${c.modalidade} ${c.numero}` : p.titulo;
}

/** Normaliza a situação do monitoramento para exibição: suspensa → "Excluída", aguardando proposta → "Não foi iniciada". */
export function rotuloSituacaoMonitoramento(s: string | null | undefined): string {
  const t = (s ?? "").trim();
  if (!t) return "—";
  if (/suspens/i.test(t)) return "Excluída";
  if (/aguardando\s*proposta/i.test(t)) return "Não foi iniciada";
  return t;
}
export function orgaoPregao(p: { orgao?: string; municipio?: string; uf?: string }) {
  const local = [p.municipio, p.uf].filter(Boolean).join("/");
  return [p.orgao, local].filter(Boolean).join(" — ");
}

/** Página pública de acompanhamento da compra no Comprasnet (onde fica o chat). */
export function comprasnetUrl(codigo: string) {
  return `https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/public/compras/acompanhamento-compra?compra=${codigo}`;
}

const EVENTS: { evento: string; re: RegExp; prioridade: Alert["prioridade"] }[] = [
  { evento: "CONVOCAÇÃO", re: /convocad[oa]|convoca[çc][ãa]o/i, prioridade: "Alta" },
  { evento: "PRAZO", re: /prazo|horas?\b.*(para|até)|at[ée] as \d{1,2}[:h]/i, prioridade: "Alta" },
  { evento: "HABILITAÇÃO", re: /habilita[çc][ãa]o|inabilitad|habilitad/i, prioridade: "Média" },
  { evento: "RECURSO", re: /recurso|inten[çc][ãa]o de recorrer/i, prioridade: "Média" },
  { evento: "SUSPENSÃO", re: /suspens[ao]|suspend/i, prioridade: "Média" },
  { evento: "SESSÃO ENCERRADA", re: /encerrad[ao]|finalizad[ao]/i, prioridade: "Baixa" },
  { evento: "REABERTURA", re: /reabert|retomad/i, prioridade: "Média" },
];

/** Opções de evento na configuração de alertas (na ordem da tela). */
export const EVENTOS_ALERTA = ["Menção", "Mensagem do pregoeiro", ...EVENTS.map((e) => e.evento)];

export const ALERTAS_PADRAO: AlertasChat = {
  popup: true,
  som: true,
  tipo_som: "sirene",
  volume: 0.8,
  repetir: true,
  eventos: ["Menção", "CONVOCAÇÃO", "PRAZO"],
};

export function alertasDaEmpresa(empresa: { alertas_chat?: AlertasChat }): AlertasChat {
  return { ...ALERTAS_PADRAO, ...(empresa.alertas_chat ?? {}) };
}

/** Verifica se um tipo de alerta corresponde aos eventos selecionados pelo usuário na configuração de alarme. */
export function alertaCorrespondeConfig(tipo: string, eventos: string[]): boolean {
  if (!eventos || !eventos.length) return false;
  const set = new Set(eventos);
  if (tipo === "Menção") return set.has("Menção");
  if (tipo === "Pregoeiro" || tipo === "Mensagem do pregoeiro") {
    return set.has("Mensagem do pregoeiro") || set.has("Pregoeiro");
  }
  return set.has(tipo);
}

/**
 * O alerta deve aparecer na lista? Os de chat (Menção, Suspensão, Prazo…) só aparecem se o usuário
 * marcou esse evento na configuração do alarme; os demais (ex.: documento vencendo) sempre aparecem.
 */
export function alertaVisivel(tipo: string, eventos: string[]): boolean {
  const ehEventoDeChat = tipo === "Pregoeiro" || EVENTOS_ALERTA.includes(tipo);
  return ehEventoDeChat ? alertaCorrespondeConfig(tipo, eventos) : true;
}

/** Alertas de mensagens do chat com mais de 4 dias (antes de hoje) não são criados nem mostrados. */
export const DIAS_MAXIMOS_ALERTA = 4;

/** Início do primeiro dia que ainda vale: hoje menos 4 dias, à meia-noite. */
export function limiteIdadeAlertaMs(agora = Date.now()): number {
  const d = new Date(agora);
  d.setHours(0, 0, 0, 0);
  return d.getTime() - DIAS_MAXIMOS_ALERTA * 24 * 60 * 60 * 1000;
}

/** A mensagem é antiga demais para virar alerta? (hora desconhecida = não é antiga) */
export function mensagemAntigaDemais(m: { id?: string; texto?: string | null; data_hora?: string | null; created_at?: string | null }, agora = Date.now()): boolean {
  const t = horaDaMensagemMs(m);
  return t !== null && t < limiteIdadeAlertaMs(agora);
}

/**
 * O alerta de chat é de uma mensagem antiga demais? O dia vem do id das mensagens lidas da tela
 * (`<compra>:chat_AAAAMMDD…`); nos demais usa a data do alerta. Alertas que não são de chat (documentos) nunca são antigos.
 */
export function alertaAntigo(a: { id: string; tipo: string; created_at: string }, agora = Date.now()): boolean {
  if (!(a.tipo === "Pregoeiro" || EVENTOS_ALERTA.includes(a.tipo))) return false;
  const dia = a.id.match(/:chat_(\d{4})(\d{2})(\d{2})/);
  const t = dia ? Date.parse(`${dia[1]}-${dia[2]}-${dia[3]}T12:00:00`) : Date.parse(a.created_at);
  return !Number.isNaN(t) && t < limiteIdadeAlertaMs(agora);
}

/**
 * O alerta deste tipo vale para esta mensagem? Cada evento escolhido pode valer só "de hoje em diante"
 * (config.eventos_desde[evento] = data) ou incluir as mensagens anteriores (sem data / "tudo").
 */
export function eventoNoPeriodo(tipo: string, cfg: AlertasChat, msg: { data_hora?: string | null; created_at?: string | null }): boolean {
  const chave = tipo === "Pregoeiro" ? "Mensagem do pregoeiro" : tipo;
  const desde = cfg.eventos_desde?.[chave];
  if (!desde || desde === "tudo") return true;
  const corte = Date.parse(desde);
  if (Number.isNaN(corte)) return true;
  const t = horaDaMensagemMs(msg);
  return t === null || t >= corte;
}

/**
 * A mensagem é recente o bastante para tocar alarme? (o histórico importado na primeira captura não toca).
 * O portal manda "2026-10-16 11:07:01.800" no horário de Brasília, sem fuso.
 *
 * `fallback` (opcional): horário da INGESTÃO, usado só quando o horário da própria mensagem é
 * desconhecido (a extração do DOM às vezes acha a data mas não a hora). Sem ele, uma mensagem
 * sem hora confiável é tratada como antiga — e nunca dispara alarme.
 */
export function recente(
  dataHora: string | null,
  agora = Date.now(),
  janelaMs = 2 * 60 * 60 * 1000,
  fallback?: string | null,
) {
  if (!dataHora) return true;
  if (!horaConfiavel(dataHora)) {
    // Horário desconhecido: só vale a pena tocar alarme se a mensagem acabou de chegar.
    if (!fallback) return false;
    return recente(fallback, agora, janelaMs);
  }
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(dataHora) ? dataHora : `${dataHora.replace(" ", "T")}-03:00`;
  const t = Date.parse(iso);
  return Number.isNaN(t) || agora - t <= janelaMs;
}

/**
 * A mensagem foi gerada no chat há pouco? Usa a hora do chat (inclusive a do rodapé do cartão);
 * sem ela, cai na regra de `recente` (hora da gravação como referência).
 */
export function mensagemRecente(
  m: { id?: string; texto?: string | null; data_hora?: string | null },
  agora = Date.now(),
  janelaMs = 2 * 60 * 60 * 1000,
  fallback?: string | null,
) {
  const t = horaDoChatMs(m);
  if (t !== null) return agora - t <= janelaMs;
  return recente(m.data_hora ?? null, agora, janelaMs, fallback);
}

/**
 * Quando a mensagem foi enviada no portal (ms). Sem hora confiável do portal, usa a de gravação.
 * O portal manda "2026-10-16 11:07:01.800" no horário de Brasília, sem fuso.
 */
export function horaDaMensagemMs(m: { id?: string; texto?: string | null; data_hora?: string | null; created_at?: string | null }): number | null {
  const doChat = horaDoChatMs(m);
  if (doChat !== null) return doChat;
  const dh = m.data_hora ?? null;
  if (dh && horaConfiavel(dh)) {
    const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(dh) ? dh : `${dh.replace(" ", "T")}-03:00`;
    const t = Date.parse(iso);
    if (!Number.isNaN(t)) return t;
  }
  const c = m.created_at ? Date.parse(m.created_at) : NaN;
  return Number.isNaN(c) ? null : c;
}

/**
 * De quanto em quanto tempo uma compra precisa ser reaberta no Comprasnet, conforme a última
 * mensagem dela. Sessão ativa é aberta em toda volta; as paradas, de tempos em tempos — assim o
 * ciclo abre bem menos páginas (e passa por menos captchas) sem deixar uma sessão que acordou
 * esperando mais do que 10 minutos.
 *
 * `idadeUltimaMensagemMs`: há quanto tempo veio a última mensagem (null = a compra ainda não tem nenhuma).
 */
export function intervaloVerificacaoMs(idadeUltimaMensagemMs: number | null): number {
  const MIN = 60000;
  if (idadeUltimaMensagemMs === null) return 10 * MIN; // sessão ainda não abriu: só confere de vez em quando
  if (idadeUltimaMensagemMs < 3 * 60 * MIN) return 0; // mensagem nas últimas 3 horas: sessão ativa, abre sempre
  if (idadeUltimaMensagemMs < 24 * 60 * MIN) return 10 * MIN; // falou hoje: a cada 10 minutos
  return 30 * MIN; // parada há mais de um dia: a cada 30 minutos
}

/** "07/12/2026 17:43" (horário de Brasília) -> ms. */
function msDeDataBR(d: string, mes: string, a: string, h: string, min: string): number | null {
  const t = Date.parse(`${a}-${mes}-${d}T${h}:${min}:00-03:00`);
  return Number.isNaN(t) ? null : t;
}

/**
 * Quando a mensagem foi gerada NO CHAT do Comprasnet (ms), ou null se não der para saber.
 * Mensagens lidas da tela (id "…:chat_…") trazem a hora no rodapé do cartão ("07/12/2026 17:43"),
 * que fica no fim do texto; a data_hora delas pode ser só a data. As demais usam a data_hora do portal.
 * Nunca usa a hora em que o sistema gravou a mensagem.
 */
export function horaDoChatMs(m: { id?: string; texto?: string | null; data_hora?: string | null }): number | null {
  const doRodape = () => {
    const todos = [...(m.texto ?? "").matchAll(/(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/g)];
    const u = todos[todos.length - 1];
    return u ? msDeDataBR(u[1], u[2], u[3], u[4], u[5]) : null;
  };
  const doPortal = () => {
    const dh = m.data_hora ?? null;
    if (!dh || !horaConfiavel(dh)) return null;
    const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(dh) ? dh : `${dh.replace(" ", "T")}-03:00`;
    const t = Date.parse(iso);
    return Number.isNaN(t) ? null : t;
  };
  return (m.id ?? "").includes(":chat_") ? (doRodape() ?? doPortal()) : (doPortal() ?? null);
}

/** Id da mensagem de um alerta (`alert:<compra>:<chave>[:<termo>]`); null se o alerta não vem de uma mensagem. */
export function idMensagemDoAlerta(alertId: string): string | null {
  if (!alertId.startsWith("alert:") || alertId.startsWith("alert:doc:") || alertId.startsWith("alert:suspensao:")) return null;
  const partes = alertId.slice(6).split(":");
  return /^\d{10,}$/.test(partes[0]) && partes[1] ? `${partes[0]}:${partes[1]}` : null;
}

/**
 * O horário da mensagem serve? A extração do DOM preenche "00:00:00" quando não encontra a hora
 * do card — nesse caso o horário é inventionado e não pode ser usado para medir a recência.
 */
export function horaConfiavel(dataHora: string | null): boolean {
  if (!dataHora) return false;
  const m = dataHora.match(/(\d{1,2}):(\d{2})/);
  if (!m) return false;
  return !(Number(m[1]) === 0 && Number(m[2]) === 0);
}

/**
 * A mensagem anuncia uma suspensão de verdade? (e não uma hipótese).
 * A suspensão NÃO remove a compra do monitoramento: é só um aviso.
 */
export function suspensaoConfirmada(texto: string): boolean {
  const t = (texto || "").toLowerCase();
  if (!/suspens/.test(t)) return false;
  // Frases condicionais não são suspensão ("caso a sessão fique suspensa…").
  if (/\b(caso|se|quando|eventualmente|poder[áa])\b[^.;]{0,120}suspens/.test(t)) return false;
  // "ficará suspensa" / "permanecerá suspensa" é hipótese do futuro, não o estado atual.
  if (/\b(ficar[áa]|permanecer[áa]|ser[áa])\s+suspens/.test(t)) return false;
  return true;
}

/** Decide quais mensagens novas viram pop-up/alarme, conforme a configuração da empresa. */
export function disparosPara(cfg: AlertasChat, msg: { texto: string; remetente: string; codigo_compra: string }, termo: string | null, evento: string | null): Disparo | null {
  const quer = new Set(cfg.eventos);
  const titulo = (o: string) => `${o} — compra ${msg.codigo_compra}`;
  if (termo && quer.has("Menção")) return { tipo: "Menção", titulo: titulo(`Menção a "${termo}"`), mensagem: msg.texto.slice(0, 200) };
  if (evento && quer.has(evento)) return { tipo: evento, titulo: titulo(evento), mensagem: msg.texto.slice(0, 200) };
  if (msg.remetente === "Pregoeiro" && quer.has("Mensagem do pregoeiro")) return { tipo: "Pregoeiro", titulo: titulo("Mensagem do pregoeiro"), mensagem: msg.texto.slice(0, 200) };
  return null;
}

export function classifyMessage(texto: string): { evento: string; prioridade: Alert["prioridade"] } | null {
  for (const e of EVENTS) if (e.re.test(texto)) return { evento: e.evento, prioridade: e.prioridade };
  return null;
}

function norm(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Termos vigiados: palavras-chave (incluindo CNPJs com/sem máscara) + CNPJ principal + razão social. */
export function watchTerms(empresa: { cnpj: string; razao_social: string; palavras_chave: string[] }) {
  const terms: string[] = [];
  for (const k of empresa.palavras_chave) {
    terms.push(k);
    const d = k.replace(/\D/g, "");
    if (d.length === 14) {
      terms.push(d, d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5"));
    }
  }
  const digits = empresa.cnpj.replace(/\D/g, "");
  if (digits.length === 14) {
    terms.push(digits, digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5"));
  }
  if (empresa.razao_social.trim().length >= 4) terms.push(empresa.razao_social.trim());
  return Array.from(new Set(terms.filter(Boolean)));
}

export function findMention(texto: string, terms: string[]): string | null {
  const t = norm(texto);
  for (const term of terms) {
    if (term && t.includes(norm(term))) {
      console.log(`[ingest-mention] match! termo="${term}" texto_norm="${t.slice(0, 120)}"`);
      return term;
    }
  }
  return null;
}

/** Texto sem acentos, espaços e pontuação: serve para saber se duas capturas são a mesma mensagem. */
export function textoComparavel(s: string): string {
  return norm(s || "").replace(/[^a-z0-9]+/g, "");
}

/** Mesma mensagem? Igual, ou uma é o começo da outra (texto cortado em "…"). */
export function mesmaMensagem(a: string, b: string): boolean {
  const x = textoComparavel(a), y = textoComparavel(b);
  if (x === y) return true;
  const [curto, longo] = x.length <= y.length ? [x, y] : [y, x];
  return curto.length >= 40 && longo.startsWith(curto);
}

/** Impressão curta do texto (para diferenciar mensagens que ganharam a mesma chave). */
export function hashTexto(s: string): string {
  let h = 5381;
  for (const c of textoComparavel(s)) h = ((h << 5) + h + c.charCodeAt(0)) >>> 0;
  return h.toString(36);
}

/**
 * Chaves iguais para mensagens diferentes: o cartão do chat não traz um identificador, então a
 * chave vem de "data + item + 15 primeiras letras" — e "Grupo 5 O item G5 teve a convocação…"
 * de duas empresas no mesmo dia dá a MESMA chave. Sem tratar isso, só uma das duas era salva.
 *
 * Para cada mensagem devolve o id final: o próprio id quando está livre ou já guarda esse mesmo
 * texto, senão `id~hash-do-texto`. `conhecida` = já estava salva; `repetida` = o mesmo texto
 * apareceu antes neste lote.
 */
export function resolverIds<T extends { id: string; texto: string }>(
  msgs: T[],
  conhecidas: Map<string, { texto: string }>,
): { m: T; id: string; conhecida: boolean; repetida: boolean }[] {
  const doLote = new Map<string, string>();
  return msgs.map((m) => {
    for (const id of [m.id, `${m.id}~${hashTexto(m.texto)}`]) {
      const salva = conhecidas.get(id);
      const naFila = doLote.get(id);
      const texto = salva?.texto ?? naFila;
      if (texto === undefined) { doLote.set(id, m.texto); return { m, id, conhecida: false, repetida: false }; }
      if (mesmaMensagem(texto, m.texto)) return { m, id, conhecida: !!salva, repetida: !salva };
    }
    // Colisão do próprio hash (praticamente impossível): trata como já vista, sem sobrescrever nada.
    return { m, id: m.id, conhecida: true, repetida: false };
  });
}

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);

/** Primeiro campo (sem diferenciar maiúsculas) com um dos nomes, olhando também 1 nível de objetos aninhados. */
function pickDeep(raw: Raw, keys: string[]): unknown {
  for (const k of Object.keys(raw)) if (keys.includes(k.toLowerCase()) && raw[k] != null && raw[k] !== "") return raw[k];
  for (const v of Object.values(raw)) {
    if (!isObj(v)) continue;
    for (const k of Object.keys(v)) if (keys.includes(k.toLowerCase()) && v[k] != null && v[k] !== "") return v[k];
  }
  return undefined;
}

/** Texto de um valor que pode vir como código, texto ou objeto ({ descricao, nome, tipo… }). */
function valorTexto(v: unknown): string {
  if (v == null) return "";
  if (isObj(v)) return valorTexto(v.descricao ?? v.nome ?? v.tipo ?? v.codigo ?? v.valor ?? "");
  return String(v).trim();
}

// Códigos de remetente do chat do Comprasnet (conferidos em mensagens reais capturadas):
// 0 = mensagens automáticas do sistema, 1 = fornecedor/participante, 3 = pregoeiro.
const CODIGOS_REMETENTE: Record<string, string> = { "0": "Sistema", "1": "Fornecedor", "3": "Pregoeiro" };

/** Normaliza quem enviou: Pregoeiro, Sistema, Fornecedor… */
export function rotuloRemetente(v: string): string {
  const t = v.trim();
  if (!t) return "Sistema";
  if (CODIGOS_REMETENTE[t]) return CODIGOS_REMETENTE[t];
  if (/^\d+$/.test(t)) return `Remetente ${t}`; // código ainda não identificado
  if (/pregoeir|agente\s+de\s+contrata|condutor|presidente|leiloeir/i.test(t) || /^p$/i.test(t)) return "Pregoeiro";
  if (/comiss/i.test(t)) return "Comissão";
  if (/fornecedor|licitante|participante/i.test(t) || /^f$/i.test(t)) return "Fornecedor";
  if (/sistema/i.test(t) || /^s$/i.test(t)) return "Sistema";
  if (/autoridade|homolog/i.test(t)) return "Autoridade competente";
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
}

/** Item citado no texto ("o item 3…", "item nº 2"); "Mensagem geral:" = sem item. */
export function itemDoTexto(texto: string): string | null {
  if (/^\s*mensagem geral\s*:/i.test(texto)) return null;
  const m = texto.match(/\bitem\s*(?:n[º°o.]*\s*)?(\d{1,4})\b/i);
  return m ? String(Number(m[1])) : null;
}

/** Número do item: campo estruturado da mensagem ou, na falta dele, citado no texto. */
function itemDaMensagem(raw: Raw, texto: string): string | null {
  let v = pickDeep(raw, ["numeroitem", "numerodoitem", "identificadoritem", "itemnumero", "numeroitemcompra", "item", "nritem"]);
  if (isObj(v)) v = v.numero ?? v.numeroItem ?? v.identificador ?? v.id;
  const d = v == null ? "" : String(v).replace(/\D/g, "");
  if (d && Number(d) > 0 && d.length <= 5) return String(Number(d));
  return itemDoTexto(texto);
}

/** Guarda só os campos simples da mensagem original (sem textos enormes), para reprocessamento. */
function reduzRaw(raw: Raw): Raw {
  const out: Raw = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v == null || typeof v === "number" || typeof v === "boolean") out[k] = v;
    else if (typeof v === "string") out[k] = v.length > 200 ? `${v.slice(0, 200)}…` : v;
    else if (isObj(v)) out[k] = reduzRaw(Object.fromEntries(Object.entries(v).filter(([, x]) => !isObj(x) && !Array.isArray(x))));
  }
  return out;
}

/** Converte uma mensagem crua do chat do Comprasnet (ou genérica) para o formato interno. */
export function normalizeRawMessage(codigo: string, raw: Raw): Omit<ChatMessage, "evento"> | null {
  const chaveKey = ["chavemensagemnaorigem", "idmensagem", "id", "codigo"]
    .map((n) => Object.keys(raw).find((k) => k.toLowerCase() === n && raw[k] != null))
    .find(Boolean);
  const chave = chaveKey ? raw[chaveKey] : undefined;
  const textoRaw = pickDeep(raw, ["mensagem", "texto", "conteudo", "textomensagem", "mensagemtexto", "recado", "corpo"]);
  if (chave == null || textoRaw == null || isObj(chave)) {
    console.log(`[ingest-normalize] REJECTED compra=${codigo} chave=${chave} texto=${textoRaw != null ? "ok" : "null"} keys=${Object.keys(raw).slice(0,5).join(",")}`);
    return null;
  }
  const texto = valorTexto(textoRaw).slice(0, 2000);
  const quem = valorTexto(pickDeep(raw, [
    "tiporemetente", "perfilremetente", "remetente", "tipousuario", "perfil", "origem", "tipoorigem",
    "autor", "enviadopor", "nomeremetente", "quem", "usuario", "nomeparticipante",
  ]));
  const data = pickDeep(raw, ["datahoraenvio", "datahoramensagem", "datahora", "dataenvio", "datahorainclusao", "data", "timestamp"]);
  return {
    id: `${codigo}:${String(chave)}`,
    codigo_compra: codigo,
    remetente: rotuloRemetente(quem),
    texto,
    data_hora: data != null ? String(data) : null,
    created_at: new Date().toISOString(),
    item: itemDaMensagem(raw, texto),
    raw: reduzRaw(raw),
  };
}

/** Mensagem já salva que agora veio com mais dados (remetente/item/campos originais). */
export function enriquecer(old: ChatMessage, novo: Omit<ChatMessage, "evento">): ChatMessage | null {
  const precisa = !old.raw || (old.item == null && novo.item != null) || (old.remetente !== novo.remetente && novo.remetente !== "Sistema");
  if (!precisa) return null;
  return { ...old, remetente: novo.remetente, item: novo.item ?? old.item ?? null, raw: novo.raw, data_hora: old.data_hora ?? novo.data_hora };
}
