// Monta o pacote instalador do Monitor PC para levar a outro computador.
// Uso:  node instalador/montar.mjs [pasta-de-saida]      (padrão: C:\PEPPACORP-Instalador)
//
// O pacote leva TUDO que o Monitor PC precisa, para não depender do que existe no computador novo:
//   - node.exe (cópia portátil, a mesma deste PC);
//   - PHP portátil + as DLLs do Visual C++ ao lado do php.exe (assim o painel abre sem instalar nada);
//   - a extensão do Chrome (pasta ../extension, na versão atual);
//   - config.json e .env.local (as 2 chaves do Supabase, copiadas de ../.env.local).
//
// ATENÇÃO: o pacote contém a chave de serviço do Supabase. Ele é gerado FORA do repositório de propósito:
// nunca coloque o pacote no git, no Drive, em e-mail ou em qualquer lugar público.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lerEnv } from '../vigia/banco.mjs';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, '..');            // monitor-pc
const projeto = path.resolve(raiz, '..');         // licitanews
const saida = path.resolve(process.argv[2] || 'C:\\PEPPACORP-Instalador');
const nomePacote = 'PEPPACORP-MonitorPC-Instalador';
const pacote = path.join(saida, nomePacote);
const app = path.join(pacote, 'app');

function falha(msg) { console.error(`\nERRO: ${msg}\n`); process.exit(1); }
const dentroDoProjeto = (p) => { const r = path.relative(projeto, p); return !r.startsWith('..') && !path.isAbsolute(r); };
if (dentroDoProjeto(saida)) falha(`A pasta de saída (${saida}) está dentro do projeto: o pacote tem a chave do Supabase e o git poderia pegá-lo. Escolha outra pasta.`);
if (process.platform !== 'win32') falha('Monte o pacote no Windows (ele leva o node.exe e as DLLs do Windows).');

const copiar = (de, para, filtro) => fs.cpSync(de, para, { recursive: true, filter: filtro });

console.log(`Montando em ${pacote} ...`);
fs.rmSync(pacote, { recursive: true, force: true });
fs.mkdirSync(app, { recursive: true });

// 1. Programa
for (const item of ['vigia', 'painel']) copiar(path.join(raiz, item), path.join(app, item));
for (const f of ['iniciar.cmd', 'diagnostico.cmd', 'desinstalar.cmd', 'registrar-inicializacao.cmd', 'instalar-php.ps1', 'package.json', 'README.md', 'config.example.json']) {
  fs.copyFileSync(path.join(raiz, f), path.join(app, f));
}

// 2. Node portátil
fs.mkdirSync(path.join(app, 'node'));
fs.copyFileSync(process.execPath, path.join(app, 'node', 'node.exe'));

// 3. PHP portátil (sem o que só serve para desenvolver/depurar) + DLLs do Visual C++ ao lado do php.exe
const phpOrigem = path.join(raiz, 'php');
if (!fs.existsSync(path.join(phpOrigem, 'php.exe'))) falha(`Não achei ${phpOrigem}\\php.exe. Rode o iniciar.cmd uma vez neste PC (ele baixa o PHP) e monte de novo.`);
const excluirPhp = new Set(['dev', 'extras', 'ext', 'phpdbg.exe', 'php8phpdbg.dll', 'deplister.exe', 'php8embed.lib', 'snapshot.txt']);
copiar(phpOrigem, path.join(app, 'php'), (origem) => {
  const rel = path.relative(phpOrigem, origem);
  return !rel || !excluirPhp.has(rel.split(path.sep)[0]);
});
const sys32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
for (const dll of ['vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll']) {
  const o = path.join(sys32, dll);
  if (!fs.existsSync(o)) falha(`Não achei ${o}. Instale o Visual C++ Redistributable x64 neste PC e monte de novo.`);
  fs.copyFileSync(o, path.join(app, 'php', dll));
}

// 4. Extensão do Chrome
const extOrigem = path.join(projeto, 'extension');
if (!fs.existsSync(path.join(extOrigem, 'manifest.json'))) falha(`Não achei a extensão em ${extOrigem}.`);
copiar(extOrigem, path.join(app, 'extensao'));
const versaoExt = JSON.parse(fs.readFileSync(path.join(extOrigem, 'manifest.json'), 'utf8')).version;

// 5. config.json (a mesma configuração deste PC, com as chaves ao lado) e .env.local só com as 2 chaves
let cfgAtual = {};
try { cfgAtual = JSON.parse(fs.readFileSync(path.join(raiz, 'config.json'), 'utf8')); } catch { /* usa o exemplo */ }
const exemplo = JSON.parse(fs.readFileSync(path.join(raiz, 'config.example.json'), 'utf8'));
const cfg = { ...exemplo, ...cfgAtual, supabase_env: '.env.local' };
delete cfg.navegador_exe;   // caminho do Chrome deste PC não vale no outro
fs.writeFileSync(path.join(app, 'config.json'), JSON.stringify(cfg, null, 2) + '\n');

