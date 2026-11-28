import type { ConfigIA, Empresa } from "./types";

/** Modelo usado se nenhum for escolhido. Rápido, estável e gratuito na chave do Gemini. */
export const GEMINI_MODELO_PADRAO = "gemini-2.5-flash";

/** Modelo do DeepSeek usado por padrão: o mais rápido e barato, aceita imagem e tem busca na web. */
export const DEEPSEEK_MODELO_PADRAO = "deepseek-flash";

/** Modelos que o Google aposentou ou modelos especiais que não funcionam no plano gratuito. */
export const modeloAposentado = (m: string) => /^gemini-(1\.|2\.0-|2\.5-pro)/.test(m) || /customtools/i.test(m);

export function iaDaEmpresa(empresa: Pick<Empresa, "ia">): ConfigIA {
  const ia: ConfigIA = {
    provedor: "claude", gemini_key: "", gemini_modelo: GEMINI_MODELO_PADRAO,
    deepseek_key: "", deepseek_modelo: DEEPSEEK_MODELO_PADRAO,
    ...(empresa.ia ?? {}),
  };
  // Sem modelo ou com um aposentado: usa o recomendado.
  if (!ia.gemini_modelo?.trim() || modeloAposentado(ia.gemini_modelo)) ia.gemini_modelo = GEMINI_MODELO_PADRAO;
  if (!ia.deepseek_modelo?.trim()) ia.deepseek_modelo = DEEPSEEK_MODELO_PADRAO;
  return ia;
}

/** Nome do provedor escolhido, para mostrar na tela. */
export function nomeProvedor(ia: ConfigIA): string {
  if (ia.provedor === "gemini") return `Google Gemini · ${ia.gemini_modelo}`;
  if (ia.provedor === "deepseek") return `DeepSeek · ${ia.deepseek_modelo}`;
  return "Claude";
}

/** Cabeçalhos que levam o provedor escolhido às rotas de IA do servidor. */
export function cabecalhosIA(empresa: Pick<Empresa, "ia">): Record<string, string> {
  const ia = iaDaEmpresa(empresa);
  if (ia.provedor === "gemini") {
    return { "x-ia-provedor": "gemini", "x-gemini-key": ia.gemini_key, "x-gemini-modelo": ia.gemini_modelo || GEMINI_MODELO_PADRAO };
  }
  if (ia.provedor === "deepseek") {
    return { "x-ia-provedor": "deepseek", "x-deepseek-key": ia.deepseek_key, "x-deepseek-modelo": ia.deepseek_modelo || DEEPSEEK_MODELO_PADRAO };
  }
  return { "x-ia-provedor": "claude" };
}
