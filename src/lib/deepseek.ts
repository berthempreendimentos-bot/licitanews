/**
 * Cliente da API do DeepSeek (REST, sem SDK). Só no servidor.
 * Documentação: https://api-docs.deepseek.com
 * - Chat (formato compatível com OpenAI): POST /chat/completions
 * - Arquivos (PDF): POST /files com purpose=rich_layout_recognition, depois referenciado por file_id
 * - Modelos: GET /models · Saldo: GET /user/balance
 */

/** A URL base fica fixa; o override existe para testes locais contra um servidor falso. */
const BASE = process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com";

export class DeepSeekError extends Error {
  constructor(message: string, public status?: number) { super(message); }
}

export type ModeloDeepSeek = { id: string; nome: string };

/** Modelo padrão: o mais barato e rápido, aceita imagem e serve para as ferramentas de busca. */
export const DEEPSEEK_MODELO_PADRAO = "deepseek-flash";

/** Esforço de raciocínio do pedido → o "reasoning_effort" do DeepSeek (low/high/max). */
export type EsforcoDeepSeek = "low" | "medium" | "high";
const ESFORCO: Record<EsforcoDeepSeek, "low" | "high" | "max"> = { low: "low", medium: "high", high: "max" };

function erroDaApi(status: number, corpo: string): DeepSeekError {
  let msg = "";
  try { msg = JSON.parse(corpo)?.error?.message ?? ""; } catch { /* corpo não-JSON */ }
  if (status === 401 || status === 403) return new DeepSeekError("Chave da API do DeepSeek inválida. Confira em Configurações.", status);
  if (status === 402) return new DeepSeekError("A conta do DeepSeek está sem saldo. Recarregue em platform.deepseek.com para usar a IA.", status);
  if (status === 404) return new DeepSeekError("Modelo do DeepSeek não encontrado. Escolha outro em Configurações.", status);
  if (status === 413) return new DeepSeekError("Arquivo grande demais para o DeepSeek. Envie só o edital, sem anexos.", status);
  if (status === 429) return new DeepSeekError("Limite de uso do DeepSeek atingido (muitas requisições ou cota esgotada). Aguarde um minuto e tente de novo.", status);
  if (status === 500 || status === 503) return new DeepSeekError("O DeepSeek está sobrecarregado no momento. Tente de novo em alguns instantes.", status);
  if (status === 504) return new DeepSeekError("O DeepSeek demorou demais para responder. Tente de novo ou use um modelo mais rápido.", status);
  if (status === 400 || status === 422) return new DeepSeekError(`A API do DeepSeek recusou o pedido${msg ? `: ${msg.slice(0, 200)}` : ""}.`, status);
  return new DeepSeekError(`Erro da API do DeepSeek (${status})${msg ? `: ${msg.slice(0, 200)}` : ""}.`, status);
}

/** Lista os modelos disponíveis na conta (também serve para validar a chave). */
export async function listarModelos(key: string): Promise<ModeloDeepSeek[]> {
  const r = await fetch(`${BASE}/models`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) });
  const t = await r.text();
  if (!r.ok) throw erroDaApi(r.status, t);
  const dados = (JSON.parse(t).data ?? []) as { id: string; name?: string }[];
  return dados
    .filter((m) => /^deepseek-/i.test(m.id))
    .map((m) => ({ id: m.id, nome: m.name || m.id }))
    .sort((a, b) => {
      if (a.id === DEEPSEEK_MODELO_PADRAO) return -1;
      if (b.id === DEEPSEEK_MODELO_PADRAO) return 1;
      return b.id.localeCompare(a.id);
    });
}

/** Confere se a chave funciona e se a conta tem saldo para chamar a IA. */
export async function validarChave(key: string): Promise<{ saldo: string | null; disponivel: boolean }> {
  const r = await fetch(`${BASE}/user/balance`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) });
  const t = await r.text();
  if (!r.ok) throw erroDaApi(r.status, t);
  const d = JSON.parse(t) as { is_available?: boolean; balance_infos?: { currency?: string; total_balance?: string }[] };
  const info = d.balance_infos?.find((b) => b.currency === "USD") ?? d.balance_infos?.[0];
  const saldo = info?.total_balance ? `${info.total_balance} ${info.currency ?? ""}`.trim() : null;
  return { saldo, disponivel: d.is_available !== false };
}

