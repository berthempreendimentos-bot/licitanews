// Leitura do Supabase para a tela (a captura em si é feita pela extensão no seu Chrome).
// Usa a credencial do .env.local do projeto (config "supabase_env"): nada é copiado para outro arquivo.
import fs from 'node:fs';

/** Lê um arquivo .env (CHAVE=valor por linha). */
export function lerEnv(arquivo) {
  const env = {};
  for (const linha of fs.readFileSync(arquivo, 'utf8').split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}

/**
 * Uma compra por código (as encerradas ficam de fora), com a captura mais recente entre os usuários
 * que a monitoram. As nunca capturadas vêm primeiro; depois, as mais desatualizadas.
 */
export function agruparCompras(linhas) {
  const por = new Map();
  for (const r of linhas) {
    const p = r && r.data;
    if (!p || !p.codigo_compra || p.status === 'Encerrado') continue;
    let c = por.get(p.codigo_compra);
    if (!c) {
      c = {
        codigo_compra: p.codigo_compra, titulo: p.titulo, orgao: p.orgao, uf: p.uf, status: p.status,
        ultima_captura: p.ultima_captura || null, situacao_monitoramento: p.situacao_monitoramento || null,
        mensagens: Number(p.mensagens) || 0, favorita: !!p.favorita, favorita_manual: !!p.favorita && !p.favorita_auto, donos: new Set(),
      };
      por.set(p.codigo_compra, c);
    } else {
      if (p.ultima_captura && (!c.ultima_captura || p.ultima_captura > c.ultima_captura)) {
        c.ultima_captura = p.ultima_captura;
        c.situacao_monitoramento = p.situacao_monitoramento || c.situacao_monitoramento;
      }
      c.mensagens = Math.max(c.mensagens, Number(p.mensagens) || 0);
      if (p.favorita) c.favorita = true;
      if (p.favorita && !p.favorita_auto) c.favorita_manual = true;
    }
    c.donos.add(r.user_id);
  }
  return [...por.values()]
    .map(({ donos, ...c }) => ({ ...c, usuarios: donos.size }))
    .sort((a, b) => {
      if (!a.ultima_captura && b.ultima_captura) return -1;
      if (a.ultima_captura && !b.ultima_captura) return 1;
      return (a.ultima_captura || '').localeCompare(b.ultima_captura || '');
    });
}

export function criarBanco(cfg) {
  let acesso = null;
  function conexao() {
    if (acesso) return acesso;
    let env;
    try {
      env = lerEnv(cfg.supabase_env);
    } catch (e) {
      throw new Error(`não consegui ler ${cfg.supabase_env}: ${e.message}`);
    }
    const url = String(env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
    const chave = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !chave) throw new Error(`${cfg.supabase_env} não tem NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY`);
    acesso = { url, cab: { apikey: chave, Authorization: `Bearer ${chave}` } };
    return acesso;
  }

  /** Compras em monitoramento (todas as páginas: o limite padrão do banco é de 1000 linhas por pedido). */
  async function compras() {
    const { url, cab } = conexao();
    const linhas = [];
    for (let de = 0; ; de += 1000) {
      const r = await fetch(`${url}/rest/v1/records?select=user_id,data&collection=eq.pregoes&order=user_id.asc,id.asc`, {
        headers: { ...cab, 'Range-Unit': 'items', Range: `${de}-${de + 999}` },
        signal: AbortSignal.timeout(30000),
      });
      if (!r.ok) throw new Error(`Supabase respondeu HTTP ${r.status}`);
      const parte = await r.json();
      linhas.push(...parte);
      if (parte.length < 1000) break;
    }
    return agruparCompras(linhas);
  }

  /** Quantas mensagens de chat foram gravadas desde `desdeIso` (uma por usuário que monitora a compra). */
  async function mensagensDesde(desdeIso) {
    const { url, cab } = conexao();
    const q = new URLSearchParams({ select: 'id', collection: 'eq.chat_messages', 'data->>created_at': `gte.${desdeIso}` });
    const r = await fetch(`${url}/rest/v1/records?${q}`, {
      headers: { ...cab, Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' },
      signal: AbortSignal.timeout(30000),
    });
    if (!r.ok) throw new Error(`Supabase respondeu HTTP ${r.status}`);
    const total = (r.headers.get('content-range') || '').split('/')[1];
    return total && total !== '*' ? Number(total) : null;
  }

  /** Códigos das compras que tiveram o nome da empresa citado (alertas "Menção") desde `desdeIso`. */
  async function mencionadas(desdeIso) {
    const { url, cab } = conexao();
    const cod = new Set();
    for (let de = 0; ; de += 1000) {
      const r = await fetch(`${url}/rest/v1/records?select=ref:data-%3E%3Eref&collection=eq.alerts&data-%3E%3Etipo=eq.Men%C3%A7%C3%A3o&created_at=gte.${encodeURIComponent(desdeIso)}&order=id.asc`, {
        headers: { ...cab, 'Range-Unit': 'items', Range: `${de}-${de + 999}` },
        signal: AbortSignal.timeout(30000),
      });
      if (!r.ok) throw new Error(`Supabase respondeu HTTP ${r.status}`);
      const parte = await r.json();
      for (const x of parte) if (x && /^\d{10,}$/.test(String(x.ref))) cod.add(String(x.ref));
      if (parte.length < 1000) break;
    }
    return cod;
  }

  return { compras, mensagensDesde, mencionadas };
}
