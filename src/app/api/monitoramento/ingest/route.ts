import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "@/lib/supabase";
import { ehAdmin } from "@/lib/adminServidor";
import { alertaCorrespondeConfig, alertasDaEmpresa, classifyMessage, disparosPara, enriquecer, eventoNoPeriodo, findMention, hashTexto, mensagemAntigaDemais, mensagemRecente, mesmaMensagem, normalizeRawMessage, resolverIds, suspensaoConfirmada, watchTerms } from "@/lib/monitor";
import type { Alert, AlertasChat, ChatMessage, Disparo, Empresa, Pregao } from "@/lib/types";

type Linha = { user_id: string; collection: string; id: string; data: unknown };
type Mencao = { termo_encontrado: string; texto: string };

/** Usuário sem dados da empresa: só os eventos do chat geram alerta (sem termos vigiados). */
const EMPRESA_VAZIA = { cnpj: "", razao_social: "", palavras_chave: [] as string[] };

/**
 * Recebe mensagens do chat capturadas pela extensão (etapa 2).
 * Header: x-ingest-key (chave da empresa, em Configurações) — NÃO é o login do usuário.
 * Body: { codigo_compra: string, messages: object[] }  (até 50 por chamada)
 * Resposta: { synced, mentions, mensagens, not_monitored?, encerrado? }
 * mensagens: quantas o PEPPACORP já tem da compra (a extensão decide se faz a verificação rápida).
 * Só a chave de um administrador captura, e a captura vale para todos os usuários que monitoram a compra.
 * Chave de outro usuário: { somente_admin: true } (a extensão dele não grava nada).
 */
