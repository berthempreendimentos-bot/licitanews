// Usado pelo iniciar.cmd: imprime uma opção do config.json (com o valor padrão se faltar).
// Ex.: node vigia/opcao.mjs abrir_painel  ->  "sim" ou "nao";  node vigia/opcao.mjs painel_porta -> 8080
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PADRAO = { abrir_painel: true, painel_porta: 8080 };
const nome = process.argv[2];
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(path.join(raiz, 'config.json'), 'utf8')); } catch { /* usa o padrão */ }
const v = cfg[nome] ?? PADRAO[nome];
console.log(typeof v === 'boolean' ? (v ? 'sim' : 'nao') : String(v ?? ''));
