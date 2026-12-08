import { NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase";
import { alertasDaEmpresa } from "@/lib/monitor";
import type { Empresa } from "@/lib/types";

/**
 * GET /api/monitoramento/avisos?desde=<created_at>&id=<id> — alarmes do usuário dono do token
 * (header x-ingest-key). Quem captura é a extensão do administrador; os avisos dos demais usuários
 * ficam guardados (coleção "disparos") e a extensão de cada um busca aqui para tocar o alarme.
 *
 * Resposta: { desde, id, disparos: [{ tipo, titulo, mensagem, codigo_compra, alertas? }], alertas }
 * - `desde`/`id`: o cursor devolvido é o `created_at` EXATO devolvido pelo banco (com microssegundos)
 *   e o id da última linha. São os dois o cursor: o `created_at` sozinho perde as linhas irmãs
 *   que nasceram no mesmo instante.
 * - `alertas`: a configuração de alarme do dono do token. Com `x-user-id`, cada disparo traz
 *   também a configuração do SEU dono (`alertas`), para a extensão tocar o som certo.
 *
 * A chave de ingestão pode ser compartilhada por várias contas (mesma empresa). A extensão
 * manda `x-user-id` quando consegue (a página "Conectar Monitor" passa o id do usuário logado);
 * sem ele, a rota devolve a união dos avisos de todas as contas da chave, cada um com a
 * configuração do seu dono.
 */
export async function GET(req: Request) {
  const sb = serviceClient();
  if (!sb) return NextResponse.json({ error: "Supabase não configurado no servidor" }, { status: 503 });

  const key = req.headers.get("x-ingest-key") || "";
  if (key.length < 16) return NextResponse.json({ error: "chave inválida" }, { status: 401 });
  const { data: emps, error: empErr } = await sb
    .from("records")
    .select("user_id, data")
    .eq("collection", "empresa")
    .eq("data->>ingest_key", key);
  if (empErr || !emps || emps.length === 0) return NextResponse.json({ error: "chave inválida" }, { status: 401 });

  const contas = emps.map((e) => ({ user_id: e.user_id as string, empresa: e.data as Empresa }));
  const porUser = new Map(contas.map((c) => [c.user_id, c.empresa]));
  const configs = new Map(contas.map((c) => [c.user_id, alertasDaEmpresa(c.empresa)]));

  // Quem está perguntando. Se o id não pertence à chave, ignora (a chave já limita o acesso).
  const pedido = req.headers.get("x-user-id") || "";
  const userId = porUser.has(pedido) ? pedido : null;

  const params = new URL(req.url).searchParams;
  const desde = params.get("desde");
  const idCursor = params.get("id") || "";

  if (!desde || isNaN(Date.parse(desde))) {
    // Primeira consulta: começa a partir de agora (folga para a diferença de relógio com o banco).
    return NextResponse.json({
      desde: new Date(Date.now() - 5000).toISOString(),
      id: "",
      disparos: [],
      alertas: (userId ? configs.get(userId) : configs.get(contas[0].user_id)) ?? alertasDaEmpresa({}),
    });
  }

  // O cursor é composto: (created_at, id). O `desde` tem de ser o `created_at` cru do banco
  // (microssegundos e +00:00) — o formato ISO com milissegundos faz a última linha voltar
  // em toda consulta, e só o `created_at` perde as linhas irmãs do mesmo instante.
  const filtro = idCursor
    ? `or(created_at.gt.${desde},and(created_at.eq.${desde},id.gt.${idCursor}))`
    : `created_at.gt.${desde}`;

  let q = sb
    .from("records")
    .select("id, user_id, data, created_at")
    .eq("collection", "disparos")
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(100);
  if (userId) q = q.eq("user_id", userId);
  else q = q.in("user_id", contas.map((c) => c.user_id));
  const { data, error } = await q.or(filtro);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const linhas = data ?? [];

  // Avisos com mais de 2 dias não servem mais para alarme.
  const velho = new Date(Date.now() - 2 * 86400000).toISOString();
  for (const uid of userId ? [userId] : contas.map((c) => c.user_id)) {
    void sb.from("records").delete().eq("user_id", uid).eq("collection", "disparos").lt("created_at", velho).then(() => {});
  }

  const ultima = linhas.length ? linhas[linhas.length - 1] : null;
  return NextResponse.json({
    desde: ultima ? ultima.created_at : desde,
    id: ultima ? (ultima.id as string) : idCursor,
    disparos: linhas.map((r) => ({
      ...(r.data as Record<string, unknown>),
      id: r.id as string, // a página e a extensão usam o id para não tocar o mesmo aviso duas vezes
      // A configuração de quem recebeu o aviso (só na união: cada conta tem a sua).
      ...(userId ? {} : { alertas: configs.get(r.user_id as string) }),
    })),
    alertas: (userId ? configs.get(userId) : configs.get(contas[0].user_id)) ?? alertasDaEmpresa({}),
  });
}
