import { NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase";
import { ehAdmin } from "@/lib/adminServidor";
import { listarComprasAdmin } from "@/lib/comprasAdmin";

/**
 * GET /api/monitoramento/fila — a lista de compras que o coletor do PC (monitor-pc) deve capturar.
 * Auth: x-ingest-key de uma conta ADMINISTRADORA (a mesma chave da extensão), para o PC não
 * precisar guardar login e senha. Chave de usuário comum não enxerga as compras dos outros.
 * Resposta: { compras: CompraAdmin[] } — as nunca capturadas primeiro, depois as mais desatualizadas.
 */
export async function GET(req: Request) {
  const sb = serviceClient();
  if (!sb) return NextResponse.json({ error: "Supabase não configurado no servidor" }, { status: 503 });

  const key = (req.headers.get("x-ingest-key") || "").trim();
  if (key.length < 16) return NextResponse.json({ error: "chave inválida" }, { status: 401 });

  const { data: emps, error } = await sb.from("records").select("user_id").eq("collection", "empresa").eq("data->>ingest_key", key);
  if (error) return NextResponse.json({ error: "Supabase temporariamente inacessível" }, { status: 503 });
  if (!emps || !emps.length) return NextResponse.json({ error: "chave inválida" }, { status: 401 });

  let admin = false;
  for (const e of emps) {
    if (await ehAdmin(sb, e.user_id as string)) { admin = true; break; }
  }
  if (!admin) return NextResponse.json({ error: "a chave não é de um administrador" }, { status: 403 });

  const r = await listarComprasAdmin(sb);
  if ("erro" in r) return NextResponse.json({ error: r.erro }, { status: 500 });
  return NextResponse.json({ compras: r.compras });
}
