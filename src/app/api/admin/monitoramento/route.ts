import { NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase";
import { adminDaRequisicao } from "@/lib/adminServidor";
import { listarComprasAdmin } from "@/lib/comprasAdmin";

export type { CompraAdmin } from "@/lib/comprasAdmin";

/**
 * GET /api/admin/monitoramento — só administradores (Authorization: Bearer <token do Supabase>).
 * Todas as compras em monitoramento de todos os usuários, uma por código, as mais desatualizadas primeiro.
 */
export async function GET(req: Request) {
  const sb = serviceClient();
  if (!sb) return NextResponse.json({ error: "Supabase não configurado no servidor" }, { status: 503 });
  if (!(await adminDaRequisicao(sb, req))) return NextResponse.json({ error: "acesso só para administradores" }, { status: 403 });

  const r = await listarComprasAdmin(sb);
  if ("erro" in r) return NextResponse.json({ error: r.erro }, { status: 500 });
  return NextResponse.json({ compras: r.compras });
}
