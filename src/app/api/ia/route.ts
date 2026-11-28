import { NextResponse } from "next/server";
import { claudeConfigurado as iaConfigurada } from "@/lib/iaServidor";
import { GeminiError, listarModelos as listarModelosGemini } from "@/lib/gemini";
import { DeepSeekError, listarModelos as listarModelosDeepSeek, validarChave } from "@/lib/deepseek";

export const runtime = "nodejs";

/** GET /api/ia — o Claude está configurado no servidor (ANTHROPIC_API_KEY)? */
export async function GET() {
  return NextResponse.json({ claude: iaConfigurada() });
}

/**
 * POST /api/ia { provedor, gemini_key?, deepseek_key? }
 * Valida a chave do provedor escolhido e lista os modelos de texto da conta.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { provedor?: string; gemini_key?: string; deepseek_key?: string } | null;
  const provedor = String(body?.provedor || "gemini").trim();

  if (provedor === "deepseek") {
    const key = String(body?.deepseek_key || "").trim();
    if (!key) return NextResponse.json({ error: "Cole a chave da API do DeepSeek." }, { status: 400 });
    try {
      const modelos = await listarModelosDeepSeek(key);
      const saldo = await validarChave(key).catch(() => null);
      if (!modelos.length) return NextResponse.json({ error: "A chave funciona, mas a conta não tem modelos DeepSeek disponíveis." }, { status: 422 });
      return NextResponse.json({ ok: true, modelos, saldo: saldo?.saldo ?? null, semSaldo: saldo?.disponivel === false });
    } catch (e) {
      const msg = e instanceof DeepSeekError ? e.message : "Não consegui falar com a API do DeepSeek. Verifique a internet e tente de novo.";
      return NextResponse.json({ error: msg }, { status: 400 });
    }
  }

  const key = String(body?.gemini_key || "").trim();
  if (!key) return NextResponse.json({ error: "Cole a chave da API do Gemini." }, { status: 400 });
  try {
    const modelos = await listarModelosGemini(key);
    if (!modelos.length) return NextResponse.json({ error: "A chave funciona, mas a conta não tem modelos Gemini de texto disponíveis." }, { status: 422 });
    return NextResponse.json({ ok: true, modelos });
  } catch (e) {
    const msg = e instanceof GeminiError ? e.message : "Não consegui falar com a API do Gemini. Verifique a internet e tente de novo.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
