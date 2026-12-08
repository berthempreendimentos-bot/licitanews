"use client";

import { useEffect } from "react";
import { db, useCollection, useEmpresa } from "@/lib/store";
import { favoritarMencionadas, incluirAnteriores } from "@/lib/ingestLocal";
import { alertasDaEmpresa, eventoNoPeriodo } from "@/lib/monitor";

/**
 * Uma vez por conta, com tudo o que o banco já tem:
 *  1. cria o alerta de "Menção" das mensagens que citam alguma palavra-chave (ou o nome da empresa)
 *     e ainda não têm alerta — por exemplo, mensagens guardadas antes da palavra ser cadastrada;
 *  2. deixa como favoritas as compras que já tiveram menção.
 * Daí em diante a ingestão faz as duas coisas sozinha quando chega uma mensagem nova.
 */
export function FavoritasPorMencao() {
  const { empresa, ready } = useEmpresa();
  // Só monta o trabalho (que lê todas as mensagens) enquanto ele ainda não foi feito.
  if (!ready || empresa.favoritas_mencao_aplicado) return null;
  return <Aplicar />;
}

function Aplicar() {
  const { empresa, save } = useEmpresa();
  const alertas = useCollection("alerts");
  const pregoes = useCollection("pregoes");
  const mensagens = useCollection("chat_messages");
  // Só depois de ler TODAS as páginas (um dado lido pela metade deixaria compras e mensagens de fora).
  const pronto = alertas.complete && pregoes.complete && mensagens.complete;

  useEffect(() => {
    if (!pronto || empresa.favoritas_mencao_aplicado) return;
    const cfg = alertasDaEmpresa(empresa);
    // Respeita o que a empresa escolheu: Menção desligada ou só "do dia atual em diante".
    if (cfg.eventos.includes("Menção")) {
      incluirAnteriores("Menção", empresa, (m) => eventoNoPeriodo("Menção", cfg, m));
    }
    // Lê do banco local (e não da tela): já inclui os alertas criados acima.
    favoritarMencionadas(db.get("alerts").filter((a) => a.tipo === "Menção" && a.ref).map((a) => a.ref as string));
    save({ favoritas_mencao_aplicado: true });
  }, [pronto, empresa, save]);

  return null;
}
