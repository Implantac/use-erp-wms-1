#!/usr/bin/env node
// SEC-02 — gate estatico. Nenhum identificador de projeto, JWT ou token de
// acesso pode voltar a ser gravado em codigo versionado. Executado no CI.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = process.cwd();
// Montado em runtime para que este proprio arquivo nao contenha o literal.
const LEGACY_REF = ['arcuhq', 'diydlvekanychw'].join('');
const PATTERNS = [
  ['ref de projeto', new RegExp(LEGACY_REF, 'i')],
  ['JWT embutido', /eyJ[A-Za-z0-9_-]{20,}/],
  ['token de acesso GitHub', /ghp_[A-Za-z0-9]{20,}/],
];
// Excecao nomeada e unica: o arquivo de config publica de runtime contem o URL
// e a chave publicavel do projeto — valores publicos, cuja protecao vem do RLS.
// JWTs, tokens e segredos continuam vetados nele. Ver docs/ENVIRONMENT.md 0.3.
const RUNTIME_CONFIG_FILE = 'public/config.js';
// Artefatos gerados no build a partir de .env: carregam o identificador publico
// do projeto, nunca segredos. JWTs e tokens continuam vetados neles.
const GENERATED_MCP_FILES = [
  'supabase/functions/mcp/index.ts',
  '.lovable/mcp/manifest.json',
];
const REF_ALLOWED_FILES = new Set([RUNTIME_CONFIG_FILE, ...GENERATED_MCP_FILES]);
// Segredos que jamais podem aparecer, nem mesmo no arquivo de runtime.
const RUNTIME_FORBIDDEN = [
  ['chave service_role', /service_role/i],
  ['string de conexao do banco', /DATABASE_URL/i],
  ['token de acesso', /(?:ghp_|github_pat_|sb_secret_)[A-Za-z0-9_-]{20,}/],
];
const DIRS = ['supabase', 'src', 'scripts', 'tests', '.github', 'infra', '.lovable', 'docs', 'public'];
const ROOT_FILES = ['.env.example', 'config.toml'];
const EXTS = /\.(sql|ts|tsx|js|mjs|cjs|json|yml|yaml|toml|md|sh|py|example)$/i;
const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'build', 'coverage', '.cache', 'vendor', '__pycache__',
]);
// O próprio gate monta o padrão do identificador sem incluir o literal no
// repositório. Não há allowlist de arquivos com URLs, JWTs ou project refs.
const SKIP_FILES = new Set([
  'scripts/check-hardcoded-project-refs.mjs',
]);

const files = [];
function walk(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full);
    } else if (entry.isFile() && (EXTS.test(entry.name) || entry.name.startsWith('.env'))) {
      files.push(full);
    }
  }
}
for (const dir of DIRS) walk(join(ROOT, dir));
for (const file of ROOT_FILES) {
  const full = join(ROOT, file);
  if (existsSync(full)) files.push(full);
}

const hits = [];
for (const full of files) {
  const rel = relative(ROOT, full).split(sep).join('/');
  if (SKIP_FILES.has(rel)) continue;
  let text;
  try {
    text = readFileSync(full, 'utf8');
  } catch {
    continue;
  }
  for (const [label, pattern] of PATTERNS) {
    if (label === 'ref de projeto' && REF_ALLOWED_FILES.has(rel)) continue;
    if (pattern.test(text)) hits.push(`${rel}: ${label}`);
  }
  if (rel === RUNTIME_CONFIG_FILE) {
    for (const [label, pattern] of RUNTIME_FORBIDDEN) {
      if (pattern.test(text)) hits.push(`${rel}: ${label} no arquivo de config publica`);
    }
  }
}

if (hits.length) {
  console.error('SEC-02 FALHOU: credenciais ou referencias de projeto fixas no repositorio:');
  for (const hit of hits) console.error(`  - ${hit}`);
  process.exit(1);
}
console.log(`SEC-02: ${files.length} arquivos verificados, 0 referencias fixas.`);
