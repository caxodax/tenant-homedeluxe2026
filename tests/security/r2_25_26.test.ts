import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { Client } from 'pg';

const MASTER_DB_URL =
  process.env.DATABASE_URL || 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.DATABASE_URL ??= MASTER_DB_URL;
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-r225-26-test-key';

const APP_ROOT = path.resolve(import.meta.dirname, '../..');
const REPO_ROOT = path.resolve(APP_ROOT, '..');

function readRepo(rel: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
}

function readApp(rel: string): string {
  return fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
}

function saveEnv(keys: string[]): Record<string, string | undefined> {
  const prev: Record<string, string | undefined> = {};
  for (const k of keys) prev[k] = process.env[k];
  return prev;
}

function restoreEnv(prev: Record<string, string | undefined>): void {
  for (const [k, v] of Object.entries(prev)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('R2-25 Infra: Dockerfile con SHA digests + chown /app/public y workflows ci.yml endurecidos', () => {
  const dockerfile = readRepo('marketos-app/Dockerfile');
  const fromLines = dockerfile.match(/^FROM\s+.+$/gm) || [];
  assert.equal(fromLines.length, 3, 'Dockerfile debe tener 3 etapas FROM');
  for (const line of fromLines) {
    assert.match(line, /@sha256:[0-9a-f]{64}\b/, `FROM sin SHA256 pin: ${line}`);
  }
  assert.match(dockerfile, /COPY --from=builder --chown=nextjs:nodejs \/app\/public \.\/public/);
  assert.match(dockerfile, /^USER nextjs$/m);

  const appCi = readRepo('marketos-app/.github/workflows/ci.yml');
  const cpCi = readRepo('marketos-control-plane/.github/workflows/ci.yml');

  for (const [name, ciSrc] of [
    ['marketos-app CI', appCi],
    ['marketos-control-plane CI', cpCi],
  ] as const) {
    assert.match(ciSrc, /^permissions:\r?\n\s+contents:\s+read\b/m, `${name} sin permissions read-only`);
    const usesLines = ciSrc.match(/^\s*-?\s*uses:\s+.+$/gm) || [];
    assert.ok(usesLines.length >= 2, `${name} debe declarar uses:`);
    for (const u of usesLines) {
      assert.match(u, /@[0-9a-f]{40}\b/, `${name} action sin SHA40 pin: ${u}`);
    }
  }

  assert.match(appCi, /npm audit --omit=dev --audit-level=high/);
  assert.match(appCi, /tests\/ux\/r2_18_19_20\.test\.ts/);
  assert.match(appCi, /tests\/ux\/r2_21_22\.test\.ts/);

  assert.match(cpCi, /npx tsc --noEmit/);
  assert.match(cpCi, /npm run lint/);
  assert.match(cpCi, /npm audit --audit-level=high/);
  assert.match(cpCi, /tests\/r2_12_13\.test\.ts/);
  assert.match(cpCi, /tests\/r2_01_logout\.test\.ts/);
  assert.match(cpCi, /tests\/r2_10_login\.test\.ts/);
  assert.match(cpCi, /tests\/r2_25_control_plane\.test\.ts/);
});

test('R2-25 App Auth: super_admin TTL 12h (Max-Age=43200) vs tenant_staff 7d', async () => {
  const prevEnv = saveEnv(['ALLOWED_ADMIN_EMAILS', 'ENFORCE_SUPERADMIN_MFA']);
  const { pool } = await import('@/lib/db');
  const {
    STAFF_SESSION_COOKIE,
    SUPER_ADMIN_SESSION_TTL_SECONDS,
    TENANT_STAFF_SESSION_TTL_SECONDS,
    createSignedSessionToken,
    hashPassword,
    verifySignedSessionToken,
  } = await import('@/lib/auth/session');
  const { computeTotpCode, encryptTotpSecret, generateTotpSecret } = await import('@/lib/auth/totp');
  const { POST: loginPost } = await import('@/app/api/auth/login/route');

  assert.equal(SUPER_ADMIN_SESSION_TTL_SECONDS, 43200);
  assert.equal(TENANT_STAFF_SESSION_TTL_SECONDS, 604800);

  const nowSec = Math.floor(Date.now() / 1000);
  const saDecoded = verifySignedSessionToken(
    createSignedSessionToken({
      kind: 'super_admin',
      staffId: 'sa-ttl-probe',
      email: 'sa@marketos.test',
      fullName: 'SA',
      role: 'SUPER_ADMIN',
      ver: 1,
      aal: 'aal2',
      mfaVerifiedAt: nowSec,
    })
  );
  assert.ok(saDecoded);
  const saTtl = saDecoded.exp - nowSec;
  assert.ok(saTtl >= 43180 && saTtl <= 43220, `TTL super_admin esperado ~43200s, fue ${saTtl}`);

  const staffDecoded = verifySignedSessionToken(
    createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: 'staff-ttl-probe',
      email: 'staff@marketos.test',
      fullName: 'Staff',
      role: 'ADMIN',
      tenantSlug: 'homedeluxe2026',
      schemaName: 'tenant_homedeluxe2026',
      ver: 1,
    })
  );
  assert.ok(staffDecoded);
  const staffTtl = staffDecoded.exp - nowSec;
  assert.ok(staffTtl >= 604780 && staffTtl <= 604820, `TTL tenant_staff esperado ~604800s, fue ${staffTtl}`);

  const email = `r225-app-ttl-${Date.now()}@marketos.test`;
  process.env.ALLOWED_ADMIN_EMAILS = email;
  process.env.ENFORCE_SUPERADMIN_MFA = 'true';

  const secretPlain = generateTotpSecret();
  const password = 'AppTtlPassR225!2026';
  const passHash = await hashPassword(password);

  const ins = await pool.query<{ id: string }>(
    `INSERT INTO platform.super_admins
       (email, full_name, password_hash, is_active, must_change_password, token_version, mfa_enabled, mfa_totp_secret_enc)
     VALUES ($1, 'R225 App Admin', $2, true, false, 1, true, $3)
     RETURNING id`,
    [email, passHash, encryptTotpSecret(secretPlain)]
  );
  const adminId = ins.rows[0].id;

  try {
    const res = await loginPost(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.210' },
        body: JSON.stringify({ email, password, totpCode: computeTotpCode(secretPlain) }),
      })
    );
    assert.equal(res.status, 200);
    const setCookieHeader = res.headers.getSetCookie().join('; ');
    assert.match(setCookieHeader, new RegExp(`${STAFF_SESSION_COOKIE}=`));
    assert.match(setCookieHeader, /Max-Age=43200\b/i);
  } finally {
    await pool.query(`DELETE FROM platform.super_admins WHERE id = $1`, [adminId]).catch(() => {});
    restoreEnv(prevEnv);
  }
});

