import { NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase";
import { horaDaMensagemMs, intervaloVerificacaoMs } from "@/lib/monitor";

/**
 * GET /api/monitoramento/check?codigo_compra=XXXXX&since=<última captura, ISO>
 *
 * Verificação leve antes de abrir a página da compra no Comprasnet: responde se vale a pena abri-la
 * agora (`has_new`). Sem conteúdo do chat.
 *
 * O portal é a única fonte de mensagens novas, então o banco não sabe se "há novidade". O que ele sabe
 * é há quanto tempo a compra está quieta, e com isso a rota decide de quanto em quanto tempo ela precisa
 * ser reaberta (ver `intervaloVerificacaoMs`): sessão com mensagem nas últimas 3 h abre sempre; a que
 * falou hoje, a cada 10 min; a parada há mais de um dia, a cada 30 min. Compra nunca capturada abre sempre.
 *
 * Antes, a rota comparava a data da última mensagem com a da última captura. As duas nascem no mesmo
 * instante (a gravação), então dava "sem novidades" para sempre e o ciclo nunca relia uma compra capturada.
 *
 * Auth: x-ingest-key (chave da empresa).
 */
export async function GET(req: Request) {
  const sb = serviceClient();
  if (!sb) return NextResponse.json({ error: "Supabase não configurado no servidor" }, { status: 503 });

  const key = req.headers.get("x-ingest-key") || "";
  if (key.length < 16) return NextResponse.json({ error: "chave inválida" }, { status: 401 });

  const url = new URL(req.url);
  const codigo = String(url.searchParams.get("codigo_compra") || "");
  if (!/^\d{10,}$/.test(codigo)) return NextResponse.json({ error: "codigo_compra inválido" }, { status: 400 });
  const since = url.searchParams.get("since") || null;

  // Verifica que a chave pertence a pelo menos um usuário que monitora esta compra
  const { data: emps, error: empErr } = await sb
    .from("records")
    .select("user_id")
    .eq("collection", "empresa")
    .eq("data->>ingest_key", key.trim());
  if (empErr || !emps || !emps.length) return NextResponse.json({ error: "chave inválida" }, { status: 401 });

  const userIds = emps.map((e) => e.user_id as string);
  const { data: pregRows } = await sb
    .from("records")
    .select("user_id")
    .eq("collection", "pregoes")
    .eq("data->>codigo_compra", codigo)
    .in("user_id", userIds)
    .limit(1);

  if (!pregRows || !pregRows.length) {
    return NextResponse.json({ monitored: false, has_new: false, last_message_id: null, last_message_time: null });
  }

  // Mensagem mais recente da compra (de qualquer usuário que a monitora), pela hora do PORTAL.
  const { data: msgRows } = await sb
    .from("records")
    .select("data")
    .eq("collection", "chat_messages")
    .eq("data->>codigo_compra", codigo)
    .order("data->>data_hora", { ascending: false })
    .limit(1);

  const lastMsg = msgRows?.[0]?.data as { id?: string; data_hora?: string | null; created_at?: string } | undefined;
  const tMsg = lastMsg ? horaDaMensagemMs(lastMsg) : null;
  const agora = Date.now();
  const tSince = since ? Date.parse(since) : NaN;

  // Nunca capturada (ou o "since" não é um horário): abre.
  if (Number.isNaN(tSince)) {
    return NextResponse.json({
      monitored: true,
      has_new: true,
      motivo: "sem captura anterior",
      last_message_id: lastMsg?.id ?? null,
      last_message_time: lastMsg?.created_at ?? null,
    });
  }

  const intervalo = intervaloVerificacaoMs(tMsg === null ? null : agora - tMsg);
  const passou = agora - tSince;
  const hasNew = passou >= intervalo;

  console.log(`[ingest-check] compra=${codigo} since=${since} passou=${Math.round(passou / 1000)}s intervalo=${Math.round(intervalo / 1000)}s has_new=${hasNew}`);

  return NextResponse.json({
    monitored: true,
    has_new: hasNew,
    motivo: hasNew ? "intervalo de verificação vencido" : "compra quieta: dentro do intervalo de verificação",
    intervalo_s: Math.round(intervalo / 1000),
    last_message_id: lastMsg?.id ?? null,
    last_message_time: lastMsg?.created_at ?? null,
  });
}
