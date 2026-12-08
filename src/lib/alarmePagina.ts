"use client";

/** Pop-up do navegador (Notification API) e arbitragem com a extensão: quem toca cada aviso, a página ou a extensão. */

export type StatusReivindicacao = "liberado" | "ja_tocou" | "nao_reivindicado" | "sem_extensao";

/** Pede permissão para pop-ups (só funciona dentro de um clique/tecla do usuário). */
export function pedirPermissaoPopup() {
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission();
  } catch { /* navegador sem suporte */ }
}

/** Mostra o pop-up do sistema (se o usuário permitiu). Clicar nele traz a página para a frente. */
export function notificarNavegador(titulo: string, mensagem: string, id: string, aoClicar?: () => void) {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const n = new Notification(titulo, { body: mensagem, tag: id, requireInteraction: true });
    n.onclick = () => { window.focus(); n.close(); aoClicar?.(); };
  } catch { /* sem pop-up */ }
}

/**
 * Pergunta à extensão se este aviso ainda não foi tocado. `claim`: a página vai tocar (a extensão fica quieta).
 * Sem resposta em 600 ms = sem extensão (ou extensão antiga): a página toca sozinha.
 */
export function consultarExtensao(id: string, claim: boolean): Promise<StatusReivindicacao> {
  return new Promise((resolve) => {
    const reqId = `c${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const fim = (s: StatusReivindicacao) => { clearTimeout(t); window.removeEventListener("message", on); resolve(s); };
    const t = setTimeout(() => fim("sem_extensao"), 600);
    function on(ev: MessageEvent) {
      if (ev.source !== window || ev.data?.type !== "PEPPA_PAGE_ALARM_CLAIM_RESULT" || ev.data.reqId !== reqId) return;
      const s = String(ev.data.status);
      fim(s === "ja_tocou" || s === "nao_reivindicado" ? s : "liberado");
    }
    window.addEventListener("message", on);
    window.postMessage({ type: "PEPPA_PAGE_ALARM_CLAIM", reqId, id, claim }, window.location.origin);
  });
}

/** Evento interno: o botão "Testar alarme" pede à página para tocar um aviso de teste. */
export const EVENTO_TESTE = "peppa-alarme-teste";
