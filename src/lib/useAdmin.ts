"use client";

import { useEffect, useState } from "react";
import { supabase } from "./supabase";

/**
 * O id do usuário logado (para a extensão saber de quem são os alarmes). null enquanto confere.
 */
export function useUserId(): string | null {
  const [uid, setUid] = useState<string | null>(null);
  useEffect(() => {
    if (!supabase) return;
    let vivo = true;
    (async () => {
      const { data } = await supabase.auth.getSession();
      if (vivo) setUid(data.session?.user.id ?? null);
    })();
    return () => { vivo = false; };
  }, []);
  return uid;
}

/**
 * O usuário logado é administrador (app_metadata.role = "admin")? null enquanto confere.
 * Sem Supabase (modo demonstração, só em desenvolvimento) não há login: tudo liberado.
 */
export function useAdmin(): boolean | null {
  const [admin, setAdmin] = useState<boolean | null>(supabase ? null : true);
  useEffect(() => {
    if (!supabase) return;
    (async () => {
      let { data } = await supabase.auth.getSession();
      if (data.session?.user.app_metadata?.role !== "admin") {
        const r = await supabase.auth.refreshSession();
        if (r.data.session) data = r.data;
      }
      setAdmin(data.session?.user.app_metadata?.role === "admin");
    })();
  }, []);
  return admin;
}

/** fetch com o token do usuário logado (as rotas conferem quem é; as /api/admin, se é administrador). */
export async function fetchComLogin(url: string, init: RequestInit = {}) {
  const tentar = async () => {
    const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${data.session?.access_token ?? ""}`);
    if (init.body) headers.set("Content-Type", "application/json");
    return fetch(url, { ...init, headers });
  };
  let r = await tentar();
  if (r.status === 403 && supabase) {
    await supabase.auth.refreshSession();
    r = await tentar();
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}

export const fetchAdmin = fetchComLogin;
