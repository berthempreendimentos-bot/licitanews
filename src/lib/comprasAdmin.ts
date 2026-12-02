import type { SupabaseClient } from "@supabase/supabase-js";
import type { Pregao } from "@/lib/types";

export type CompraAdmin = {
  codigo_compra: string;
  titulo: string;
  orgao?: string;
  municipio?: string;
  uf?: string;
  usuarios: number;
  ultima_captura: string | null;
  situacao_monitoramento?: string | null;
  favorita?: boolean;
};

/**
 * Todas as compras em monitoramento de todos os usuários, uma por código (as encerradas ficam de fora).
 * Ordem: as nunca capturadas primeiro; depois, as mais desatualizadas.
 */
export async function listarComprasAdmin(sb: SupabaseClient): Promise<{ compras: CompraAdmin[] } | { erro: string }> {
  const { data, error } = await sb.from("records").select("user_id, data").eq("collection", "pregoes").limit(10000);
  if (error) return { erro: error.message };

  const porCodigo = new Map<string, CompraAdmin & { donos: Set<string> }>();
  for (const r of data ?? []) {
    const p = r.data as Pregao;
    if (!p?.codigo_compra || p.status === "Encerrado") continue;
    const atual = porCodigo.get(p.codigo_compra);
    if (!atual) {
      porCodigo.set(p.codigo_compra, {
        codigo_compra: p.codigo_compra, titulo: p.titulo, orgao: p.orgao, municipio: p.municipio, uf: p.uf,
        usuarios: 0, ultima_captura: p.ultima_captura, situacao_monitoramento: p.situacao_monitoramento, favorita: !!p.favorita, donos: new Set(),
      });
    } else if (p.ultima_captura && (!atual.ultima_captura || p.ultima_captura > atual.ultima_captura)) {
      atual.ultima_captura = p.ultima_captura;
      if (p.situacao_monitoramento) atual.situacao_monitoramento = p.situacao_monitoramento;
      if (p.favorita) atual.favorita = true;
    }
    porCodigo.get(p.codigo_compra)!.donos.add(r.user_id as string);
  }

  const compras: CompraAdmin[] = [...porCodigo.values()]
    .map(({ donos, ...c }) => ({ ...c, usuarios: donos.size }))
    .sort((a, b) => {
      // 1. Novas (nunca capturadas) na frente
      if (!a.ultima_captura && b.ultima_captura) return -1;
      if (a.ultima_captura && !b.ultima_captura) return 1;
      // 2. Das já capturadas, as mais antigas primeiro (as recentemente atualizadas vão para o fim)
      return (a.ultima_captura ?? "").localeCompare(b.ultima_captura ?? "");
    });
  return { compras };
}
