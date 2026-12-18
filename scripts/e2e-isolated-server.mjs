#!/usr/bin/env node
/**
 * QA-01 — ambiente E2E isolado, repetivel e sem segredos.
 *
 * Sobe UM Postgres embarcado (o mesmo binario zonky usado pelo harness),
 * reaplica stubs + baseline + patches + TODAS as migrations + 99-local-final
 * + os tres seeds deterministicios, e expoe em 127.0.0.1 um subconjunto da
 * API Supabase (auth password grant, REST select e RPC). As requisicoes
 * executam SQL de verdade sob `SET LOCAL ROLE authenticated` e
 * `request.jwt.claims`, portanto RLS e funcoes de negocio sao reais — nao
 * ha mock de dados, nem rede externa, nem acesso a producao.
 *
 * O diretorio de dados e descartado a cada execucao: reset e reconstruir.
 * Uso: node scripts/e2e-isolated-server.mjs [--teardown]
 *
 * Nota de divida: o bootstrap do Postgres replica deliberadamente o do
 * harness.mjs. Extrair para um modulo comum e desejavel, mas alteraria o
 * gate de banco que hoje passa 249/249; nao foi feito nesta entrega.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import {
  assertLoopback, buildRpcCall, buildTableQuery, buildInsertQuery,
  buildUpdateQuery, buildDeleteQuery, signJwt, verifyJwt,
} from './e2e-isolated-lib.mjs';
import { loadRelationshipCatalog, EMBED_LIMITS } from './e2e-isolated-embeds.mjs';
import { seedRelatedReadFixtures } from './e2e-isolated-related-fixtures.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const HARNESS = path.join(REPO, 'tests', 'harness');
const NATIVE = path.join(HARNESS, 'node_modules/@embedded-postgres/linux-x64/native');
const BIN = path.join(NATIVE, 'bin');
const LIB = path.join(NATIVE, 'lib');
const DATA = path.join(HARNESS, 'data-e2e');
const ENV_FILE = path.join(REPO, '.env.e2e.generated');
const PGPORT = 55445;
const PORT = 54321;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const ADMIN_EMAIL = 'etcsuporte889@gmail.com';
const ADMIN_PASSWORD = 'SenhaTeste123'; // valor de teste local do harness; sem segredo real
const ANON_KEY = 'e2e-isolated-anon-key';
// QA-03 — duas identidades REAIS (auth.users + profiles + user_roles).
// Sao valores de teste locais, sem segredo: o Postgres e descartado a cada
// execucao e o servidor so escuta em 127.0.0.1.
const STORE_EMAIL = 'loja-qa03@useerp.test';
const STORE_PASSWORD = 'Qa03Loja@2026';
// QA-04 — segundo TENANT isolado, para provar RLS entre empresas sem usar
// nenhuma credencial de homologacao. CNPJ/email claramente ficticios.
const TENANT_B_EMAIL = 'tenant-b-qa04@useerp.test';
const TENANT_B_PASSWORD = 'Qa04TenantB@2026';
const TENANT_B_CNPJ = '99.999.999/0001-91';
const MARKER = 'QA-01-ISOLATED-E2E';
const ENV = { ...process.env, LD_LIBRARY_PATH: LIB };
const SECRET = randomBytes(32).toString('hex'); // nao persiste, muda a cada execucao

assertLoopback(BASE_URL);

function run(cmd, args) {
  const r = spawnSync(cmd, args, { env: ENV, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} ${args[0]} falhou: ${r.stderr || r.stdout}`);
  return r;
}

function teardown() {
  try {
    if (fs.existsSync(path.join(DATA, 'PG_VERSION'))) {
      run(path.join(BIN, 'pg_ctl'), ['-D', DATA, '-m', 'fast', 'stop']);
    }
  } catch (error) {
    console.warn(`[e2e-isolated] aviso no stop do postgres: ${error.message}`);
  }
  fs.rmSync(DATA, { recursive: true, force: true });
  fs.rmSync(ENV_FILE, { force: true });
  console.log('[e2e-isolated] teardown concluido: dados e .env gerado removidos');
}

if (process.argv.includes('--teardown')) {
  teardown();
  process.exit(0);
}

// --- stub das extensoes de plataforma (identico ao harness) -----------------
for (const base of ['libicuuc', 'libicui18n', 'libicudata']) {
  const link = path.join(LIB, `${base}.so.60`);
  const target = fs.readdirSync(LIB).find((f) => f.startsWith(`${base}.so.60.`));
  if (target && !fs.existsSync(link)) fs.symlinkSync(path.join(LIB, target), link);
}
const extDir = path.join(NATIVE, 'share/postgresql/extension');
fs.mkdirSync(extDir, { recursive: true });
fs.writeFileSync(path.join(extDir, 'pg_cron.control'),
  "comment = 'stub local'\ndefault_version = '1.0'\nrelocatable = false\n");
fs.writeFileSync(path.join(extDir, 'pg_cron--1.0.sql'), `
CREATE SCHEMA IF NOT EXISTS cron;
CREATE TABLE IF NOT EXISTS cron.job (
  jobid bigint, schedule text, command text, nodename text, nodeport int,
  database text, username text, active boolean DEFAULT true, jobname text);
CREATE OR REPLACE FUNCTION cron.schedule(job_name text, schedule text, command text)
  RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN RETURN 1; END $$;
CREATE OR REPLACE FUNCTION cron.schedule(schedule text, command text)
  RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN RETURN 1; END $$;
CREATE OR REPLACE FUNCTION cron.unschedule(job_id bigint)
  RETURNS boolean LANGUAGE plpgsql AS $$ BEGIN RETURN true; END $$;
CREATE OR REPLACE FUNCTION cron.unschedule(job_name text)
  RETURNS boolean LANGUAGE plpgsql AS $$ BEGIN RETURN true; END $$;
`);
fs.writeFileSync(path.join(extDir, 'pg_net.control'),
  "comment = 'stub local'\ndefault_version = '1.0'\nrelocatable = false\n");
fs.writeFileSync(path.join(extDir, 'pg_net--1.0.sql'), `
CREATE SCHEMA IF NOT EXISTS net;
CREATE OR REPLACE FUNCTION net.http_get(url text, params jsonb DEFAULT '{}'::jsonb,
  headers jsonb DEFAULT '{}'::jsonb, timeout_milliseconds integer DEFAULT 5000)
  RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN RETURN 1; END $$;
CREATE OR REPLACE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}'::jsonb,
  params jsonb DEFAULT '{}'::jsonb, headers jsonb DEFAULT '{}'::jsonb,
  timeout_milliseconds integer DEFAULT 5000)
  RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN RETURN 1; END $$;
CREATE OR REPLACE FUNCTION net.http_collect_response(request_id bigint, async boolean DEFAULT true)
  RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RETURN '{}'::jsonb; END $$;
`);

// --- sobe o Postgres e reaplica o historico --------------------------------
teardown();
run(path.join(BIN, 'initdb'), ['-D', DATA, '-U', 'postgres', '--auth=trust', '--encoding=UTF8']);
run(path.join(BIN, 'pg_ctl'), [
  '-D', DATA, '-l', path.join(HARNESS, 'pg-e2e.log'),
  '-o', `-p ${PGPORT} -k /tmp -h 127.0.0.1`, '-w', 'start',
]);
console.log(`[e2e-isolated] postgres embarcado no ar (${PGPORT})`);

const harnessRequire = createRequire(path.join(HARNESS, 'package.json'));
const { Pool } = harnessRequire('pg');
const pool = new Pool({ host: '127.0.0.1', port: PGPORT, user: 'postgres', database: 'postgres', max: 4 });

async function runFile(label, file) {
  let sql = fs.readFileSync(file, 'utf8');
  if (path.basename(file).startsWith('seed-')) {
    sql = sql.replace(/^\s*\\(set|if|else|endif|getenv)\b.*$/gm, '');
    sql = sql.replace(/:'admin_email'/g, `'${ADMIN_EMAIL}'`);
    sql = sql.replace(/:'admin_password'/g, `'${ADMIN_PASSWORD}'`);
  }
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('search_path', '"$user", public, auth, extensions', false)`);
    await c.query(sql);
    await c.query('COMMIT');
  } catch (error) {
    await c.query('ROLLBACK').catch(() => {});
    throw new Error(`FALHOU ${label}: ${error.message}`);
  } finally {
    c.release();
  }
}

let migrationCount = 0;
let discovered;
let relationships;
try {
  const scripts = path.join(REPO, 'docker/local/scripts');
  await runFile('stubs', path.join(HARNESS, 'stubs.sql'));
  await runFile('00-baseline', path.join(scripts, '00-baseline.sql'));
  const files = fs.readdirSync(path.join(REPO, 'supabase/migrations'))
    .filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const version = file.split('_')[0];
    const before = path.join(scripts, 'patches', `before-${version}.sql`);
    if (fs.existsSync(before)) await runFile(`patch ${path.basename(before)}`, before);
    await runFile(file, path.join(REPO, 'supabase/migrations', file));
    const after = path.join(scripts, 'patches', `after-${version}.sql`);
    if (fs.existsSync(after)) await runFile(`patch ${path.basename(after)}`, after);
    migrationCount++;
  }
  await runFile('99-local-final', path.join(scripts, '99-local-final.sql'));
  for (const seed of ['seed-bil.sql', 'seed-fluxo-teste.sql', 'seed-tecelagem-teste.sql']) {
    await runFile(seed, path.join(scripts, seed));
  }

  await pool.query(`CREATE TABLE IF NOT EXISTS public.e2e_isolation_marker (
    id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(
    `INSERT INTO public.e2e_isolation_marker (id) VALUES ($1) ON CONFLICT DO NOTHING`, [MARKER]);

  const one = async (sql, params = []) => (await pool.query(sql, params)).rows[0]?.id ?? null;
  const companyId = await one(
    `SELECT id::text AS id FROM public.companies
      WHERE regexp_replace(coalesce(cnpj,''),'[^0-9]','','g') = '30965938000107' LIMIT 1`);

  const hqRows = (await pool.query(
    `SELECT id::text AS id FROM public.branches
      WHERE company_id = $1 AND is_headquarters LIMIT 1`, [companyId])).rows;
  const hqBranchId = hqRows[0]?.id ?? null;
  const productId = await one(
    `SELECT id::text AS id FROM public.products WHERE code = 'PLUMA-01' LIMIT 1`);

  // SKU dedicado ao E2E de UI. Mantém a ruptura inicial independente dos
  // demais specs, que podem criar transferência/entrada para PLUMA-01.
  let uiProductId = null;
  if (companyId) {
    uiProductId = await one(
      `INSERT INTO public.products (id, company_id, code, name, type, unit, item_kind, status)
       VALUES ('e3000000-0000-4000-8000-000000000099', $1, 'PLUMA-UI-QA',
               'Algodão em pluma QA UI', 'raw_material', 'kg', 'materia_prima', 'active')
       ON CONFLICT (company_id, code) DO UPDATE SET
         name = EXCLUDED.name, type = EXCLUDED.type, unit = EXCLUDED.unit,
         item_kind = EXCLUDED.item_kind, status = EXCLUDED.status
       RETURNING id::text AS id`, [companyId]);
  }

  // QA-02 — fixtures deterministicas, exclusivas do Postgres embarcado:
  // os seeds criam a Matriz, mas o fluxo de abastecimento exige origem !=
  // destino. Duas filiais de loja e saldos separados permitem provar pedido
  // entre lojas, além da origem CD. A origem da cadeia de expedição também
  // recebe saldo sem lote, pois o movimento expedido é lançado sem lote.
  // Tudo é destruído no teardown; nenhum dado de cliente/produção real.
  if (companyId) {
    await pool.query(
      `INSERT INTO public.branches (company_id, name, code, is_headquarters, is_active, tipo, canal_padrao)
       SELECT $1, 'Loja QA-02', 'LOJA-QA02', false, true,
              'filial'::public.branch_tipo, 'VAREJO_PDV'::public.canal_operacional
        WHERE NOT EXISTS (
          SELECT 1 FROM public.branches WHERE company_id = $1 AND code = 'LOJA-QA02'
        )`, [companyId]);
    await pool.query(
      `INSERT INTO public.branches (company_id, name, code, is_headquarters, is_active, tipo, canal_padrao)
       SELECT $1, 'Loja QA-03', 'LOJA-QA03', false, true,
              'filial'::public.branch_tipo, 'VAREJO_PDV'::public.canal_operacional
        WHERE NOT EXISTS (
          SELECT 1 FROM public.branches WHERE company_id = $1 AND code = 'LOJA-QA03'
        )`, [companyId]);
  }
  const requesterStoreBranchId = companyId ? await one(
    `SELECT id::text AS id FROM public.branches
      WHERE company_id = $1 AND code = 'LOJA-QA02' LIMIT 1`, [companyId]) : null;
  const secondStoreBranchId = companyId ? await one(
    `SELECT id::text AS id FROM public.branches
      WHERE company_id = $1 AND code = 'LOJA-QA03' LIMIT 1`, [companyId]) : null;
  if (companyId && hqBranchId && productId) {
    await pool.query(
      `INSERT INTO public.stock_balances (
         company_id, branch_id, canal_operacional, product_id,
         product_code, product_name, lot_id, quantity, reserved_qty, unit
       )
       SELECT $1, $2, 'ATACADO_INDUSTRIA'::public.canal_operacional, $3,
              p.code, p.name, NULL, 100, 0, 'UN'
         FROM public.products p WHERE p.id = $3
          AND NOT EXISTS (
            SELECT 1 FROM public.stock_balances sb
             WHERE sb.company_id = $1 AND sb.branch_id = $2
               AND sb.product_id = $3 AND sb.lot_id IS NULL
               AND sb.canal_operacional = 'ATACADO_INDUSTRIA'::public.canal_operacional
          )`, [companyId, hqBranchId, productId]);
  }
  if (companyId && secondStoreBranchId && productId) {
    await pool.query(
      `INSERT INTO public.stock_balances (
         company_id, branch_id, canal_operacional, product_id,
         product_code, product_name, lot_id, quantity, reserved_qty, unit
       )
       SELECT $1, $2, 'VAREJO_PDV'::public.canal_operacional, $3,
              p.code, p.name, NULL, 50, 0, 'UN'
         FROM public.products p WHERE p.id = $3
          AND NOT EXISTS (
            SELECT 1 FROM public.stock_balances sb
             WHERE sb.company_id = $1 AND sb.branch_id = $2
               AND sb.product_id = $3 AND sb.lot_id IS NULL
               AND sb.canal_operacional = 'VAREJO_PDV'::public.canal_operacional
          )`, [companyId, secondStoreBranchId, productId]);
  }
  if (companyId && secondStoreBranchId && uiProductId) {
    await pool.query(
      `INSERT INTO public.stock_balances (
         company_id, branch_id, canal_operacional, product_id,
         product_code, product_name, lot_id, quantity, reserved_qty, unit
       )
       SELECT $1, $2, 'VAREJO_PDV'::public.canal_operacional, p.id,
              p.code, p.name, NULL, 50, 0, 'kg'
         FROM public.products p WHERE p.id = $3
          AND NOT EXISTS (
            SELECT 1 FROM public.stock_balances sb
             WHERE sb.company_id = $1 AND sb.branch_id = $2
               AND sb.product_id = $3 AND sb.lot_id IS NULL
               AND sb.canal_operacional = 'VAREJO_PDV'::public.canal_operacional
          )`, [companyId, secondStoreBranchId, uiProductId]);
  }
  if (companyId && requesterStoreBranchId && secondStoreBranchId && productId) {
    // A seed can populate the shared PLUMA-01 at the requesting branch.
    // Clear only this SKU in the disposable DB; UI E2E uses a dedicated SKU.
    await pool.query(
      `DELETE FROM public.stock_balances
        WHERE company_id = $1 AND branch_id = $2 AND product_id = $3`,
      [companyId, requesterStoreBranchId, productId]);
    // Deliberately no balance row at the requesting store: its active policy
    // must still surface a zero-stock replenishment recommendation.
    await pool.query(
      `INSERT INTO public.replenishment_policies (
         company_id, branch_id, product_id, min_stock, max_stock, safety_stock,
         lead_time_days, is_active
       ) VALUES ($1, $2, $3, 10, 20, 2, 2, true)
       ON CONFLICT (branch_id, product_id) DO UPDATE SET
         company_id = EXCLUDED.company_id, min_stock = EXCLUDED.min_stock,
         max_stock = EXCLUDED.max_stock, safety_stock = EXCLUDED.safety_stock,
         is_active = true`, [companyId, requesterStoreBranchId, productId]);
    await pool.query(
      `INSERT INTO public.replenishment_policies (
         company_id, branch_id, product_id, min_stock, max_stock, safety_stock,
         lead_time_days, is_active
       ) VALUES ($1, $2, $3, 5, 10, 2, 2, true)
       ON CONFLICT (branch_id, product_id) DO UPDATE SET
         company_id = EXCLUDED.company_id, min_stock = EXCLUDED.min_stock,
         max_stock = EXCLUDED.max_stock, safety_stock = EXCLUDED.safety_stock,
         is_active = true`, [companyId, secondStoreBranchId, productId]);
  }
  if (companyId && requesterStoreBranchId && uiProductId) {
    await pool.query(
      `INSERT INTO public.replenishment_policies (
         company_id, branch_id, product_id, min_stock, max_stock, safety_stock,
         lead_time_days, is_active
       ) VALUES ($1, $2, $3, 10, 20, 2, 2, true)
       ON CONFLICT (branch_id, product_id) DO UPDATE SET
         company_id = EXCLUDED.company_id, min_stock = EXCLUDED.min_stock,
         max_stock = EXCLUDED.max_stock, safety_stock = EXCLUDED.safety_stock,
         is_active = true`, [companyId, requesterStoreBranchId, uiProductId]);
  }
  if (companyId && secondStoreBranchId && uiProductId) {
    await pool.query(
      `INSERT INTO public.replenishment_policies (
         company_id, branch_id, product_id, min_stock, max_stock, safety_stock,
         lead_time_days, is_active
       ) VALUES ($1, $2, $3, 5, 10, 2, 2, true)
       ON CONFLICT (branch_id, product_id) DO UPDATE SET
         company_id = EXCLUDED.company_id, min_stock = EXCLUDED.min_stock,
         max_stock = EXCLUDED.max_stock, safety_stock = EXCLUDED.safety_stock,
         is_active = true`, [companyId, secondStoreBranchId, uiProductId]);
  }

  // QA-03/QA-04 — identidades REAIS (auth.users + auth.identities +
  // profiles + user_roles). Uma unica funcao cria cada usuario com o papel e
  // o tenant corretos; nao ha mock de auth.uid() nem de RLS.
  const cryptSchema = (await pool.query(
    `SELECT n.nspname AS s FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE p.proname = 'crypt' AND n.nspname IN ('extensions','public') LIMIT 1`)).rows[0]?.s;
  if (!cryptSchema || !/^[a-z_][a-z0-9_]*$/.test(cryptSchema)) {
    throw new Error('pgcrypto/crypt ausente ou schema invalido: identidades nao podem ser criadas');
  }

  async function createIsolatedUser({ email, password, name, companyId: tenant, branchId, role }) {
    const conn = await pool.connect();
    try {
      await conn.query('BEGIN');
      // A trigger on_auth_user_created cria o profile sem empresa. As guardas
      // de tenant so permitem a primeira vinculacao com este sinalizador
      // transacional (mesmo mecanismo usado por seed-e2e-lojas.sql).
      await conn.query(`SELECT set_config('app.allow_tenant_link', 'on', true)`);
      await conn.query(`SELECT set_config('request.jwt.claims', '{}', true)`);
      const hash = (await conn.query(
        `SELECT ${cryptSchema}.crypt($1, ${cryptSchema}.gen_salt('bf', 10)) AS h`,
        [password])).rows[0].h;
      let uid = (await conn.query(
        `SELECT id::text AS id FROM auth.users WHERE lower(email) = lower($1) LIMIT 1`,
        [email])).rows[0]?.id ?? null;
      if (!uid) {
        uid = (await conn.query(
          `INSERT INTO auth.users (
             instance_id, id, aud, role, email, encrypted_password,
             email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
             is_super_admin, is_sso_user, created_at, updated_at,
             confirmation_token, recovery_token, email_change_token_new,
             email_change, email_change_token_current, phone, phone_change,
             phone_change_token, reauthentication_token
           ) VALUES (
             '00000000-0000-0000-0000-000000000000', gen_random_uuid(),
             'authenticated', 'authenticated', $1, $2, now(),
             '{"provider":"email","providers":["email"]}'::jsonb,
             jsonb_build_object('name', $3::text),
             false, false, now(), now(), '', '', '', '', '', NULL, '', '', ''
           ) RETURNING id::text AS id`, [email, hash, name])).rows[0].id;
      }
      // Always reset the password for deterministic browser/API sign-in, even
      // when a seed already created this QA identity with the same email.
      await conn.query(
        `UPDATE auth.users SET encrypted_password = $2, email_confirmed_at = COALESCE(email_confirmed_at, now()),
           updated_at = now(), raw_user_meta_data = jsonb_build_object('name', $3::text)
         WHERE id = $1::uuid`, [uid, hash, name]);
      await conn.query(
        `DELETE FROM auth.identities WHERE user_id = $1::uuid AND provider = 'email'`, [uid]);
      await conn.query(
        `INSERT INTO auth.identities
           (id, user_id, identity_data, provider, provider_id,
            last_sign_in_at, created_at, updated_at)
         VALUES (gen_random_uuid(), $1::uuid,
           jsonb_build_object('sub', $1::text, 'email', $2::text,
             'email_verified', true, 'phone_verified', false),
           'email', $1::text, now(), now(), now())`, [uid, email]);
      await conn.query(
        `INSERT INTO public.profiles
           (id, name, email, company_id, branch_id, default_branch_id)
         VALUES ($1::uuid, $3::text, $2::text, $4::uuid, $5::uuid, $5::uuid)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name, email = EXCLUDED.email,
           company_id = EXCLUDED.company_id, branch_id = EXCLUDED.branch_id,
           default_branch_id = EXCLUDED.default_branch_id, updated_at = now()`,
        [uid, email, name, tenant, branchId]);
      await conn.query(
        `INSERT INTO public.user_roles (user_id, role, company_id)
         VALUES ($1::uuid, $3::public.app_role, $2::uuid)
         ON CONFLICT DO NOTHING`, [uid, tenant, role]);
      await conn.query('COMMIT');
      return uid;
    } catch (error) {
      await conn.query('ROLLBACK').catch(() => {});
      throw new Error(`falha ao criar identidade ${email}: ${error.message}`);
    } finally {
      conn.release();
    }
  }

  const storeBranchId = (await pool.query(
    `SELECT id::text AS id FROM public.branches
      WHERE company_id = $1 AND code = 'LOJA-QA02' LIMIT 1`, [companyId])).rows[0]?.id ?? null;
  if (!companyId || !storeBranchId) {
    throw new Error('filial da loja ausente: operador nao pode ser criado');
  }
  const storeUserId = await createIsolatedUser({
    email: STORE_EMAIL, password: STORE_PASSWORD, name: 'Operador Loja QA-03',
    companyId, branchId: storeBranchId, role: 'operator',
  });

  // QA-04 — segundo tenant COMPLETO: empresa, filial, produto e um admin
  // proprio. As policies SELECT de companies/branches/products usam
  // get_user_company_id(auth.uid()); sem esta massa, "B nao ve A" poderia ser
  // apenas um banco vazio. Tudo e destruido no teardown.
  let tenantBCompanyId = (await pool.query(
    `SELECT id::text AS id FROM public.companies WHERE cnpj = $1 LIMIT 1`,
    [TENANT_B_CNPJ])).rows[0]?.id ?? null;
  if (!tenantBCompanyId) {
    tenantBCompanyId = (await pool.query(
      `INSERT INTO public.companies (name, trade_name, cnpj, status, segment)
       VALUES ('Empresa QA-04 (tenant B)', 'QA-04', $1, 'active', 'textile')
       RETURNING id::text AS id`, [TENANT_B_CNPJ])).rows[0].id;
  }
  let tenantBBranchId = (await pool.query(
    `SELECT id::text AS id FROM public.branches
      WHERE company_id = $1 AND code = 'QA04-MATRIZ' LIMIT 1`,
    [tenantBCompanyId])).rows[0]?.id ?? null;
  if (!tenantBBranchId) {
    tenantBBranchId = (await pool.query(
      `INSERT INTO public.branches
         (company_id, name, code, is_headquarters, is_active)
       VALUES ($1, 'Matriz QA-04', 'QA04-MATRIZ', true, true)
       RETURNING id::text AS id`, [tenantBCompanyId])).rows[0].id;
  }
  let tenantBProductId = (await pool.query(
    `SELECT id::text AS id FROM public.products
      WHERE company_id = $1 AND code = 'PROD-QA04-01' LIMIT 1`,
    [tenantBCompanyId])).rows[0]?.id ?? null;
  if (!tenantBProductId) {
    tenantBProductId = (await pool.query(
      `INSERT INTO public.products (company_id, code, name, unit)
       VALUES ($1, 'PROD-QA04-01', 'Produto exclusivo do tenant B', 'UN')
       RETURNING id::text AS id`, [tenantBCompanyId])).rows[0].id;
  }
  const tenantBUserId = await createIsolatedUser({
    email: TENANT_B_EMAIL, password: TENANT_B_PASSWORD, name: 'Admin Tenant B QA-04',
    companyId: tenantBCompanyId, branchId: tenantBBranchId, role: 'admin',
  });
  if (!storeUserId || !tenantBUserId) {
    throw new Error('identidades isoladas nao criadas: ambiente incompleto');
  }

  // QA-17: massa nao vazia e adversarial, exclusivamente no boot descartavel.
  // Todas as leituras de validacao continuam autenticadas pela API sob RLS.
  const relatedFixtures = await seedRelatedReadFixtures(pool, {
    companyA: companyId, companyB: tenantBCompanyId,
    branchA: hqBranchId, branchB: tenantBBranchId,
  });

  const branches = (await pool.query(
    `SELECT id::text, is_headquarters FROM public.branches WHERE company_id = $1 ORDER BY created_at`,
    [companyId])).rows;
  discovered = {
    companyId,
    adminEmail: ADMIN_EMAIL,
    adminPassword: ADMIN_PASSWORD,
    managerEmail: ADMIN_EMAIL,
    managerPassword: ADMIN_PASSWORD,
    storeEmail: STORE_EMAIL,
    storePassword: STORE_PASSWORD,
    storeUserId,
    tenantBEmail: TENANT_B_EMAIL,
    tenantBPassword: TENANT_B_PASSWORD,
    tenantBUserId,
    tenantBCompanyId,
    tenantBBranchId,
    tenantBProductId,
    relatedFixtures,
    storeBranchId: requesterStoreBranchId,
    secondStoreBranchId,
    cdBranchId: branches.find((b) => b.is_headquarters)?.id ?? branches[0]?.id ?? null,
    productId,
    uiProductId,
    weavingProductId: await one(`SELECT id::text AS id FROM public.products WHERE code = 'TECIDO-PLANO-01' LIMIT 1`),
    weavingComponentId: await one(`SELECT id::text AS id FROM public.products WHERE code = 'FIO-URD-30' LIMIT 1`),
    weavingLotId: await one(`SELECT id::text AS id FROM public.stock_lots WHERE lot_number = 'FIO-URD-LOTE-TESTE-001' LIMIT 1`),
  };
  if (!companyId || !discovered.productId) {
    throw new Error('seeds deterministicos nao produziram empresa/produto; ambiente incompleto');
  }
  // QA-17: le apenas metadados de tabelas/FKs apos o replay. As linhas
  // relacionadas serao lidas dentro de withRls(), nunca pelo pool do boot.
  relationships = await loadRelationshipCatalog(pool);
  console.log(`[e2e-isolated] replay completo: ${migrationCount} migrations + 3 seeds`);
  console.log(`[e2e-isolated] relacoes public validadas: ${relationships.foreignKeys.length} FKs`);
} catch (error) {
  console.error(`[e2e-isolated] ${error.message}`);
  await pool.end().catch(() => {});
  teardown();
  process.exit(1);
}

// --- arquivo de ambiente efemero (ignorado pelo Git) ------------------------
fs.writeFileSync(ENV_FILE, [
  '# GERADO por scripts/e2e-isolated-server.mjs — NAO versionar, NAO usar em producao.',
  `VITE_SUPABASE_URL=${BASE_URL}`,
  `VITE_SUPABASE_PUBLISHABLE_KEY=${ANON_KEY}`,
  `E2E_ISOLATED=1`,
  `E2E_ISOLATED_MARKER=${MARKER}`,
  `E2E_MIGRATIONS=${migrationCount}`,
  `E2E_ADMIN_EMAIL=${discovered.adminEmail}`,
  `E2E_ADMIN_PASSWORD=${discovered.adminPassword}`,
  `E2E_MANAGER_EMAIL=${discovered.managerEmail}`,
  `E2E_MANAGER_PASSWORD=${discovered.managerPassword}`,
  `E2E_STORE_EMAIL=${discovered.storeEmail}`,
  `E2E_STORE_PASSWORD=${discovered.storePassword}`,
  `E2E_STORE_USER_ID=${discovered.storeUserId}`,
  `E2E_TENANT_B_EMAIL=${discovered.tenantBEmail}`,
  `E2E_TENANT_B_PASSWORD=${discovered.tenantBPassword}`,
  `E2E_TENANT_B_USER_ID=${discovered.tenantBUserId}`,
  `E2E_TENANT_B_COMPANY_ID=${discovered.tenantBCompanyId}`,
  `E2E_TENANT_B_BRANCH_ID=${discovered.tenantBBranchId}`,
  `E2E_TENANT_B_PRODUCT_ID=${discovered.tenantBProductId}`,
  `E2E_RELATED_FIXTURES=${JSON.stringify(discovered.relatedFixtures)}`,
  `E2E_COMPANY_ID=${discovered.companyId}`,
  `E2E_PRODUCT_ID=${discovered.productId}`,
  `E2E_UI_PRODUCT_ID=${discovered.uiProductId ?? ''}`,
  `E2E_STORE_BRANCH_ID=${discovered.storeBranchId ?? ''}`,
  `E2E_SECOND_STORE_BRANCH_ID=${discovered.secondStoreBranchId ?? ''}`,
  `E2E_CD_BRANCH_ID=${discovered.cdBranchId ?? ''}`,
  `E2E_WEAVING_PRODUCT_ID=${discovered.weavingProductId ?? ''}`,
  `E2E_WEAVING_COMPONENT_ID=${discovered.weavingComponentId ?? ''}`,
  `E2E_WEAVING_LOT_ID=${discovered.weavingLotId ?? ''}`,
  '',
].join('\n'));

// --- servidor HTTP compativel com o subconjunto usado pela suite -------------
const cryptoSchema = (await pool.query(
  `SELECT n.nspname AS s FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.proname = 'crypt' AND n.nspname IN ('extensions','public') LIMIT 1`)).rows[0]?.s;
if (!cryptoSchema) throw new Error('pgcrypto/crypt ausente: nao e possivel autenticar contra auth.users');

function send(res, status, payload, extra = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    ...extra,
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function bearer(req) {
  const header = req.headers.authorization ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? verifyJwt(match[1], SECRET) : null;
}

/** Executa SQL como `authenticated`, com as claims que alimentam auth.uid(). */
async function withRls(claims, sql, values) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await c.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [claims.sub]);
    await c.query(`SELECT set_config('request.jwt.claim.role', $1, true)`, ['authenticated']);
    await c.query(`SELECT set_config('request.jwt.claim.email', $1, true)`, [claims.email ?? '']);
    await c.query('SET LOCAL ROLE authenticated');
    const result = await c.query(sql, values);
    await c.query('COMMIT');
    return result;
  } catch (error) {
    await c.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    c.release();
  }
}

