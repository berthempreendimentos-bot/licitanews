"use client";

import { db } from "./store";
import { alertaCorrespondeConfig, alertasDaEmpresa, classifyMessage, disparosPara, enriquecer, eventoNoPeriodo, findMention, horaDaMensagemMs, mensagemAntigaDemais, mensagemRecente, resolverIds, watchTerms } from "./monitor";
import { nowIso } from "./format";
import type { Alert, ChatMessage, Disparo, Empresa, Pregao } from "./types";

/**
 * Processa mensagens no próprio navegador com as mesmas regras da rota
 * /api/monitoramento/ingest (classificação de evento + menção a termos vigiados).
 * Usado pela ponte da extensão (modo demonstração) e na busca retroativa de palavras-chave.
 * Mensagens já salvas que voltam com mais dados (remetente/item) são completadas, sem novo alerta.
 */
export function ingestLocal(pregao: Pregao, mensagens: Omit<ChatMessage, "evento">[], empresa: Empresa) {
  const known = new Map(db.get("chat_messages").map((m) => [m.id, m]));
  // Mensagens diferentes com a mesma chave (cartões do chat sem identificador) ganham ids próprios.
  const resolvidas = resolverIds(mensagens, known);
  const msgs = resolvidas.map((r) => (r.id === r.m.id ? r.m : { ...r.m, id: r.id }));
  const fresh = resolvidas.filter((r) => !r.conhecida && !r.repetida).map((r) => (r.id === r.m.id ? r.m : { ...r.m, id: r.id }));
  const completadas = msgs
    .map((m) => (known.has(m.id) ? enriquecer(known.get(m.id)!, m) : null))
    .filter((m): m is ChatMessage => !!m);
  if (completadas.length) db.upsertMany("chat_messages", completadas);
  const terms = watchTerms(empresa);
  const chats: ChatMessage[] = [];
  const alerts: Alert[] = [];
  const found: { termo_encontrado: string; texto: string }[] = [];
  const cfg = alertasDaEmpresa(empresa);
  const disparos: Disparo[] = [];
  for (const m of fresh) {
    const ev = classifyMessage(m.texto);
    chats.push({ ...m, evento: ev?.evento ?? null });
    const termo = findMention(m.texto, terms);
    if (termo) found.push({ termo_encontrado: termo, texto: m.texto.slice(0, 160) });
    // A hora do card pode não ter vindo do portal: a hora da INGESTÃO serve de referência.
    const d = mensagemRecente(m, Date.now(), 2 * 60 * 60 * 1000, nowIso()) ? disparosPara(cfg, m, termo, ev?.evento ?? null) : null;
    if (d) disparos.push(d);
    if (termo || ev) {
      const tipoAlerta = termo ? "Menção" : ev!.evento;
      if (alertaCorrespondeConfig(tipoAlerta, cfg.eventos) && eventoNoPeriodo(tipoAlerta, cfg, { ...m, created_at: nowIso() }) && !mensagemAntigaDemais(m)) {
        alerts.push({
          id: `alert:${m.id}`,
          tipo: tipoAlerta,
          titulo: termo ? `🚨 Menção a "${termo}" no pregão ${pregao.codigo_compra}` : `${ev!.evento} — pregão ${pregao.codigo_compra}`,
          mensagem: m.texto.slice(0, 300),
          prioridade: termo ? "Alta" : ev!.prioridade,
          lido: false,
          ref: pregao.codigo_compra,
          created_at: nowIso(),
        });
      }
    }
  }
  db.upsertMany("chat_messages", chats);
  db.upsertMany("alerts", alerts);
  if (found.length) favoritarMencionadas([pregao.codigo_compra]);
  const latest = db.get("pregoes").find((p) => p.id === pregao.id) ?? pregao;
  // Sinal de vida da extensão sem mensagens novas: só marca como "Capturando".
  if (fresh.length || latest.status !== "Capturando") {
    db.update("pregoes", pregao.id, {
      status: "Capturando",
      mensagens: (latest.mensagens || 0) + fresh.length,
      ...(fresh.length ? { ultima_captura: nowIso() } : {}),
    });
  }
  return { synced: fresh.length, mentions: found.length, found, disparos, alertas: cfg };
}

/**
 * Marca como favoritas (automaticamente) as compras citadas. Quem já é favorita não muda.
 * Devolve quantas compras passaram a ser favoritas.
 */
export function favoritarMencionadas(codigos: Iterable<string>): number {
  const alvo = new Set(codigos);
  const novas = db.get("pregoes")
    .filter((p) => alvo.has(p.codigo_compra) && !p.favorita)
    .map((p) => ({ ...p, favorita: true, favorita_auto: true }));
  db.upsertMany("pregoes", novas);
  return novas.length;
}

/**
 * Inclui as mensagens anteriores: cria na lista os alertas do evento escolhido a partir das mensagens que o banco já tem.
 * Não mexe nos alertas que já existem (nem no "lido"). Devolve quantos alertas novos foram criados.
 * `aceita` (opcional) limita quais mensagens entram (ex.: só as do período escolhido para o evento).
 */
export function incluirAnteriores(evento: string, empresa: Empresa, aceita?: (m: ChatMessage) => boolean): number {
  const termos = watchTerms(empresa);
  const jaTem = new Set(db.get("alerts").map((a) => a.id));
  const novos: Alert[] = [];
  for (const m of db.get("chat_messages")) {
    const id = `alert:${m.id}`;
    // A busca retroativa de palavra-chave grava `alert:<mensagem>:<termo>`: também conta como já avisada.
    if (jaTem.has(id) || termos.some((t) => jaTem.has(`${id}:${t.toLowerCase()}`))) continue;
    const termo = findMention(m.texto, termos);
    const ev = classifyMessage(m.texto);
    const tipo = termo ? "Menção" : ev?.evento;
    if (!tipo || tipo !== evento) continue;
    if (aceita && !aceita(m)) continue;
    if (mensagemAntigaDemais(m)) continue;
    novos.push({
      id,
      tipo,
      titulo: termo ? `Menção a "${termo}" no pregão ${m.codigo_compra}` : `${tipo} — pregão ${m.codigo_compra}`,
      mensagem: m.texto.slice(0, 300),
      prioridade: termo ? "Alta" : ev!.prioridade,
      lido: false,
      ref: m.codigo_compra,
      created_at: new Date(horaDaMensagemMs(m) ?? Date.now()).toISOString(),
    });
  }
  db.upsertMany("alerts", novos);
  return novos.length;
}

/** Busca retroativa: aplica um termo novo às mensagens já capturadas. */
export function retroSearch(term: string) {
  const alerts: Alert[] = [];
  const digits = term.replace(/\D/g, "");
  const searchTerms = digits.length === 14
    ? [term, digits, digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")]
    : [term];

  for (const m of db.get("chat_messages")) {
    if (!findMention(m.texto, searchTerms)) continue;
    if (mensagemAntigaDemais(m)) continue;
    alerts.push({
      id: `alert:${m.id}:${term.toLowerCase()}`,
      tipo: "Menção",
      titulo: `🚨 Menção a "${term}" no pregão ${m.codigo_compra} (busca retroativa)`,
      mensagem: m.texto.slice(0, 300),
      prioridade: "Alta",
      lido: false,
      ref: m.codigo_compra,
      created_at: nowIso(),
    });
  }
  db.upsertMany("alerts", alerts);
  favoritarMencionadas(alerts.map((a) => a.ref ?? ""));
  return alerts.length;
}