export async function POST(req: Request) {
  const sb = serviceClient();
  if (!sb) return NextResponse.json({ error: "Supabase não configurado no servidor" }, { status: 503 });

  const key = req.headers.get("x-ingest-key") || "";
  if (key.length < 16) return NextResponse.json({ error: "chave inválida" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { codigo_compra?: string; messages?: Record<string, unknown>[]; since?: string } | null;
  const codigo = String(body?.codigo_compra || "");
  if (!/^\d{10,}$/.test(codigo)) return NextResponse.json({ error: "codigo_compra inválido" }, { status: 400 });
  const raw = Array.isArray(body?.messages) ? body!.messages.slice(0, 50) : [];
  const since = body?.since || null; // ID da última mensagem capturada — para sync incremental

  const { data: emps, error: empErr } = await sb
    .from("records")
    .select("user_id, data")
    .eq("collection", "empresa")
    .eq("data->>ingest_key", key.trim());
  if (empErr) {
    console.error("[ingest] Supabase query failed:", empErr);
    return NextResponse.json({ error: "Supabase temporariamente inacessível" }, { status: 503 });
  }
  if (!emps || emps.length === 0) {
    return NextResponse.json({ error: "chave inválida" }, { status: 401 });
  }

  // Se houver mais de uma conta com a mesma chave (ex.: mesma empresa), prioriza quem é admin
  let emp = emps[0];
  let ehUmAdmin = false;
  for (const item of emps) {
    if (await ehAdmin(sb, item.user_id as string)) {
      emp = item;
      ehUmAdmin = true;
      break;
    }
  }

  // Se nenhum for admin, verifica se algum dos usuários vinculados à chave monitora esta compra
  if (!ehUmAdmin && codigo !== "0000000000") {
    const userIds = emps.map((e) => e.user_id as string);
    const { data: pregUser } = await sb
      .from("records")
      .select("user_id")
      .eq("collection", "pregoes")
      .eq("data->>codigo_compra", codigo)
      .in("user_id", userIds)
      .maybeSingle();

    if (!pregUser) return NextResponse.json({ ok: true, somente_admin: true, synced: 0 });
    const dono = emps.find((e) => e.user_id === pregUser.user_id);
    if (dono) emp = dono;
  }
  const userId = emp.user_id as string;
  const empresa = emp.data as Empresa;
  const { data: pregRows } = await sb.from("records").select("user_id, data").eq("collection", "pregoes").eq("data->>codigo_compra", codigo);
  // Um pregão por usuário (o primeiro, como antes).
  const porUsuario = new Map<string, Pregao>();
  for (const r of pregRows ?? []) if (!porUsuario.has(r.user_id as string)) porUsuario.set(r.user_id as string, r.data as Pregao);
  if (!porUsuario.size) return NextResponse.json({ ok: true, not_monitored: true, synced: 0 });
  const ativos = [...porUsuario].filter(([, p]) => p.status !== "Encerrado");
  if (!ativos.length) return NextResponse.json({ ok: true, encerrado: true, synced: 0 });

  // Suspensão: é só um evento/aviso. A compra CONTINUA no monitoramento — nunca é removida.
  // (Remover a compra e abortar a ingestão aqui descartava as mensagens, os alertas e o
  //  "favorita" do lote inteiro, porque /suspens/i casava também "ficará suspensa".)

  // Empresa de cada usuário (termos vigiados e configuração dos alertas).
  const empresas = new Map<string, Empresa>([[userId, empresa]]);
  const outros = ativos.map(([u]) => u).filter((u) => u !== userId);
  if (outros.length) {
    const { data } = await sb.from("records").select("user_id, data").eq("collection", "empresa").in("user_id", outros);
    for (const r of data ?? []) empresas.set(r.user_id as string, r.data as Empresa);
  }

  const msgs = raw.map((r) => normalizeRawMessage(codigo, r)).filter((m): m is Omit<ChatMessage, "evento"> => !!m);
  // Duas mensagens do mesmo lote podem normalizar para o mesmo id (o portal repete a chave).
  // O Postgres não aceita duas linhas com a mesma chave primária no mesmo upsert e rejeita
  // o lote INTEIRO — por isso as mensagens são deduplicadas aqui.
  const msgsUnicas = dedupeMensagens(msgs);
  console.log(`[ingest] compra=${codigo} raw=${raw.length} validas=${msgs.length} unicas=${msgsUnicas.length} ativos=${ativos.length} ativos_user=${[...ativos.keys()].join(",")}`);
  const now = new Date().toISOString();
  const rows: Linha[] = [];
  let resposta: { synced: number; mentions: Mencao[]; disparos: Disparo[]; alertas: AlertasChat } = {
    synced: 0, mentions: [], disparos: [], alertas: alertasDaEmpresa(empresa),
  };
  let maiorSynced = 0;
  for (const [uid, pregao] of ativos) {
    const { rows: linhas, ...r } = await processar(sb, uid, empresas.get(uid) ?? EMPRESA_VAZIA, pregao, codigo, msgsUnicas, now);
    rows.push(...linhas);
    maiorSynced = Math.max(maiorSynced, r.synced);
    // Todo aviso é gravado no banco assim que nasce (inclusive o de quem enviou): a página de cada usuário
    // o recebe em tempo real (Supabase Realtime) e toca o alarme na hora; a extensão busca em
    // /api/monitoramento/avisos como reserva. O mesmo id vai na resposta: quem tocar primeiro "reivindica"
    // o aviso e o outro não toca de novo.
    const comId = r.disparos.map((d, i) => ({ ...d, id: `disparo:${uid}:${codigo}:${now}:${i}`, codigo_compra: codigo }));
    comId.forEach((d) => rows.push({ user_id: uid, collection: "disparos", id: d.id, data: d }));
    if (uid === userId) resposta = { ...r, disparos: comId };
  }
  if (!porUsuario.has(userId) || porUsuario.get(userId)!.status === "Encerrado") resposta.synced = maiorSynced;
  // O menor entre os usuários: quem acabou de cadastrar a compra ainda precisa do histórico inteiro.
  const mensagens = Math.min(...ativos.map(([, p]) => p.mensagens || 0));

  if (rows.length) {
    // Rede de segurança: nunca enviar duas linhas com a mesma chave primária no mesmo upsert.
    const { error } = await sb.from("records").upsert(dedupeLinhas(rows));
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, ...resposta, mensagens });
}

/**
 * Mantém uma só versão de cada mensagem (a mais completa) quando o lote repete a mesma chave E o mesmo texto.
 * Mensagens diferentes que ganharam a mesma chave (cartões do chat sem identificador) continuam as duas:
 * quem separa os ids é `resolverIds`.
 */
function dedupeMensagens(msgs: Omit<ChatMessage, "evento">[]): Omit<ChatMessage, "evento">[] {
  const porId = new Map<string, Omit<ChatMessage, "evento">[]>();
  for (const m of msgs) {
    const grupo = porId.get(m.id) ?? [];
    porId.set(m.id, grupo);
    const i = grupo.findIndex((a) => mesmaMensagem(a.texto, m.texto));
    if (i < 0) { grupo.push(m); continue; }
    const ant = grupo[i];
    // Vence a que tem mais texto e mais dados de origem.
    const melhor =
      (m.texto?.length ?? 0) > (ant.texto?.length ?? 0) ||
      (!!m.raw && !ant.raw) ||
      (m.item != null && ant.item == null);
    if (melhor) grupo[i] = m;
  }
  return [...porId.values()].flat();
}

/**
 * Rede de segurança do upsert: uma linha por chave primária (user_id, collection, id).
 * Sem isto, duas linhas com a mesma chave fazem o Postgres recusar o lote inteiro
 * ("ON CONFLICT DO UPDATE command cannot affect row a second time") e nada é gravado.
 */
function dedupeLinhas(rows: Linha[]): Linha[] {
  const porChave = new Map<string, Linha>();
  for (const r of rows) {
    const chave = `${r.user_id}|${r.collection}|${r.id}`;
    const ant = porChave.get(chave);
    if (!ant) { porChave.set(chave, r); continue; }
    // Mescla os campos: o valor mais recente (o último) ganha, mas nenhum campo se perde.
    const dados = (ant.data && typeof ant.data === "object" && !Array.isArray(ant.data))
      ? { ...(ant.data as Record<string, unknown>), ...(r.data as Record<string, unknown>) }
      : r.data;
    porChave.set(chave, { ...r, data: dados });
  }
  return [...porChave.values()];
}

/** Mensagens novas, alertas e situação do pregão de um usuário. */
async function processar(
  sb: SupabaseClient,
  userId: string,
  empresa: { cnpj: string; razao_social: string; palavras_chave: string[]; alertas_chat?: AlertasChat },
  pregao: Pregao,
  codigo: string,
  allMsgs: Omit<ChatMessage, "evento">[],
  now: string,
) {
  // Cada mensagem pode estar salva com o id da captura ou com `id~hash` (quando a chave colidiu).
  const ids = [...new Set(allMsgs.flatMap((m) => [m.id, `${m.id}~${hashTexto(m.texto)}`]))];
  const { data: existing } = ids.length
    ? await sb.from("records").select("id, data").eq("user_id", userId).eq("collection", "chat_messages").in("id", ids)
    : { data: [] as { id: string; data: unknown }[] };
  const known = new Map((existing ?? []).map((r) => [r.id as string, r.data as ChatMessage]));
  const resolvidas = resolverIds(allMsgs, known);
  const msgs = resolvidas.map((r) => (r.id === r.m.id ? r.m : { ...r.m, id: r.id }));
  const fresh = resolvidas.filter((r) => !r.conhecida && !r.repetida).map((r) => (r.id === r.m.id ? r.m : { ...r.m, id: r.id }));

  const terms = watchTerms(empresa);
  const mentions: Mencao[] = [];
  const rows: Linha[] = [];

  // --- LOG: termos vigiados para esta empresa ---
  console.log(`[ingest-fav] compra=${codigo} user=${userId} cnpj=${empresa.cnpj} terms=${JSON.stringify(terms)} msgs_validadas=${msgs.length}`);

  // Mensagens já salvas que voltaram com remetente/item: completa sem gerar alerta de novo.
  for (const m of msgs) {
    const old = known.get(m.id);
    const upd = old ? enriquecer(old, m) : null;
    if (upd) rows.push({ user_id: userId, collection: "chat_messages", id: upd.id, data: upd });
  }

  const cfg = alertasDaEmpresa(empresa);
  const disparos: Disparo[] = [];
  let temMencaoNova = false;
  for (const m of fresh) {
    const ev = classifyMessage(m.texto);
    const full: ChatMessage = { ...m, evento: ev?.evento ?? null };
    rows.push({ user_id: userId, collection: "chat_messages", id: full.id, data: full });
    const termo = findMention(m.texto, terms);
    if (termo) {
      mentions.push({ termo_encontrado: termo, texto: m.texto.slice(0, 160) });
      temMencaoNova = true;
      console.log(`[ingest-fav] MENTION! compra=${codigo} user=${userId} termo="${termo}" texto="${m.texto.slice(0, 100)}"`);
    }
    // A hora do card pode não ter vindo do portal: a hora da INGESTÃO serve de referência.
    const disparo = mensagemRecente(m, Date.now(), 2 * 60 * 60 * 1000, now) ? disparosPara(cfg, m, termo, ev?.evento ?? null) : null;
    if (disparo) disparos.push(disparo);
    if (termo || ev) {
      const tipoAlerta = termo ? "Menção" : ev!.evento;
      if (alertaCorrespondeConfig(tipoAlerta, cfg.eventos) && eventoNoPeriodo(tipoAlerta, cfg, full) && !mensagemAntigaDemais(m)) {
        const alert: Alert = {
          id: `alert:${full.id}`,
          tipo: tipoAlerta,
          titulo: termo ? `Menção a "${termo}" no pregão ${codigo}` : `${ev!.evento} — pregão ${codigo}`,
          mensagem: m.texto.slice(0, 300),
          prioridade: termo ? "Alta" : ev!.prioridade,
          lido: false,
          ref: codigo,
          created_at: now,
        };
        rows.push({ user_id: userId, collection: "alerts", id: alert.id, data: alert });
      }
    }
  }

  console.log(`[ingest-fav] compra=${codigo} user=${userId} fresh=${fresh.length} mentions=${mentions.length} temMencaoNova=${temMencaoNova} pregao.favorita=${pregao.favorita}`);

  // Situação da compra: suspensa é só um aviso — a compra continua sendo monitorada.
  const suspensao = fresh.find((m) => suspensaoConfirmada(m.texto));
  // O aviso de suspensão só vira alerta se o usuário marcou "Suspensão" na configuração do alarme
  // (a situação da compra acima é atualizada de qualquer jeito). Se a mesma mensagem já gerou o alerta
  // de evento "SUSPENSÃO", não cria um segundo.
  if (
    suspensao &&
    alertaCorrespondeConfig("SUSPENSÃO", cfg.eventos) &&
    eventoNoPeriodo("SUSPENSÃO", cfg, { ...suspensao, created_at: now }) &&
    !mensagemAntigaDemais(suspensao) &&
    classifyMessage(suspensao.texto)?.evento !== "SUSPENSÃO"
  ) {
    const alert: Alert = {
      id: `alert:suspensao:${codigo}:${userId}`,
      tipo: "SUSPENSÃO",
      titulo: `Suspensão — pregão ${codigo}`,
      mensagem: suspensao.texto.slice(0, 300),
      prioridade: "Média",
      lido: false,
      ref: codigo,
      created_at: now,
    };
    rows.push({ user_id: userId, collection: "alerts", id: alert.id, data: alert });
  }

  // UMA única linha de "pregoes" por usuário neste lote: o auto-favorita e a atualização de
  // status são gravados juntos. Antes eram duas linhas com o mesmo id e o Postgres recusava
  // o lote inteiro, descartando mensagens, alertas e o próprio "favorita".
  const favorita = temMencaoNova ? true : !!pregao.favorita;
  if (msgs.length || pregao.status !== "Capturando" || temMencaoNova || pregao.favorita !== favorita) {
    const updatedPregao: Pregao = {
      ...pregao,
      favorita,
      favorita_auto: temMencaoNova && !pregao.favorita ? true : pregao.favorita_auto,
      status: "Capturando",
      mensagens: (pregao.mensagens || 0) + fresh.length,
      ultima_captura: msgs.length ? now : pregao.ultima_captura,
      situacao_monitoramento: msgs.length
        ? (suspensao ? "Sessão suspensa — o monitoramento continua ativo" : null)
        : "Ainda está em fase de início",
    };
    rows.push({ user_id: userId, collection: "pregoes", id: pregao.id, data: updatedPregao });
  }
  return { rows, synced: fresh.length, mentions, disparos, alertas: cfg };
}
