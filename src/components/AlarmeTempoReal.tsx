"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BellRing, VolumeX, X } from "lucide-react";
import { aoNovoDisparo, db, useEmpresa, type DisparoRecebido } from "@/lib/store";
import { alertasDaEmpresa } from "@/lib/monitor";
import { audioPronto, pararAlarme, prepararAudio, tocarAlarme } from "@/lib/alarmeSom";
import { consultarExtensao, EVENTO_TESTE, notificarNavegador, pedirPermissaoPopup } from "@/lib/alarmePagina";

type Aviso = { id: string; titulo: string; mensagem: string };

/**
 * Alarme da página. Todo aviso (mensagem do pregoeiro, menção, convocação…) é gravado no banco assim que a
 * captura entra; esta página o recebe NA HORA pelo Supabase Realtime e toca o alarme (som + pop-up + faixa
 * vermelha), com a configuração de Monitoramento > Alarme. Com a extensão instalada, quem toca primeiro
 * "reivindica" o aviso e o outro não repete (a extensão só toca se a página estiver fechada ou sem som liberado).
 */
export function AlarmeTempoReal() {
  const { empresa } = useEmpresa();
  const empresaRef = useRef(empresa);
  const router = useRouter();
  const routerRef = useRef(router);
  empresaRef.current = empresa;
  routerRef.current = router;
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [tocando, setTocando] = useState(false); // som tocando na página
  const [tocandoExt, setTocandoExt] = useState(false); // alarme tocando na extensão

  // O navegador só libera áudio e pop-ups depois de um gesto do usuário nesta página.
  useEffect(() => {
    const parar = prepararAudio();
    const pedir = () => { if (alertasDaEmpresa(db.get("empresa")[0] ?? empresaRef.current).popup) pedirPermissaoPopup(); };
    window.addEventListener("pointerdown", pedir, { once: true });
    return () => { parar(); window.removeEventListener("pointerdown", pedir); };
  }, []);

  // Alarme tocando na extensão (ela avisa as abas do PEPPACORP).
  useEffect(() => {
    function onMessage(ev: MessageEvent) {
      if (ev.source === window && ev.data?.type === "PEPPA_EXT_ALARM") setTocandoExt(!!ev.data.on);
    }
    window.addEventListener("message", onMessage);
    window.postMessage({ type: "PEPPA_EXT_ALARM_STATUS" }, window.location.origin);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    async function tratar(d: DisparoRecebido, teste = false) {
      const cfg = alertasDaEmpresa(db.get("empresa")[0] ?? empresaRef.current);
      if (!cfg.popup && !cfg.som) return;
      const podeSom = !cfg.som || audioPronto();
      // Teste não disputa com a extensão; aviso de verdade sim.
      const status = teste ? "liberado" : await consultarExtensao(d.id, podeSom);
      if (status === "ja_tocou") return; // a extensão já tocou este aviso
      setAviso({ id: d.id, titulo: d.titulo, mensagem: d.mensagem });
      // Som ainda travado pelo navegador: a extensão (se houver) toca; a página só mostra a faixa.
      if (status === "nao_reivindicado") return;
      if (cfg.popup) notificarNavegador(d.titulo, d.mensagem, d.id, () => { pararAlarme(); if (!teste) routerRef.current.push("/alertas"); });
      if (cfg.som) setTocando(tocarAlarme({ tipo: cfg.tipo_som, volume: cfg.volume, repetir: cfg.repetir }, () => setTocando(false)));
    }
    const sair = aoNovoDisparo((d) => { void tratar(d); });
    const teste = () => {
      void tratar({ id: `teste-${Date.now()}`, tipo: "Teste", titulo: "Teste de alarme — PEPPACORP", mensagem: "É assim que você será avisado quando chegar uma mensagem importante no chat." }, true);
    };
    window.addEventListener(EVENTO_TESTE, teste);
    return () => { sair(); window.removeEventListener(EVENTO_TESTE, teste); };
  }, []);

  function silenciar() {
    pararAlarme();
    setTocando(false);
    setTocandoExt(false);
    window.postMessage({ type: "PEPPA_EXT_SILENCE" }, window.location.origin);
  }
  function fechar() { silenciar(); setAviso(null); }

  const soando = tocando || tocandoExt;
  if (!aviso && !soando) return null;
  return (
    <div role="alert" className={`fixed inset-x-0 top-0 z-[60] flex flex-wrap items-center justify-center gap-3 px-4 py-2.5 text-sm font-semibold text-white shadow-lg ${soando ? "bg-red-600" : "bg-slate-800"}`}>
      <BellRing size={18} className={soando ? "animate-bounce" : ""} />
      <span className="min-w-0 max-w-full truncate">
        {aviso ? `${aviso.titulo}${aviso.mensagem ? ` — ${aviso.mensagem}` : ""}` : "Alarme tocando: chegou mensagem importante no chat do pregão."}
      </span>
      <Link href="/monitoramento" className="underline underline-offset-2">Ver mensagens</Link>
      {soando && (
        <button className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-red-700" onClick={silenciar}>
          <VolumeX size={14} /> Silenciar
        </button>
      )}
      <button aria-label="Fechar aviso" className="rounded-full p-1 hover:bg-white/20" onClick={fechar}><X size={16} /></button>
    </div>
  );
}