/** Envia um PDF para o DeepSeek (que faz o parsing) e devolve o file_id para usar no chat. */
export async function enviarArquivo(key: string, nome: string, base64: string): Promise<string> {
  const fd = new FormData();
  // A ordem importa: o campo "purpose" precisa vir antes do arquivo.
  fd.append("purpose", "rich_layout_recognition");
  fd.append("file", new Blob([Buffer.from(base64, "base64")], { type: "application/pdf" }), nome || "edital.pdf");
  const r = await fetch(`${BASE}/files`, { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: fd, signal: AbortSignal.timeout(180000) });
  const t = await r.text();
  if (!r.ok) throw erroDaApi(r.status, t);
  const id = JSON.parse(t)?.id as string | undefined;
  if (!id) throw new DeepSeekError("O DeepSeek não aceitou o arquivo do edital.");
  return id;
}

/** Apaga o arquivo enviado (para não ficar guardado na conta do cliente). */
export async function apagarArquivo(key: string, id: string): Promise<void> {
  try {
    await fetch(`${BASE}/files/${encodeURIComponent(id)}`, { method: "DELETE", headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) });
  } catch { /* melhor esforço: a limpeza não vale falhar a análise */ }
}

/** Exemplo de JSON a partir do schema: o modo JSON do DeepSeek pede um exemplo no prompt. */
function exemploDoSchema(schema: unknown, profundidade = 0): unknown {
  if (!schema || typeof schema !== "object" || profundidade > 6) return null;
  const s = schema as Record<string, unknown>;
  if (Array.isArray(s.enum) && s.enum.length) return s.enum[0];
  switch (s.type) {
    case "object": {
      const props = (s.properties ?? {}) as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(props)) out[k] = exemploDoSchema(v, profundidade + 1);
      return out;
    }
    case "array": return [exemploDoSchema(s.items, profundidade + 1)];
    case "string": return "texto";
    case "number": case "integer": return 0;
    case "boolean": return true;
    default: return null;
  }
}

/** Monta o pedido de chat a partir do schema, no formato JSON do DeepSeek. */
function corpoJson(opts: { modelo: string; sistema: string; texto: string; schema: Record<string, unknown>; esforco: EsforcoDeepSeek; pensar: boolean; arquivos?: { id: string; nome: string }[] }) {
  const exemplo = JSON.stringify(exemploDoSchema(opts.schema), null, 2);
  const schema = JSON.stringify(opts.schema, null, 2);
  // O modo JSON do DeepSeek exige a palavra "json" no prompt e um exemplo do formato desejado.
  const instrucao = "Responda SOMENTE com um json válido, sem texto antes ou depois e sem comentários.";
  // Os PDFs vão como blocos de arquivo (file_id), que o DeepSeek já leu no upload.
  const conteudo: Record<string, unknown>[] = [];
  for (const a of opts.arquivos ?? []) {
    conteudo.push({ type: "text", text: `DOCUMENTO: ${a.nome}` });
    conteudo.push({ type: "file", file_id: a.id });
  }
  conteudo.push({
    type: "text",
    text: `${opts.texto}\n\nResponda com um json válido que siga exatamente este schema:\n${schema}\n\nExemplo de resposta (use os mesmos campos):\n${exemplo}`,
  });
  return {
    model: opts.modelo,
    messages: [
      { role: "system", content: `${opts.sistema}\n\n${instrucao}` },
      { role: "user", content: conteudo },
    ],
    response_format: { type: "json_object" },
    ...(opts.pensar ? { thinking: { type: "enabled" }, reasoning_effort: ESFORCO[opts.esforco] } : { thinking: { type: "disabled" } }),
    // O limite de saída dos modelos é 384K tokens; os tokens de raciocínio contam para essa conta.
    max_tokens: 128000,
    stream: true,
  };
}

/** Lê a resposta em streaming (SSE) e junta o texto. */
async function lerStreaming(r: Response): Promise<{ texto: string; finish: string | null }> {
  const reader = r.body?.getReader();
  if (!reader) return { texto: "", finish: null };
  const dec = new TextDecoder();
  let buffer = "";
  let texto = "";
  let finish: string | null = null;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += dec.decode(value, { stream: true });
    const linhas = buffer.split("\n");
    buffer = linhas.pop() ?? "";
    for (const linha of linhas) {
      const l = linha.trim();
      if (!l.startsWith("data:")) continue;
      const dados = l.slice(5).trim();
      if (!dados || dados === "[DONE]") continue;
      let j: { error?: { message?: string }; choices?: { delta?: { content?: string }; finish_reason?: string | null }[] };
      try { j = JSON.parse(dados); } catch { continue; }
      if (j.error) throw new DeepSeekError(j.error.message || "Erro do DeepSeek ao gerar a resposta.");
      const ch = j.choices?.[0];
      const delta = ch?.delta?.content;
      if (typeof delta === "string") texto += delta;
      if (ch?.finish_reason) finish = ch.finish_reason;
    }
  }
  return { texto, finish };
}

