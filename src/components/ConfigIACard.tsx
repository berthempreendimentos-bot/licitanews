"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, ClipboardPaste, Eye, EyeOff, ExternalLink, KeyRound, Loader2, Sparkles, Trash2 } from "lucide-react";
import { useEmpresa } from "@/lib/store";
import { DEEPSEEK_MODELO_PADRAO, GEMINI_MODELO_PADRAO, iaDaEmpresa, modeloAposentado } from "@/lib/ia";
import { isDemo } from "@/lib/supabase";
import type { ConfigIA, ProvedorIA } from "@/lib/types";

type Modelo = { id: string; nome: string };

/** Configurações → Inteligência artificial: Claude (chave do servidor), Google Gemini ou DeepSeek (chave da empresa). */
export function ConfigIACard() {
  const { empresa, save } = useEmpresa();
  const salvo = iaDaEmpresa(empresa);
  const [form, setForm] = useState<ConfigIA>(salvo);
  const [verChave, setVerChave] = useState(false);
  const [claudeNoServidor, setClaudeNoServidor] = useState<boolean | null>(null);
  const [modelos, setModelos] = useState<Modelo[]>([]);
  const [testando, setTestando] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);

  // Atualiza o formulário quando os dados da empresa terminam de carregar.
  const salvoJson = JSON.stringify(salvo);
  useEffect(() => setForm(JSON.parse(salvoJson) as ConfigIA), [salvoJson]);
  useEffect(() => {
    fetch("/api/ia").then((r) => r.json()).then((d) => setClaudeNoServidor(!!d.claude)).catch(() => setClaudeNoServidor(false));
  }, []);

  const alterado = JSON.stringify(form) !== salvoJson;

  const ehGemini = form.provedor === "gemini";
  const chave = ehGemini ? form.gemini_key : form.deepseek_key;
  const setChave = (v: string) => setForm((f) => (ehGemini ? { ...f, gemini_key: v } : { ...f, deepseek_key: v }));

  async function testar() {
    setMsg(null);
    setTestando(true);
    try {
      const r = await fetch("/api/ia", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ehGemini ? { provedor: "gemini", gemini_key: form.gemini_key } : { provedor: "deepseek", deepseek_key: form.deepseek_key }),
      });
      const d = await r.json();
      if (!d.ok) return setMsg({ ok: false, texto: d.error || "A chave não funcionou." });
      const lista = d.modelos as Modelo[];
      setModelos(lista);
      if (ehGemini) {
        // Mantém o modelo escolhido se ele existir na conta; senão sugere o "gemini-flash-latest" (o Google mantém
        // sempre atual). Os 2.0/2.5 ainda aparecem na lista, mas foram aposentados para contas novas.
        if (!lista.some((m) => m.id === form.gemini_modelo) || modeloAposentado(form.gemini_modelo)) {
          const sugestao = lista.find((m) => m.id === GEMINI_MODELO_PADRAO)
            ?? lista.find((m) => /flash/.test(m.id) && !/lite|preview|exp/.test(m.id)) ?? lista[0];
          setForm((f) => ({ ...f, gemini_modelo: sugestao.id }));
        }
      } else {
        // DeepSeek: mantém o modelo escolhido se ele existir na conta.
        if (!lista.some((m) => m.id === form.deepseek_modelo)) {
          const sugestao = lista.find((m) => m.id === DEEPSEEK_MODELO_PADRAO) ?? lista[0];
          setForm((f) => ({ ...f, deepseek_modelo: sugestao.id }));
        }
      }
      const saldo = d.saldo ? ` Saldo da conta: ${d.saldo}.` : "";
      const aviso = d.semSaldo ? " Atenção: a conta está sem saldo — recarregue para a IA funcionar." : "";
      setMsg({ ok: true, texto: `Chave válida. ${lista.length} modelos disponíveis na sua conta.${saldo}${aviso}` });
    } catch {
      setMsg({ ok: false, texto: "Falha de conexão ao testar a chave." });
    } finally {
      setTestando(false);
    }
  }

  /** Cola a chave da área de transferência no campo (substitui a atual; ainda precisa salvar). */
  async function colar() {
    setMsg(null);
    try {
      const texto = (await navigator.clipboard.readText()).trim();
      if (!texto) return setMsg({ ok: false, texto: "A área de transferência está vazia. Copie a chave e tente de novo." });
      setChave(texto);
      setModelos([]);
      const pareceChave = ehGemini ? /^AIza/.test(texto) : /^sk-/.test(texto);
      setMsg({ ok: true, texto: pareceChave ? "Chave colada. Clique em Testar chave e depois em Salvar." : "Texto colado, mas não parece uma chave deste provedor. Confira." });
    } catch {
      setMsg({ ok: false, texto: "O navegador não deixou ler a área de transferência. Clique no campo e use Ctrl+V." });
    }
  }

  /** Apaga a chave do provedor da conta (na hora, sem precisar salvar). */
  function excluirChave() {
    const nome = ehGemini ? "Gemini" : "DeepSeek";
    if (!confirm(`Apagar a chave do ${nome} salva nesta conta? A análise de edital com o ${nome} para de funcionar até você colar uma nova.`)) return;
    const ia = ehGemini ? { ...form, gemini_key: "" } : { ...form, deepseek_key: "" };
    setForm(ia);
    setModelos([]);
    save({ ia });
    setMsg({ ok: true, texto: `Chave do ${nome} apagada.` });
  }

  function salvar() {
    if (form.provedor === "claude") {
      // Sem chave: o Claude usa a do servidor (ANTHROPIC_API_KEY).
      save({ ia: form });
    } else if (ehGemini) {
      if (!form.gemini_key.trim()) return setMsg({ ok: false, texto: "Cole a chave da API do Gemini antes de salvar." });
      save({ ia: { ...form, gemini_key: form.gemini_key.trim(), gemini_modelo: form.gemini_modelo.trim() } });
    } else {
      if (!form.deepseek_key.trim()) return setMsg({ ok: false, texto: "Cole a chave da API do DeepSeek antes de salvar." });
      save({ ia: { ...form, deepseek_key: form.deepseek_key.trim(), deepseek_modelo: form.deepseek_modelo.trim() } });
    }
    setMsg({ ok: true, texto: "Configuração de IA salva." });
  }

  const opcao = (id: ProvedorIA, titulo: string, detalhe: React.ReactNode) => (
    <button type="button" aria-pressed={form.provedor === id}
      onClick={() => {
        setForm({
          ...form,
          provedor: id,
          // Gemini: já vem com o modelo recomendado (o Google mantém o "-latest" sempre atual).
          ...(id === "gemini" && (!form.gemini_modelo.trim() || modeloAposentado(form.gemini_modelo)) ? { gemini_modelo: GEMINI_MODELO_PADRAO } : {}),
          // DeepSeek: modelo mais rápido e barato (o padrão da casa).
          ...(id === "deepseek" && !form.deepseek_modelo.trim() ? { deepseek_modelo: DEEPSEEK_MODELO_PADRAO } : {}),
        });
        setModelos([]);
        setMsg(null);
      }}
      className={`rounded-lg border p-3 text-left transition ${form.provedor === id ? "border-brand ring-2 ring-brand/15" : "border-border hover:border-brand/40"}`}>
      <div className="text-sm font-semibold">{titulo}</div>
      <div className="mt-0.5 text-[11px] text-muted">{detalhe}</div>
    </button>
  );

  return (
    <div id="ia" className="card p-5 scroll-mt-20">
      <h2 className="font-bold text-brand flex items-center gap-2"><Sparkles size={16} /> Inteligência artificial</h2>
      <p className="text-xs text-muted mt-1">Provedor usado nos recursos de IA, como a análise de edital em Documentos.</p>

      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        {opcao("claude", "Claude (Anthropic)",
          claudeNoServidor === null ? "Verificando…" : claudeNoServidor ? "Chave configurada no servidor" : "Sem chave no servidor (ANTHROPIC_API_KEY)")}
        {opcao("gemini", "Google Gemini", "Usa a sua chave do Google AI Studio")}
        {opcao("deepseek", "DeepSeek", "Usa a sua chave do platform.deepseek.com")}
      </div>

      {form.provedor !== "claude" && (
        <div className="mt-4 space-y-3">
          <label className="block text-xs font-semibold text-muted">Chave da API do {ehGemini ? "Gemini" : "DeepSeek"}
            <div className="mt-1 flex flex-wrap gap-2">
              <div className="relative min-w-[200px] flex-1">
                <KeyRound size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <input className="input !pl-8 !pr-9 font-mono text-xs" type={verChave ? "text" : "password"} autoComplete="off" spellCheck={false}
                  placeholder={ehGemini ? "AIza…" : "sk-…"} value={chave} onChange={(e) => { setChave(e.target.value); setModelos([]); }} />
                <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-brand" aria-label={verChave ? "Ocultar chave" : "Mostrar chave"}
                  onClick={() => setVerChave(!verChave)}>{verChave ? <EyeOff size={14} /> : <Eye size={14} />}</button>
              </div>
              <button type="button" className="btn btn-ghost shrink-0" title="Colar a chave copiada" onClick={() => void colar()}>
                <ClipboardPaste size={14} /> Colar
              </button>
              <button type="button" className="btn btn-ghost shrink-0 text-red-600 hover:border-red-300" title="Apagar a chave salva"
                disabled={!chave.trim() && !(ehGemini ? salvo.gemini_key : salvo.deepseek_key)} onClick={excluirChave}>
                <Trash2 size={14} /> Excluir
              </button>
              <button type="button" className="btn btn-ghost shrink-0" disabled={!chave.trim() || testando} onClick={() => void testar()}>
                {testando ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Testar chave
              </button>
            </div>
          </label>
          <a className="inline-flex items-center gap-1 text-xs font-semibold text-accent"
            href={ehGemini ? "https://aistudio.google.com/apikey" : "https://platform.deepseek.com/api_keys"}
            target="_blank" rel="noopener noreferrer">
            {ehGemini ? "Gerar uma chave no Google AI Studio" : "Gerar uma chave no DeepSeek"} <ExternalLink size={11} />
          </a>

          <label className="block text-xs font-semibold text-muted">Modelo
            {modelos.length ? (
              <select className="input mt-1" value={ehGemini ? form.gemini_modelo : form.deepseek_modelo}
                onChange={(e) => setForm(ehGemini ? { ...form, gemini_modelo: e.target.value } : { ...form, deepseek_modelo: e.target.value })}>
                {/* O recomendado primeiro; os aposentados pelo Google ficam fora da lista. */}
                {[...modelos].filter((m) => !ehGemini || !modeloAposentado(m.id))
                  .sort((a, b) => Number(b.id === (ehGemini ? GEMINI_MODELO_PADRAO : DEEPSEEK_MODELO_PADRAO)) - Number(a.id === (ehGemini ? GEMINI_MODELO_PADRAO : DEEPSEEK_MODELO_PADRAO)))
                  .map((m) => <option key={m.id} value={m.id}>{m.id === (ehGemini ? GEMINI_MODELO_PADRAO : DEEPSEEK_MODELO_PADRAO) ? "★ Recomendado · " : ""}{m.nome} ({m.id})</option>)}
              </select>
            ) : (
              <input className="input mt-1 font-mono text-xs" value={ehGemini ? form.gemini_modelo : form.deepseek_modelo}
                onChange={(e) => setForm(ehGemini ? { ...form, gemini_modelo: e.target.value } : { ...form, deepseek_modelo: e.target.value })} />
            )}
            <span className="mt-1 block font-normal">
              {ehGemini ? (
                <>
                  Recomendado: <b className="font-mono">{GEMINI_MODELO_PADRAO}</b> (o mais rápido, estável e gratuito).
                  Modelos “Flash” funcionam com cota diária gratuita do Google; modelos “Pro” exigem conta paga com faturamento ativado no AI Studio.
                </>
              ) : (
                <>
                  Recomendado: <b className="font-mono">{DEEPSEEK_MODELO_PADRAO}</b> (o mais rápido e barato, e o modelo que a DeepSeek documenta como aceitando imagem).
                  O <b className="font-mono">deepseek-v4-pro</b> é o mais forte, mas custa bem mais. O DeepSeek é cobrado por token e usa saldo
                  pré-pago na conta — sem saldo, a IA não responde.
                </>
              )}
            </span>
          </label>

          <p className="rounded-lg bg-bg p-3 text-[11px] text-muted">
            A chave fica salva nos dados da empresa {isDemo ? "(neste navegador, no modo demonstração)" : "(na sua conta)"} e só vai ao servidor do PEPPACORP
            na hora de usar a IA. {ehGemini ? "Com o Gemini, os PDFs do edital podem ter até 14 MB no total." : "Com o DeepSeek, os PDFs do edital vão para a sua conta na DeepSeek e são apagados logo depois da análise."}
          </p>
        </div>
      )}

      <div className="mt-4 flex items-center gap-3">
        <button type="button" className="btn btn-primary" disabled={!alterado} onClick={salvar}>Salvar</button>
        {msg && <span className={`text-xs ${msg.ok ? "text-ok" : "text-danger"}`}>{msg.texto}</span>}
      </div>
    </div>
  );
}