test('R2-25 DB RLS: platform.job_dead_letter_queue bloquea INSERT cruzado/vacío y SELECT bajo role_tenant', async () => {
  const admin = new Client({ connectionString: MASTER_DB_URL });
  await admin.connect();

  const { buildTenantDatabaseUrl } = await import(
    '../../../marketos-control-plane/src/lib/deploy/env-template'
  );

  const tenantSchema = 'tenant_homedeluxe2026';
  const tenantPassword = crypto.randomBytes(24).toString('base64url');
  let tenantClient: Client | null = null;

  try {
    await admin.query(`SELECT platform.rpc_provision_tenant_role($1, $2)`, [
      tenantSchema,
      tenantPassword,
    ]);
    const tenantUrl = buildTenantDatabaseUrl(MASTER_DB_URL, tenantSchema, tenantPassword);
    tenantClient = new Client({ connectionString: tenantUrl });
    await tenantClient.connect();

    await tenantClient.query('BEGIN');
    try {
      // 1. Propio esquema permitido
      await tenantClient.query(
        `INSERT INTO platform.job_dead_letter_queue (queue_name, job_payload, error_message)
         VALUES ('edi_dispatch', $1::jsonb, 'probe ok')`,
        [JSON.stringify({ schema: tenantSchema, dispatchId: '00000000-0000-0000-0000-000000000001' })]
      );

      const assertRejectedRls = async (spName: string, fn: () => Promise<unknown>, label: string) => {
        await tenantClient!.query(`SAVEPOINT ${spName}`);
        await assert.rejects(
          fn,
          (err: unknown) => (err as { code?: string })?.code === '42501',
          `${label} debía fallar con SQLSTATE 42501`
        );
        await tenantClient!.query(`ROLLBACK TO SAVEPOINT ${spName}`);
      };

      // 2. Esquema de otro tenant -> 42501
      await assertRejectedRls(
        'sp_cross_schema',
        () =>
          tenantClient!.query(
            `INSERT INTO platform.job_dead_letter_queue (queue_name, job_payload, error_message)
             VALUES ('edi_dispatch', '{"schema":"tenant_shopmarket"}'::jsonb, 'cross')`
          ),
        'INSERT con schema de otro tenant'
      );

      // 3. tenant_slug cruzado aunque schema sea propio -> 42501
      await assertRejectedRls(
        'sp_cross_slug',
        () =>
          tenantClient!.query(
            `INSERT INTO platform.job_dead_letter_queue (queue_name, job_payload, error_message)
             VALUES ('edi_dispatch', $1::jsonb, 'cross slug')`,
            [JSON.stringify({ schema: tenantSchema, tenant_slug: 'shopmarket' })]
          ),
        'INSERT con tenant_slug ajeno'
      );

      // 4. Payload vacío -> 42501
      await assertRejectedRls(
        'sp_empty_payload',
        () =>
          tenantClient!.query(
            `INSERT INTO platform.job_dead_letter_queue (queue_name, job_payload, error_message)
             VALUES ('edi_dispatch', '{}'::jsonb, 'empty')`
          ),
        'INSERT con payload vacío'
      );

      // 5. SELECT global prohibido para role_tenant_* -> 42501
      await assertRejectedRls(
        'sp_select_dlq',
        () => tenantClient!.query(`SELECT count(*) FROM platform.job_dead_letter_queue`),
        'SELECT en DLQ por role_tenant'
      );
    } finally {
      await tenantClient.query('ROLLBACK');
    }
  } finally {
    if (tenantClient) await tenantClient.end().catch(() => {});
    await admin
      .query(`SELECT platform.rpc_provision_tenant_role($1, $2)`, [
        tenantSchema,
        crypto.randomBytes(24).toString('base64url'),
      ])
      .catch(() => {});
    await admin.end();
  }
});