/**
 * Gera uma resposta JSON seguindo o schema (modo JSON do DeepSeek).
 * Lança DeepSeekError com mensagem em português.
 */
export async function gerarJson<T>(opts: {
  key: string; modelo: string; sistema: string; texto: string;
  schema: Record<string, unknown>; esforco?: EsforcoDeepSeek; prazoMs?: number;
  /** PDFs já enviados: entram no chat como blocos de arquivo. */
  arquivos?: { id: string; nome: string }[];
}): Promise<T> {
  const prazo = opts.prazoMs ?? 260000;
  const fim = Date.now() + prazo;
  let ultimo: unknown;

  // A documentação da DeepSeek só garante o "deepseek-flash" para referenciar arquivos (file_id).
  // Se o modelo escolhido recusar o pedido, repete com o flash antes de desistir.
  const modelos = opts.arquivos?.length && opts.modelo !== DEEPSEEK_MODELO_PADRAO
    ? [opts.modelo, DEEPSEEK_MODELO_PADRAO]
    : [opts.modelo];
  // Cada tentativa: o modelo com raciocínio e, se a API recusar, o mesmo modelo sem raciocínio.
  const tentativas = modelos.flatMap((modelo) => [true, false].map((pensar) => ({ modelo, pensar })));

  for (const { modelo, pensar } of tentativas) {
    if (Date.now() >= fim) break;
    try {
      const r = await fetch(`${BASE}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${opts.key}` },
        body: JSON.stringify(corpoJson({ modelo, sistema: opts.sistema, texto: opts.texto, schema: opts.schema, esforco: opts.esforco ?? "high", pensar, arquivos: opts.arquivos })),
        signal: AbortSignal.timeout(Math.max(15000, fim - Date.now())),
      });
      // Só lê o corpo como texto no erro: no caminho certo o corpo é o stream.
      if (!r.ok) {
        const erro = erroDaApi(r.status, await r.text());
        ultimo = erro;
        throw erro;
      }
      const { texto, finish } = await lerStreaming(r);
      if (finish === "length") throw new DeepSeekError("A resposta do DeepSeek foi cortada por ser longa demais. Tente com menos arquivos.");
      if (!texto.trim()) {
        // Modo JSON do DeepSeek: conteúdo inválido vira espaço em branco. Tenta de novo.
        ultimo = new DeepSeekError("O DeepSeek devolveu uma resposta fora do formato. Tente de novo.");
        continue;
      }
      try {
        return JSON.parse(texto) as T;
      } catch {
        ultimo = new DeepSeekError("O DeepSeek devolveu uma resposta fora do formato. Tente de novo.");
      }
    } catch (e) {
      if (e instanceof DeepSeekError) {
        ultimo = e;
        // 400/422: a API recusou este modelo (ou o raciocínio): tenta a próxima tentativa.
        if (e.status === 400 || e.status === 422) continue;
        throw e;
      }
      if (e instanceof Error && e.name === "TimeoutError") throw new DeepSeekError("O DeepSeek demorou demais para responder. Tente de novo.");
      throw e;
    }
  }
  throw ultimo instanceof Error ? ultimo : new DeepSeekError("O DeepSeek não devolveu resultado.");
}

/** Extrai as páginas consultadas da busca web (campo de extensão server_tool_calls). */
function extrairFontes(chamadas: unknown): { url: string; titulo: string }[] {
  const mapa = new Map<string, string>();
  const passos = Array.isArray(chamadas) ? (chamadas as { calls?: { sources?: { url?: string; title?: string }[] }[] }[]) : [];
  for (const passo of passos) {
    for (const c of passo.calls ?? []) {
      for (const s of c.sources ?? []) if (s.url) mapa.set(s.url, s.title || s.url);
    }
  }
  return [...mapa].map(([url, titulo]) => ({ url, titulo }));
}

/** Extrai as citações anexadas à mensagem (annotations url_citation). */
function extrairAnotacoes(anotacoes: unknown): { url: string; titulo: string }[] {
  const mapa = new Map<string, string>();
  const lista = Array.isArray(anotacoes) ? (anotacoes as { type?: string; url_citation?: { url?: string; title?: string } }[]) : [];
  for (const a of lista) {
    if (a.type !== "url_citation") continue;
    const c = a.url_citation;
    if (c?.url) mapa.set(c.url, c.title || c.url);
  }
  return [...mapa].map(([url, titulo]) => ({ url, titulo }));
}

