import { promises as fs } from "fs";
import path from "path";

export const runtime = "nodejs";

/** Versão da extensão que o botão "Baixar" entrega (a do manifest.json da pasta extension/). */
export async function GET() {
  const manifest = JSON.parse(await fs.readFile(path.join(process.cwd(), "extension", "manifest.json"), "utf8"));
  return Response.json({ version: String(manifest.version ?? "") }, { headers: { "Cache-Control": "no-store" } });
}