test('R2-26 Monolitos <= 800 líneas y chunks dinámicos individuales con { ssr: false }', () => {
  assert.equal(
    fs.existsSync(path.join(APP_ROOT, 'app/t/[slug]/(admin)/admin/payroll/payroll-modals.tsx')),
    false,
    'payroll/payroll-modals.tsx debe haberse eliminado tras dividir los 7 modales'
  );

  const boundedFiles = [
    'app/t/[slug]/(admin)/admin/orders/[id]/page.tsx',
    'app/t/[slug]/(admin)/admin/food-service/page.tsx',
    'app/t/[slug]/(storefront)/checkout/checkout-form.tsx',
    'app/t/[slug]/(admin)/admin/settings/page.tsx',
    'app/t/[slug]/(admin)/admin/settings/payment-methods-manager.tsx',
    'app/t/[slug]/(admin)/admin/payroll/payroll-manager.tsx',
    'app/t/[slug]/(admin)/admin/cxp/cxp-manager.tsx',
    'app/t/[slug]/(admin)/admin/cxp/cxp-modals.tsx',
    'app/t/[slug]/(admin)/admin/cxc/cxc-manager.tsx',
    'app/t/[slug]/(admin)/admin/cxc/cxc-modals.tsx',
    'app/t/[slug]/(admin)/admin/inventory/page.tsx',
    'app/t/[slug]/(pos)/pos/page.tsx',
  ];

  for (const dirRel of [
    'app/t/[slug]/(admin)/admin/payroll/modals',
    'app/t/[slug]/(admin)/admin/cxp/modals',
    'app/t/[slug]/(admin)/admin/cxc/modals',
  ]) {
    const absDir = path.join(APP_ROOT, dirRel);
    const entries = fs.readdirSync(absDir).filter((n) => n.endsWith('.tsx')).sort();
    assert.ok(entries.length > 0, `${dirRel} debe contener archivos .tsx`);
    for (const entry of entries) {
      boundedFiles.push(`${dirRel}/${entry}`);
    }
  }

  for (const rel of boundedFiles) {
    const lines = readApp(rel).split('\n').length;
    assert.ok(lines <= 800, `${rel} tiene ${lines} líneas (límite <= 800)`);
  }

  const payrollMgr = readApp('app/t/[slug]/(admin)/admin/payroll/payroll-manager.tsx');
  const payrollImports = [...payrollMgr.matchAll(/dynamic\(\s*\(\)\s*=>\s*import\(['"](\.\/modals\/[^'"]+)['"]\)[\s\S]*?ssr:\s*false/g)].map(
    (m) => m[1]
  );
  assert.equal(new Set(payrollImports).size, 7, 'payroll-manager debe importar dinámicamente 7 modales individuales con ssr: false');

  const cxpMgr = readApp('app/t/[slug]/(admin)/admin/cxp/cxp-manager.tsx');
  const cxpImports = [...cxpMgr.matchAll(/dynamic\(\s*\(\)\s*=>\s*import\(['"](\.\/(?:cxp-modals|modals\/[^'"]+))['"]\)[\s\S]*?ssr:\s*false/g)].map(
    (m) => m[1]
  );
  assert.equal(new Set(cxpImports).size, 5, 'cxp-manager debe importar 5 chunks de modales distintos con ssr: false');

  const cxcMgr = readApp('app/t/[slug]/(admin)/admin/cxc/cxc-manager.tsx');
  const cxcImports = [...cxcMgr.matchAll(/dynamic\(\s*\(\)\s*=>\s*import\(['"](\.\/(?:cxc-modals|modals\/[^'"]+))['"]\)[\s\S]*?ssr:\s*false/g)].map(
    (m) => m[1]
  );
  assert.equal(new Set(cxcImports).size, 3, 'cxc-manager debe importar 3 chunks de modales distintos con ssr: false');

  for (const rel of [
    'app/t/[slug]/(admin)/admin/orders/[id]/page.tsx',
    'app/t/[slug]/(admin)/admin/food-service/page.tsx',
    'app/t/[slug]/(storefront)/checkout/checkout-form.tsx',
    'app/t/[slug]/(admin)/admin/settings/page.tsx',
    'app/t/[slug]/(admin)/admin/settings/payment-methods-manager.tsx',
  ]) {
    const src = readApp(rel);
    assert.match(src, /from\s+['"]next\/dynamic['"]/, `${rel} debe importar next/dynamic`);
    assert.match(src, /ssr:\s*false/, `${rel} debe usar { ssr: false }`);
  }
});
