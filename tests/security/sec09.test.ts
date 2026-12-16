import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-sec09-test-key';

const ROOT = path.resolve(import.meta.dirname, '../..');
const WORKSPACE_ROOT = path.resolve(ROOT, '..');

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('SEC-09: ambos next.config.ts emiten los headers de seguridad obligatorios (CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy)', async () => {
  const appConfig = (await import('../../next.config')).default;
  const cpConfig = (await import('../../../marketos-control-plane/next.config')).default;

  assert.equal(typeof appConfig.headers, 'function');
  assert.equal(typeof cpConfig.headers, 'function');

  const appRules = await appConfig.headers!();
  const cpRules = await cpConfig.headers!();

  const globalAppRule = appRules.find((r) => r.source === '/(.*)');
  const adminAppRule = appRules.find((r) => r.source === '/t/:slug/admin/:path*');
  assert.ok(globalAppRule && adminAppRule, 'marketos-app debe definir headers globales y DENY para admin');

  const toMap = (hdrs: Array<{ key: string; value: string }>) =>
    new Map(hdrs.map((h) => [h.key.toLowerCase(), h.value]));

  const globalMap = toMap(globalAppRule.headers);
  const adminMap = toMap(adminAppRule.headers);
  const cpMap = toMap(cpRules[0].headers);

  for (const map of [globalMap, adminMap, cpMap]) {
    assert.equal(map.get('x-content-type-options'), 'nosniff');
    assert.equal(map.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok(map.get('strict-transport-security')?.includes('max-age=63072000'));
    assert.ok(map.has('permissions-policy'));
    assert.ok(map.get('content-security-policy')?.includes("object-src 'none'"));
  }

  assert.equal(globalMap.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(adminMap.get('x-frame-options'), 'DENY');
  assert.ok(adminMap.get('content-security-policy')?.includes("frame-ancestors 'none'"));
  assert.equal(cpMap.get('x-frame-options'), 'DENY');
  assert.ok(cpMap.get('content-security-policy')?.includes("frame-ancestors 'none'"));
});

test('SEC-09: TLS DB con DATABASE_CA_CERT activa rejectUnauthorized=true y timingSafeEqual en bcv-sync/revalidate', async () => {
  const { buildPgSslConfig } = await import('@/lib/db');
  const { buildPgSslConfig: buildCpPgSslConfig } = await import(
    '../../../marketos-control-plane/src/lib/db'
  );
  const { isValidBearerSecret } = await import('@/lib/security/http-sanitize');
  const { GET: bcvGet } = await import('@/app/api/cron/bcv-sync/route');

  const expectedCa = '-----BEGIN CERTIFICATE-----\nCERTDATA\n-----END CERTIFICATE-----';
  for (const builder of [buildPgSslConfig, buildCpPgSslConfig]) {
    const ssl = builder({
      NODE_ENV: 'production',
      DATABASE_CA_CERT: '-----BEGIN CERTIFICATE-----\\nCERTDATA\\n-----END CERTIFICATE-----',
    });
    assert.deepEqual(ssl, { rejectUnauthorized: true, ca: expectedCa });
  }

  assert.equal(isValidBearerSecret('Bearer abcdef1234567890', 'abcdef1234567890'), true);
  assert.equal(isValidBearerSecret('Bearer abcdef1234567891', 'abcdef1234567890'), false);
  assert.equal(isValidBearerSecret('Bearer short', 'short'), false);

  const prevCron = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'cron-secret-super-seguro-2026';
  try {
    const res = await bcvGet(
      new NextRequest('http://localhost/api/cron/bcv-sync', {
        headers: { authorization: 'Bearer wrong-token-000000000000' },
      })
    );
    assert.equal(res.status, 401);
  } finally {
    if (prevCron === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevCron;
  }
});

test('SEC-09: exportador CSV SENIAT neutraliza Formula Injection, valida period y sanea URLs/errores 500', async () => {
  const { sanitizeCsvCell, generateLedgerCsvFromCommercialDocs } = await import(
    '@/lib/plugins/local-venezuela'
  );
  const {
    FISCAL_PERIOD_REGEX,
    getSafeDomainOrGenericError,
    isSafeSocialMediaValue,
  } = await import('@/lib/security/http-sanitize');

  // 1. Neutralización de fórmulas peligrosas (=, +, -, @, \t)
  assert.equal(sanitizeCsvCell("=CMD|' /C calc'!A0"), `"'=CMD|' /C calc'!A0"`);
  assert.equal(sanitizeCsvCell('+SUM(A1:A2)'), `"'+SUM(A1:A2)"`);
  assert.equal(sanitizeCsvCell('-1+1'), `"'-1+1"`);
  assert.equal(sanitizeCsvCell('@HYPERLINK("http://evil")'), `"'@HYPERLINK(""http://evil"")"`);

  const csv = generateLedgerCsvFromCommercialDocs({
    direction: 'SALE',
    businessName: '=IMPORTXML("https://attacker.tld")',
    rif: 'J-50123456-7',
    periodLabel: 'PERIODO 2026-12',
    docs: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        direction: 'SALE',
        document_type: 'INVOICE',
        document_number: 'FAC-0001',
        control_code: '+00-0001',
        origin_document_number: null,
        issue_date: '2026-12-10',
        status: 'ISSUED',
        party_name: "@Empresa 'Evil' C.A.",
        party_tax_id_type: 'J',
        party_tax_id_number: '123456789',
        exchange_rate_applied: 50,
        subtotal_exempt_primary: 0,
        subtotal_taxable_primary: 100,
        line_tax_total_primary: 16,
        total_primary: 116,
      },
    ],
  });
  assert.ok(csv.includes(`"'=IMPORTXML(""`));
  assert.ok(csv.includes(`"'@Empresa 'Evil' C.A."`));
  assert.ok(csv.includes(`"'+00-0001"`));

  // 2. Validación estricta YYYY-MM de período SENIAT
  assert.equal(FISCAL_PERIOD_REGEX.test('2026-12'), true);
  assert.equal(FISCAL_PERIOD_REGEX.test('abc";x=1'), false);
  assert.equal(FISCAL_PERIOD_REGEX.test('2026-13'), false);

  // 3. Protocolos seguros en redes sociales y errores SQL ocultos
  assert.equal(isSafeSocialMediaValue('javascript:alert(1)'), false);
  assert.equal(isSafeSocialMediaValue('http://insecure.example.com'), false);
  assert.equal(isSafeSocialMediaValue('https://instagram.com/marketos'), true);
  assert.equal(isSafeSocialMediaValue('@marketos.ve'), true);

  const sqlErr = Object.assign(new Error('syntax error at or near "FROM"'), { code: '42601' });
  const domainErr = Object.assign(new Error('Stock insuficiente'), { code: 'P0001' });
  assert.equal(getSafeDomainOrGenericError(sqlErr, 'Error genérico'), 'Error genérico');
  assert.equal(getSafeDomainOrGenericError(domainErr, 'Error genérico'), 'Stock insuficiente');

  // 4. Verificación estática en endpoints afectados
  const lvRoute = fs.readFileSync(
    path.join(ROOT, 'app/api/admin/[slug]/plugins/local-venezuela/route.ts'),
    'utf8'
  );
  assert.match(lvRoute, /FISCAL_PERIOD_REGEX\.test\((?:requestedPeriod|exportPeriod)\)/);
  assert.match(lvRoute, /status:\s*400/);

  const treasurySrc = fs.readFileSync(
    path.join(ROOT, 'app/api/tenant/[slug]/treasury/transfers/route.ts'),
    'utf8'
  );
  assert.match(treasurySrc, /isValidTenantPublicMediaUrl/);

  const healthSrc = fs.readFileSync(path.join(ROOT, 'app/api/health/route.ts'), 'utf8');
  assert.equal(healthSrc.includes('error.message'), false);

  const posSyncSrc = fs.readFileSync(path.join(ROOT, 'app/api/pos/sync/route.ts'), 'utf8');
  assert.match(posSyncSrc, /Error interno al procesar la sincronización POS\./);

  const syncRecSrc = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'marketos-control-plane/src/app/api/admin/tenants/[deploymentId]/sync-record/route.ts'),
    'utf8'
  );
  assert.match(syncRecSrc, /protocol === 'https:'/);
});