function sendRows(req, res, status, rows) {
  const single = /vnd\.pgrst\.object\+json/.test(req.headers.accept ?? '');
  if (single) {
    if (rows.length !== 1) {
      return send(res, 406, {
        message: `JSON object requested, multiple (or no) rows returned`,
        code: 'PGRST116', details: `rows=${rows.length}`,
      });
    }
    return send(res, status, rows[0]);
  }
  return send(res, status, rows);
}

function sqlError(res, error) {
  const denied = /permission denied|row-level security/i.test(error.message);
  send(res, denied ? 403 : 400, {
    message: error.message, code: error.code ?? 'PGRST000',
    details: null, hint: 'ambiente E2E isolado — SQL real sob RLS',
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, BASE_URL);
  const pathname = url.pathname;
  if (req.method === 'OPTIONS') return send(res, 204, {});

  if (pathname === '/auth/v1/health' && req.method === 'GET') {
    return send(res, 200, {
      ok: true, isolated: true, loopback: true, marker: MARKER,
      migrations: migrationCount, pgPort: PGPORT,
      relatedReads: { version: 'QA-17', maxDepth: EMBED_LIMITS.depth, foreignKeys: relationships.foreignKeys.length },
    });
  }

  if (pathname === '/auth/v1/token' && req.method === 'POST') {
    let body;
    try { body = await readJson(req); } catch { return send(res, 400, { message: 'JSON invalido' }); }
    const email = String(body.email ?? '').toLowerCase();
    const password = String(body.password ?? '');
    if (!email || !password) return send(res, 400, { message: 'email/password ausentes', code: 'invalid_grant' });
    try {
      const rows = (await pool.query(
        `SELECT id::text, email FROM auth.users
          WHERE lower(email) = $1 AND ${cryptoSchema}.crypt($2, encrypted_password) = encrypted_password
          LIMIT 1`, [email, password])).rows;
      if (!rows.length) {
        return send(res, 400, { message: 'Invalid login credentials', code: 'invalid_grant' });
      }
      const user = rows[0];
      const token = signJwt({ sub: user.id, email: user.email }, SECRET);
      return send(res, 200, {
        access_token: token, token_type: 'bearer', expires_in: 3600,
        refresh_token: 'e2e-isolated-refresh',
        user: {
          id: user.id, aud: 'authenticated', role: 'authenticated', email: user.email,
          app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
          created_at: new Date().toISOString(),
        },
      });
    } catch (error) {
      return sqlError(res, error);
    }
  }

  if (pathname === '/auth/v1/user' && req.method === 'GET') {
    const claims = bearer(req);
    if (!claims) return send(res, 401, { message: 'JWT ausente ou invalido' });
    return send(res, 200, { id: claims.sub, aud: 'authenticated', role: 'authenticated', email: claims.email });
  }

  if (!pathname.startsWith('/rest/v1/')) {
    return send(res, 404, { message: `rota nao suportada no ambiente isolado: ${pathname}` });
  }

  const claims = bearer(req);
  if (!claims) return send(res, 401, { message: 'JWT ausente ou invalido; RLS nao foi aplicada' });

  try {
    const rpc = /^\/rest\/v1\/rpc\/([a-z_][a-z0-9_]*)$/.exec(pathname);
    if (rpc && req.method === 'POST') {
      const body = await readJson(req);
      const fn = rpc[1];
      const metas = (await pool.query(
        `SELECT p.proargnames, p.proretset FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND p.proname = $1 ORDER BY p.oid`, [fn])).rows;
      if (!metas.length) return send(res, 404, { message: `RPC public.${fn} nao existe no replay` });
      const keys = Object.keys(body ?? {});
      const ordered = metas.sort((a, b) => {
        const score = (m) => (m.proargnames ?? []).filter((n) => keys.includes(n)).length;
        return score(b) - score(a);
      });
      let built;
      for (const meta of ordered) {
        try {
          built = buildRpcCall(fn, body, {
            argnames: meta.proargnames ?? [], retset: meta.proretset,
          });
          break;
        } catch { /* tenta a proxima sobrecarga */ }
      }
      if (!built) return send(res, 400, { message: `argumentos invalidos para public.${fn}` });
      const result = await withRls(claims, built.sql, built.values);
      return send(res, 200, result.rows[0]?.body ?? null);
    }

    const table = /^\/rest\/v1\/([a-z_][a-z0-9_]*)$/.exec(pathname);
    // QA-03 — escrita via REST. Nao e um atalho sem RLS: withRls() aplica
    // SET LOCAL ROLE authenticated + request.jwt.claims, entao policies de
    // INSERT/UPDATE, triggers de negocio e ledger continuam valendo.
    if (table && req.method === 'POST') {
      const built = buildInsertQuery(table[1], await readJson(req));
      const result = await withRls(claims, built.sql, built.values);
      return sendRows(req, res, 201, result.rows);
    }
    if (table && req.method === 'PATCH') {
      const built = buildUpdateQuery(table[1], await readJson(req), url.searchParams);
      const result = await withRls(claims, built.sql, built.values);
      return sendRows(req, res, 200, result.rows);
    }
    // QA-10: DELETE real sob RLS (nao e mock). Fail-closed na lib exige filtro.
    if (table && req.method === 'DELETE') {
      const built = buildDeleteQuery(table[1], url.searchParams);
      const result = await withRls(claims, built.sql, built.values);
      return sendRows(req, res, 200, result.rows);
    }
    if (table && req.method === 'GET') {
      const single = /vnd\.pgrst\.object\+json/.test(req.headers.accept ?? '');
      const { sql, values } = buildTableQuery(table[1], url.searchParams, single, relationships);
      // QA-17: a raiz usa a mesma serializacao JSON do Postgres que os
      // filhos. O driver pg entrega numeric como string em colunas comuns;
      // mistura-lo com to_jsonb dos embeds fazia somas da UI concatenarem.
      // O wrapper nao muda role, filtros, ordem, limit ou cardinalidade.
      const result = await withRls(claims,
        `SELECT row_to_json(e2e_result) AS body FROM (${sql}) AS e2e_result`, values);
      return sendRows(req, res, 200, result.rows.map((row) => row.body));
    }

    return send(res, 405, { message: `metodo/rota nao suportados: ${req.method} ${pathname}` });
  } catch (error) {
    return sqlError(res, error);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[e2e-isolated] API isolada em ${BASE_URL} (somente loopback)`);
  console.log(`[e2e-isolated] ambiente gerado em ${ENV_FILE}`);
});

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close();
  await pool.end().catch(() => {});
  teardown();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
for (const signal of ['uncaughtException', 'unhandledRejection']) {
  process.on(signal, (error) => {
    const message = String(error?.message ?? error);
    // O globalTeardown para o Postgres num processo separado; a queda das
    // conexoes do pool e esperada e nao e falha da suite.
    if (/terminating connection|Connection terminated|ECONNRESET/i.test(message)) {
      server.close();
      return;
    }
    console.error(`[e2e-isolated] ${signal}: ${message}`);
    server.close();
    pool.end().catch(() => {}).finally(() => {
      teardown();
      process.exit(1);
    });
  });
}
