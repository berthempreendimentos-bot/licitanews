"use client";

import { useEffect, useRef, useState } from "react";
import { db } from "./store";
import { supabase } from "./supabase";
import { horaDoChatMs, idMensagemDoAlerta } from "./monitor";
import type { Alert, ChatMessage } from "./types";

/**
 * Hora em que cada mensagem de alerta foi gerada no chat (ms), buscando só as mensagens dos alertas
 * que estão na tela (o banco tem dezenas de milhares). `undefined` = ainda buscando; `null` = não dá para saber.
 */
export function useHoraDasMensagens(alertas: Alert[]): Record<string, number | null | undefined> {
  const [horas, setHoras] = useState<Record<string, number | null>>({});
  const buscados = useRef(new Set<string>());
  const chave = alertas.map((a) => a.id).join("\n");

  useEffect(() => {
    const pendentes = alertas.filter((a) => !buscados.current.has(a.id) && idMensagemDoAlerta(a.id));
    if (!pendentes.length) return;
    pendentes.forEach((a) => buscados.current.add(a.id));
    (async () => {
      const porMsg = new Map<string, ChatMessage | null>();
      const ids = [...new Set(pendentes.map((a) => idMensagemDoAlerta(a.id)!))];
      if (!supabase) {
        const locais = new Map(db.get("chat_messages").map((m) => [m.id, m]));
        ids.forEach((id) => porMsg.set(id, locais.get(id) ?? null));
      } else {
        for (let i = 0; i < ids.length; i += 50) {
          const { data } = await supabase.from("records").select("id, data").eq("collection", "chat_messages").in("id", ids.slice(i, i + 50));
          (data ?? []).forEach((r) => porMsg.set(r.id as string, r.data as ChatMessage));
        }
      }
      const novas: Record<string, number | null> = {};
      for (const a of pendentes) {
        const m = porMsg.get(idMensagemDoAlerta(a.id)!);
        novas[a.id] = m ? horaDoChatMs(m) : null;
      }
      setHoras((h) => ({ ...h, ...novas }));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);

  return horas;
}