/**
 * Pesquisa na internet com as ferramentas do DeepSeek (deepseek_web_search / deepseek_read_url).
 * Devolve o texto e as fontes consultadas.
 */
export async function pesquisarComDeepSeek(ia: { key: string; modelo: string }, sistema: string, texto: string, opts: { semBusca?: boolean } = {}) {
  // A documentação só garante o "deepseek-flash" com as ferramentas de busca: tenta o modelo
  // escolhido e, se a API recusar, repete com o flash.
  const modelos = opts.semBusca || ia.modelo === DEEPSEEK_MODELO_PADRAO ? [ia.modelo] : [ia.modelo, DEEPSEEK_MODELO_PADRAO];
  let ultimo: unknown;

  for (const modelo of modelos) {
    const corpo: Record<string, unknown> = {
      model: modelo,
      messages: [{ role: "system", content: sistema }, { role: "user", content: texto }],
      thinking: { type: "enabled" },
      reasoning_effort: "high",
      max_tokens: 16000,
    };
    // semBusca: só com as ferramentas desligadas, quando a busca na web não é aceitável.
    if (!opts.semBusca) corpo.tools = [{ type: "deepseek_web_search" }, { type: "deepseek_read_url" }];

    let bruto: string;
    try {
      const r = await fetch(`${BASE}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${ia.key}` },
        body: JSON.stringify(corpo),
        signal: AbortSignal.timeout(240000),
      });
      if (!r.ok) {
        const erro = erroDaApi(r.status, await r.text());
        ultimo = erro;
        if (erro.status === 400 || erro.status === 422) continue; // modelo sem as ferramentas: tenta o próximo
        throw erro;
      }
      bruto = await r.text();
    } catch (e) {
      if (e instanceof DeepSeekError) throw e;
      if (e instanceof Error && e.name === "TimeoutError") throw new DeepSeekError("O DeepSeek demorou demais na pesquisa. Tente com menos itens.");
      throw e;
    }

    // Pode vir em JSON normal ou em streaming (SSE), dependendo da resposta do servidor.
    let saida = "";
    let fontes: { url: string; titulo: string }[] = [];
    if (bruto.trimStart().startsWith("{")) {
      const d = JSON.parse(bruto) as {
        choices?: { message?: { content?: string; server_tool_calls?: unknown; annotations?: unknown } }[];
        error?: { message?: string };
      };
      if (d.error) throw new DeepSeekError(d.error.message || "Erro do DeepSeek na pesquisa.");
      const msg = d.choices?.[0]?.message;
      saida = msg?.content ?? "";
      fontes = [...extrairFontes(msg?.server_tool_calls), ...extrairAnotacoes(msg?.annotations)];
    } else {
      // No streaming, server_tool_calls e annotations chegam inteiros no último pacote, junto do finish_reason.
      const pacotes: {
        choices?: { delta?: { content?: string; server_tool_calls?: unknown; annotations?: unknown }; message?: { server_tool_calls?: unknown; annotations?: unknown } }[];
      }[] = [];
      for (const l of bruto.split("\n")) {
        const t = l.trim();
        if (!t.startsWith("data:") || t.includes("[DONE]")) continue;
        try { pacotes.push(JSON.parse(t.slice(5).trim())); } catch { /* pacote inválido */ }
      }
      saida = pacotes.map((p) => p.choices?.[0]?.delta?.content ?? "").join("");
      for (const p of pacotes) {
        const d = p.choices?.[0];
        const fontesPacote = [...extrairFontes(d?.delta?.server_tool_calls ?? d?.message?.server_tool_calls), ...extrairAnotacoes(d?.delta?.annotations ?? d?.message?.annotations)];
        if (fontesPacote.length) fontes = fontesPacote;
      }
    }
    // A mesma URL pode aparecer nas fontes e nas citações.
    const unicas = new Map(fontes.map((f) => [f.url, f] as const));
    if (!saida.trim()) throw new DeepSeekError("O DeepSeek não devolveu resultado na pesquisa.");
    return { texto: saida, fontes: [...unicas.values()] };
  }
  throw ultimo instanceof Error ? ultimo : new DeepSeekError("O DeepSeek não devolveu resultado na pesquisa.");
}
