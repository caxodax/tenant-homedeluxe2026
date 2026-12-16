import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';

const globalForPg = globalThis as unknown as { marketosAppPool?: unknown };
const prevPool = globalForPg.marketosAppPool;
const prevSecret = process.env.AUTH_SESSION_SECRET;
process.env.AUTH_SESSION_SECRET = '0123456789abcdef0123456789abcdef-sec05-test-key';

const capturedRpcCalls: Array<{ sql: string; params: unknown[] }> = [];

globalForPg.marketosAppPool = {
  query: async (sql: string, params: unknown[] = []) => {
    if (sql.includes('FROM platform.tenants')) {
      return {
        rowCount: 1,
        rows: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            slug: String(params[0] || 'clinica-test'),
            name: 'Clínica Test',
            db_schema_name: 'tenant_clinica_test',
            config: { allow_public_cancellation: true },
          },
        ],
      };
    }
    return { rowCount: 0, rows: [] };
  },
  connect: async () => ({
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('rpc_appt_get_available_slots')) {
        capturedRpcCalls.push({ sql, params });
        return {
          rowCount: 1,
          rows: [
            {
              res: {
                store_id: params[1],
                timezone: 'America/Caracas',
                service_id: params[2],
                has_active_specialty_booking: true,
                active_specialty_booking_code: 'APPT-9999',
                slots: [
                  {
                    starts_at: '2026-12-20T13:00:00Z',
                    ends_at: '2026-12-20T13:30:00Z',
                    local_date: '2026-12-20',
                    local_time: '09:00',
                    customer_conflict: true,
                    resources: [{ resource_id: '22222222-2222-4222-8222-222222222222', display_name: 'Dra. Demo' }],
                  },
                ],
              },
            },
          ],
        };
      }
      return { rowCount: 0, rows: [] };
    },
    release: () => {},
  }),
};

test('SEC-05: tokens HMAC .ics quedan acotados a slug + booking_code y stripPrivateSlotFields purga oráculo', async () => {
  const { createAppointmentIcsToken, verifyAppointmentIcsToken } = await import('@/lib/auth/session');
  const { stripPrivateSlotFields } = await import('@/lib/plugins/appointments-server');

  const tok = createAppointmentIcsToken('Clinica-A', 'appt-104');
  assert.equal(verifyAppointmentIcsToken(tok, 'clinica-a', 'APPT-104'), true);
  assert.equal(verifyAppointmentIcsToken(tok, 'clinica-b', 'APPT-104'), false);
  assert.equal(verifyAppointmentIcsToken(tok, 'clinica-a', 'APPT-105'), false);
  assert.equal(verifyAppointmentIcsToken(`${tok}x`, 'clinica-a', 'APPT-104'), false);

  const sanitized = stripPrivateSlotFields({
    store_id: 's1',
    has_active_specialty_booking: true,
    active_specialty_booking_code: 'APPT-001',
    slots: [{ local_time: '09:00', customer_conflict: true, resources: [] }],
  });
  assert.equal('has_active_specialty_booking' in sanitized, false);
  assert.equal('active_specialty_booking_code' in sanitized, false);
  assert.equal(
    'customer_conflict' in (sanitized.slots as Array<Record<string, unknown>>)[0],
    false
  );
});

test('SEC-05: GET /appointments/ics/[code] rechaza sin token (401) y aplica rate limit (429)', async () => {
  const { GET: getIcs } = await import('@/app/api/tenant/[slug]/appointments/ics/[code]/route');

  // Sin token / solo phone4 legado -> 401
  const noTokReq = new NextRequest('https://app.example.com/api/tenant/clinica-test/appointments/ics/APPT-1?phone4=4567', {
    headers: { 'x-forwarded-for': '203.0.113.10' },
  });
  const res401 = await getIcs(noTokReq, {
    params: Promise.resolve({ slug: 'clinica-test', code: 'APPT-1' }),
  });
  assert.equal(res401.status, 401);

  // Superar límite de 20 req/min desde la misma IP -> 429
  let hit429 = false;
  for (let i = 0; i < 22; i++) {
    const req = new NextRequest('https://app.example.com/api/tenant/clinica-rate/appointments/ics/APPT-1?token=bad', {
      headers: { 'x-forwarded-for': '203.0.113.11' },
    });
    const res = await getIcs(req, {
      params: Promise.resolve({ slug: 'clinica-rate', code: 'APPT-1' }),
    });
    if (res.status === 429) {
      hit429 = true;
      assert.ok(res.headers.get('Retry-After'));
      break;
    }
    assert.equal(res.status, 401);
  }
  assert.equal(hit429, true);
});

test('SEC-05: GET /appointments/slots bloquea oráculo de cédula, agrega Cache-Control y aplica rate limit 429', async () => {
  const { GET: getSlots } = await import('@/app/api/tenant/[slug]/appointments/slots/route');
  capturedRpcCalls.length = 0;

  const storeId = '11111111-1111-4111-8111-111111111111';
  const serviceId = '22222222-2222-4222-8222-222222222222';
  const url = `https://app.example.com/api/tenant/clinica-slots/appointments/slots?store_id=${storeId}&service_id=${serviceId}&date_from=2026-12-20&date_to=2026-12-21&customer_id_number=12345678`;

  const req1 = new NextRequest(url, { headers: { 'x-forwarded-for': '203.0.113.20' } });
  const res1 = await getSlots(req1, { params: Promise.resolve({ slug: 'clinica-slots' }) });
  assert.equal(res1.status, 200);
  assert.match(res1.headers.get('Cache-Control') || '', /s-maxage=15/);

  const json1 = (await res1.json()) as Record<string, unknown>;
  assert.equal('has_active_specialty_booking' in json1, false);
  assert.equal('active_specialty_booking_code' in json1, false);
  assert.equal(
    'customer_conflict' in (json1.slots as Array<Record<string, unknown>>)[0],
    false
  );
  assert.equal(capturedRpcCalls.length, 1);
  assert.equal(capturedRpcCalls[0].params.includes('12345678'), false);

  // Rate limit: 60 req/min permitidas, 61 debe devolver 429
  let status61 = 0;
  for (let i = 2; i <= 62; i++) {
    const req = new NextRequest(url, { headers: { 'x-forwarded-for': '203.0.113.20' } });
    const res = await getSlots(req, { params: Promise.resolve({ slug: 'clinica-slots' }) });
    if (res.status === 429) {
      status61 = 429;
      assert.ok(res.headers.get('Retry-After'));
      break;
    }
  }
  assert.equal(status61, 429);
});

test.after(() => {
  globalForPg.marketosAppPool = prevPool;
  if (prevSecret === undefined) delete process.env.AUTH_SESSION_SECRET;
  else process.env.AUTH_SESSION_SECRET = prevSecret;
});