const origemEnv = path.resolve(raiz, cfgAtual.supabase_env || '../.env.local');
let temChaves = false;
try {
  const env = lerEnv(fs.existsSync(origemEnv) ? origemEnv : path.join(projeto, '.env.local'));
  if (env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    fs.writeFileSync(path.join(app, '.env.local'), `NEXT_PUBLIC_SUPABASE_URL=${env.NEXT_PUBLIC_SUPABASE_URL}\nSUPABASE_SERVICE_ROLE_KEY=${env.SUPABASE_SERVICE_ROLE_KEY}\n`);
    temChaves = true;
  }
} catch { /* o instalador pergunta */ }

// 6. Instalador
fs.copyFileSync(path.join(aqui, 'INSTALAR.cmd'), path.join(pacote, 'INSTALAR.cmd'));
fs.copyFileSync(path.join(aqui, 'instalar.ps1'), path.join(pacote, 'instalar.ps1'));
fs.copyFileSync(path.join(aqui, 'LEIA-ME.txt'), path.join(pacote, 'LEIA-ME.txt'));

// Scripts do Windows com fim de linha CRLF (o cmd se perde com rótulos em arquivo só com LF).
const crlf = (f) => { const t = fs.readFileSync(f, 'latin1'); const n = t.replace(/\r?\n/g, '\r\n'); if (n !== t) fs.writeFileSync(f, n, 'latin1'); };
for (const f of [path.join(pacote, 'INSTALAR.cmd'), path.join(pacote, 'LEIA-ME.txt'), ...fs.readdirSync(app).filter((x) => x.endsWith('.cmd')).map((x) => path.join(app, x))]) crlf(f);

// 7. ZIP (o tar do Windows 10+ gera .zip); a versão da extensão vai no nome
const zip = path.join(saida, `${nomePacote}.zip`);
fs.rmSync(zip, { force: true });
const tar = path.join(sys32, 'tar.exe');
const r = spawnSync(tar, ['-a', '-c', '-f', zip, '-C', saida, nomePacote], { stdio: 'inherit' });
if (r.status !== 0) console.warn('\nAVISO: não consegui gerar o ZIP; use a pasta inteira.');

// 8. Aplicativo único (.exe auto-extraível do próprio Windows, o IExpress): extrai o ZIP numa pasta temporária,
//    roda o instalador e apaga a pasta temporária. Se falhar, o ZIP continua valendo.
const exe = path.join(saida, 'PEPPACORP-MonitorPC-Setup.exe');
fs.rmSync(exe, { force: true });
if (fs.existsSync(zip)) {
  const prep = path.join(saida, '_exe');
  fs.rmSync(prep, { recursive: true, force: true });
  fs.mkdirSync(prep);
  fs.copyFileSync(path.join(aqui, 'extrair-e-instalar.cmd'), path.join(prep, 'extrair-e-instalar.cmd'));
  crlf(path.join(prep, 'extrair-e-instalar.cmd'));
  fs.copyFileSync(zip, path.join(prep, `${nomePacote}.zip`));
  const sed = [
    '[Version]', 'Class=IEXPRESS', 'SEDVersion=3',
    '[Options]', 'PackagePurpose=InstallApp', 'ShowInstallProgramWindow=0', 'HideExtractAnimation=1', 'UseLongFileName=1',
    'InsideCompressed=0', 'CAB_FixedSize=0', 'CAB_ResvCodeSigning=0', 'RebootMode=N', 'InstallPrompt=', 'DisplayLicense=',
    'FinishMessage=', `TargetName=${exe}`, 'FriendlyName=PEPPACORP Monitor PC - Instalador',
    // ".\" é necessário: sem ele o cmd não acha o arquivo na pasta temporária do IExpress (testado).
    'AppLaunched=cmd /c .\\extrair-e-instalar.cmd', 'PostInstallCmd=<None>',
    'AdminQuietInstCmd=cmd /c .\\extrair-e-instalar.cmd', 'UserQuietInstCmd=cmd /c .\\extrair-e-instalar.cmd',
    'SourceFiles=SourceFiles',
    '[SourceFiles]', `SourceFiles0=${prep}\\`,
    '[SourceFiles0]', '%FILE0%=', '%FILE1%=',
    '[Strings]', 'FILE0="extrair-e-instalar.cmd"', `FILE1="${nomePacote}.zip"`, '',
  ].join('\r\n');
  const sedArq = path.join(saida, '_exe.sed');
  fs.writeFileSync(sedArq, sed, 'latin1');
  const ix = spawnSync(path.join(sys32, 'iexpress.exe'), ['/N', '/Q', sedArq], { stdio: 'ignore', timeout: 300000 });
  fs.rmSync(prep, { recursive: true, force: true });
  fs.rmSync(sedArq, { force: true });
  if (!fs.existsSync(exe)) console.warn(`\nAVISO: não consegui gerar o .exe (iexpress código ${ix.status}); use o ZIP.`);
}

const mb = (p) => (fs.statSync(p).size / 1048576).toFixed(0);
console.log('\nPronto.');
console.log(`  Pasta: ${pacote}`);
if (fs.existsSync(zip)) console.log(`  ZIP:   ${zip} (${mb(zip)} MB)`);
if (fs.existsSync(exe)) console.log(`  EXE:   ${exe} (${mb(exe)} MB)`);
console.log(`  Extensão incluída: v${versaoExt}`);
console.log(`  Chaves do Supabase: ${temChaves ? 'incluídas (o pacote é SECRETO: não publique)' : 'NÃO incluídas (o instalador vai pedir)'}`);
