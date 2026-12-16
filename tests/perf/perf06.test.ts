import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-perf06-test-key';

const ROOT = path.resolve(import.meta.dirname, '../..');

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

function walkTsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTsFiles(full, out);
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function extractSql(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg && typeof (arg as { text?: unknown }).text === 'string') {
    return (arg as { text: string }).text;
  }
  return '';
}

test('PERF-06: elimina maskCustomerName + slugifyApptText y normaliza config/WhatsApp de citas', async () => {
  const {
    buildAppointmentWhatsAppUrl,
    DEFAULT_APPOINTMENTS_CONFIG,
    normalizeAppointmentsConfig,
    normalizeDigits,
  } = await import('@/lib/plugins/appointments-booking');

  const bookingSrc = fs.readFileSync(
    path.join(ROOT, 'lib/plugins/appointments-booking.ts'),
    'utf8'
  );
  assert.equal(bookingSrc.includes('maskCustomerName'), false);

  for (const dir of ['app', 'components', 'lib']) {
    for (const file of walkTsFiles(path.join(ROOT, dir))) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(
        content.includes('slugifyApptText'),
        false,
        `slugifyApptText aún aparece en ${path.relative(ROOT, file)}`
      );
    }
  }

  // Defaults
  assert.deepEqual(normalizeAppointmentsConfig(null), DEFAULT_APPOINTMENTS_CONFIG);
  assert.deepEqual(normalizeAppointmentsConfig(undefined), DEFAULT_APPOINTMENTS_CONFIG);
  assert.deepEqual(normalizeAppointmentsConfig({}), DEFAULT_APPOINTMENTS_CONFIG);

  // Modos válidos y fallback HYBRID
  assert.equal(
    normalizeAppointmentsConfig({ public_landing_mode: 'CATALOG' }).public_landing_mode,
    'CATALOG'
  );
  assert.equal(
    normalizeAppointmentsConfig({ public_landing_mode: 'BOOKING' }).public_landing_mode,
    'BOOKING'
  );
  assert.equal(
    normalizeAppointmentsConfig({ public_landing_mode: 'HYBRID' }).public_landing_mode,
    'HYBRID'
  );
  assert.equal(
    normalizeAppointmentsConfig({ public_landing_mode: 'OTRO_MODO' }).public_landing_mode,
    'HYBRID'
  );

  // Clamping [5, 120] y [0, 168]
  assert.equal(normalizeAppointmentsConfig({ default_hold_minutes: 2 }).default_hold_minutes, 5);
  assert.equal(normalizeAppointmentsConfig({ default_hold_minutes: 240 }).default_hold_minutes, 120);
  assert.equal(
    normalizeAppointmentsConfig({ default_hold_minutes: Number.NaN }).default_hold_minutes,
    15
  );
  assert.equal(
    normalizeAppointmentsConfig({ default_cancel_window_hours: -5 }).default_cancel_window_hours,
    0
  );
  assert.equal(
    normalizeAppointmentsConfig({ default_cancel_window_hours: 300 }).default_cancel_window_hours,
    168
  );
  assert.equal(
    normalizeAppointmentsConfig({ default_cancel_window_hours: undefined }).default_cancel_window_hours,
    12
  );

  // normalizeDigits consolidado
  assert.equal(normalizeDigits('V-12.345.678'), '12345678');
  assert.equal(normalizeDigits('+58 (414) 123-4567'), '584141234567');

  // WhatsApp URL: teléfono <7 dígitos -> null
  assert.equal(
    buildAppointmentWhatsAppUrl({
      phone: '123-45',
      template: 'Hola {customer_name}',
      vars: {
        customer_name: 'Ana',
        booking_code: 'CIT-1',
        service_name: 'Consulta',
        resource_name: 'Dr. Perez',
        store_name: 'Sede Norte',
        status_label: 'Confirmada',
        date_local: '2026-12-10',
        time_local: '10:00',
      },
    }),
    null
  );

  // Reemplazo correcto de las 8 variables + bloqueo de propiedades heredadas (constructor)
  const url = buildAppointmentWhatsAppUrl({
    phone: '+58 414-555-9900',
    template:
      '{customer_name}|{booking_code}|{service_name}|{resource_name}|{store_name}|{status_label}|{date_local}|{time_local}|{constructor}',
    vars: {
      customer_name: 'María',
      booking_code: 'CIT-900',
      service_name: 'Odontología',
      resource_name: 'Dra. Gómez',
      store_name: 'Principal',
      status_label: 'Confirmada',
      date_local: '2026-12-15',
      time_local: '09:30',
    },
  });
  assert.ok(url && url.startsWith('https://wa.me/584145559900?text='));
  const decodedText = decodeURIComponent(url.split('?text=')[1]);
  assert.equal(
    decodedText,
    'María|CIT-900|Odontología|Dra. Gómez|Principal|Confirmada|2026-12-15|09:30|{constructor}'
  );
});

test('PERF-06: API catalog usa 1 INSERT unnest batch para resource_services y cubre DELETE 6 entidades + 400', async () => {
  const pgMod = await import('pg');
  const ClientProto = pgMod.default.Client.prototype as unknown as {
    query: (...args: unknown[]) => unknown;
  };
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { DELETE: catalogDelete, POST: catalogPost } = await import(
    '@/app/api/admin/[slug]/appointments/catalog/route'
  );

  const tenantRes = await pool.query<{ id: string }>(
    `SELECT id FROM platform.tenants WHERE slug = 'shopmarket' LIMIT 1`
  );
  const tenantId = tenantRes.rows[0]?.id;
  assert.ok(tenantId);

  const staffRes = await pool.query<{
    id: string;
    role: string;
    full_name: string;
    email: string;
    token_version: number;
  }>(
    `SELECT id, role, full_name, email, COALESCE(token_version, 1)::int AS token_version
     FROM "tenant_shopmarket".staff_profiles
     WHERE is_active = true AND role = 'OWNER'
     LIMIT 1`
  );
  const staff = staffRes.rows[0];
  assert.ok(staff);

  const storeRes = await pool.query<{ id: string }>(
    `SELECT id FROM "tenant_shopmarket".stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`
  );
  const storeId = storeRes.rows[0]?.id;
  assert.ok(storeId);

  const prevPlugin = await pool.query<{ is_active: boolean }>(
    `SELECT is_active FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'appointments_booking' LIMIT 1`,
    [tenantId]
  );
  const hadPluginRow = (prevPlugin.rowCount || 0) > 0;
  const wasPluginActive = Boolean(prevPlugin.rows[0]?.is_active);

  await pool.query(`SELECT platform.appt_ddl_appointments_booking('tenant_shopmarket')`);
  await pool.query(
    `INSERT INTO platform.tenant_plugins (tenant_id, plugin_id, is_active, config)
     VALUES ($1, 'appointments_booking', true, '{}'::jsonb)
     ON CONFLICT (tenant_id, plugin_id) DO UPDATE SET is_active = true`,
    [tenantId]
  );

  const token = createSignedSessionToken({
    kind: 'tenant_staff',
    staffId: staff.id,
    email: staff.email,
    fullName: staff.full_name,
    role: staff.role,
    tenantSlug: 'shopmarket',
    schemaName: 'tenant_shopmarket',
    ver: Number(staff.token_version || 1),
  });
  const cookie = `${STAFF_SESSION_COOKIE}=${token}`;

  const createdIds: {
    specialties: string[];
    services: string[];
    resources: string[];
    schedules: string[];
    blackouts: string[];
    questions: string[];
  } = {
    specialties: [],
    services: [],
    resources: [],
    schedules: [],
    blackouts: [],
    questions: [],
  };

  const origQuery = ClientProto.query;
  const postCatalog = async (body: Record<string, unknown>) => {
    const req = new NextRequest('http://localhost/api/admin/shopmarket/appointments/catalog', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return withNextRequestCookies(
      cookie,
      () => catalogPost(req, { params: Promise.resolve({ slug: 'shopmarket' }) }),
      '/api/admin/shopmarket/appointments/catalog'
    );
  };
  const deleteCatalog = async (entity: string, id: string) => {
    const req = new NextRequest(
      `http://localhost/api/admin/shopmarket/appointments/catalog?entity=${encodeURIComponent(entity)}&id=${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
    return withNextRequestCookies(
      cookie,
      () => catalogDelete(req, { params: Promise.resolve({ slug: 'shopmarket' }) }),
      '/api/admin/shopmarket/appointments/catalog'
    );
  };

  try {
    // 1. Crear especialidad + 2 servicios
    const specRes = await postCatalog({ entity: 'specialty', name: 'Medicina General PERF06' });
    assert.equal(specRes.status, 201);
    const specId = ((await specRes.json()) as { item: { id: string } }).item.id;
    createdIds.specialties.push(specId);

    const svc1Res = await postCatalog({
      entity: 'service',
      specialty_id: specId,
      name: 'Consulta Primaria PERF06',
      duration_minutes: 30,
      price_primary: 40,
    });
    assert.equal(svc1Res.status, 201);
    const svc1Id = ((await svc1Res.json()) as { item: { id: string } }).item.id;
    createdIds.services.push(svc1Id);

    const svc2Res = await postCatalog({
      entity: 'service',
      specialty_id: specId,
      name: 'Control Seguimiento PERF06',
      duration_minutes: 20,
      price_primary: 25,
    });
    assert.equal(svc2Res.status, 201);
    const svc2Id = ((await svc2Res.json()) as { item: { id: string } }).item.id;
    createdIds.services.push(svc2Id);

    // 2. Crear especialista con múltiples service_ids (incluyendo duplicado) -> 1 INSERT unnest
    const rsInsertSqls: string[] = [];
    ClientProto.query = function (...args: unknown[]) {
      const sql = extractSql(args[0]);
      if (/INSERT INTO appt_resource_services/i.test(sql)) {
        rsInsertSqls.push(sql);
      }
      return origQuery.apply(this, args);
    };

    const resRes = await postCatalog({
      entity: 'resource',
      display_name: 'Dr. Prueba PERF06',
      primary_store_id: storeId,
      service_ids: [svc1Id, svc2Id, svc1Id],
    });
    ClientProto.query = origQuery;

    assert.equal(resRes.status, 201);
    const resourceId = ((await resRes.json()) as { item: { id: string } }).item.id;
    createdIds.resources.push(resourceId);

    assert.equal(rsInsertSqls.length, 1, 'Asignar múltiples service_ids debe emitir 1 solo INSERT batch');
    assert.match(rsInsertSqls[0], /unnest\(\$2::uuid\[\]\)/i);

    const linkedRes = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM "tenant_shopmarket".appt_resource_services WHERE resource_id = $1 AND is_active = true`,
      [resourceId]
    );
    assert.equal(linkedRes.rows[0]?.cnt, 2);

    // 3. Crear schedule, blackout y question
    const schedRes = await postCatalog({
      entity: 'schedule',
      resource_id: resourceId,
      store_id: storeId,
      day_of_week: 1,
      start_time: '09:00',
      end_time: '17:00',
      slot_step_minutes: 30,
    });
    assert.equal(schedRes.status, 201);
    const scheduleId = ((await schedRes.json()) as { item: { id: string } }).item.id;
    createdIds.schedules.push(scheduleId);

    const blkRes = await postCatalog({
      entity: 'blackout',
      store_id: storeId,
      resource_id: resourceId,
      starts_at: '2026-12-20T10:00:00Z',
      ends_at: '2026-12-20T12:00:00Z',
      reason: 'Bloqueo PERF06',
    });
    assert.equal(blkRes.status, 201);
    const blackoutId = ((await blkRes.json()) as { item: { id: string } }).item.id;
    createdIds.blackouts.push(blackoutId);

    const qRes = await postCatalog({
      entity: 'question',
      specialty_id: specId,
      question_text: '¿Tiene alergias PERF06?',
      field_type: 'TEXT',
    });
    assert.equal(qRes.status, 201);
    const questionId = ((await qRes.json()) as { item: { id: string } }).item.id;
    createdIds.questions.push(questionId);

    // 4. DELETE sobre las 6 entidades + entidad inválida (400)
    const delSched = await deleteCatalog('schedule', scheduleId);
    assert.equal(delSched.status, 200);
    const checkSched = await pool.query(`SELECT 1 FROM "tenant_shopmarket".appt_schedules WHERE id = $1`, [scheduleId]);
    assert.equal(checkSched.rowCount, 0);

    const delBlk = await deleteCatalog('blackout', blackoutId);
    assert.equal(delBlk.status, 200);
    const checkBlk = await pool.query(`SELECT 1 FROM "tenant_shopmarket".appt_blackouts WHERE id = $1`, [blackoutId]);
    assert.equal(checkBlk.rowCount, 0);

    const delQ = await deleteCatalog('question', questionId);
    assert.equal(delQ.status, 200);
    const checkQ = await pool.query(`SELECT 1 FROM "tenant_shopmarket".appt_questions WHERE id = $1`, [questionId]);
    assert.equal(checkQ.rowCount, 0);

    const delRes = await deleteCatalog('resource', resourceId);
    assert.equal(delRes.status, 200);
    const checkRes = await pool.query<{ deleted_at: string | null; is_active: boolean }>(
      `SELECT deleted_at, is_active FROM "tenant_shopmarket".appt_resources WHERE id = $1`,
      [resourceId]
    );
    assert.ok(checkRes.rows[0]?.deleted_at);
    assert.equal(checkRes.rows[0]?.is_active, false);

    const delSvc = await deleteCatalog('service', svc1Id);
    assert.equal(delSvc.status, 200);
    const checkSvc = await pool.query<{ deleted_at: string | null; is_active: boolean }>(
      `SELECT deleted_at, is_active FROM "tenant_shopmarket".appt_services WHERE id = $1`,
      [svc1Id]
    );
    assert.ok(checkSvc.rows[0]?.deleted_at);
    assert.equal(checkSvc.rows[0]?.is_active, false);

    const delSpec = await deleteCatalog('specialty', specId);
    assert.equal(delSpec.status, 200);
    const checkSpec = await pool.query<{ deleted_at: string | null; is_active: boolean }>(
      `SELECT deleted_at, is_active FROM "tenant_shopmarket".appt_specialties WHERE id = $1`,
      [specId]
    );
    assert.ok(checkSpec.rows[0]?.deleted_at);
    assert.equal(checkSpec.rows[0]?.is_active, false);

    const delBad = await deleteCatalog('unknown_entity', specId);
    assert.equal(delBad.status, 400);

    const delProto = await deleteCatalog('constructor', specId);
    assert.equal(delProto.status, 400);
  } finally {
    ClientProto.query = origQuery;
    if (createdIds.questions.length) {
      await pool.query(`DELETE FROM "tenant_shopmarket".appt_questions WHERE id = ANY($1::uuid[])`, [createdIds.questions]).catch(() => {});
    }
    if (createdIds.blackouts.length) {
      await pool.query(`DELETE FROM "tenant_shopmarket".appt_blackouts WHERE id = ANY($1::uuid[])`, [createdIds.blackouts]).catch(() => {});
    }
    if (createdIds.schedules.length) {
      await pool.query(`DELETE FROM "tenant_shopmarket".appt_schedules WHERE id = ANY($1::uuid[])`, [createdIds.schedules]).catch(() => {});
    }
    if (createdIds.resources.length) {
      await pool.query(`DELETE FROM "tenant_shopmarket".appt_resource_services WHERE resource_id = ANY($1::uuid[])`, [createdIds.resources]).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".appt_resources WHERE id = ANY($1::uuid[])`, [createdIds.resources]).catch(() => {});
    }
    if (createdIds.services.length) {
      await pool.query(`DELETE FROM "tenant_shopmarket".appt_services WHERE id = ANY($1::uuid[])`, [createdIds.services]).catch(() => {});
    }
    if (createdIds.specialties.length) {
      await pool.query(`DELETE FROM "tenant_shopmarket".appt_specialties WHERE id = ANY($1::uuid[])`, [createdIds.specialties]).catch(() => {});
    }

    if (hadPluginRow) {
      await pool.query(
        `UPDATE platform.tenant_plugins SET is_active = $2 WHERE tenant_id = $1 AND plugin_id = 'appointments_booking'`,
        [tenantId, wasPluginActive]
      ).catch(() => {});
    } else {
      await pool.query(
        `DELETE FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'appointments_booking'`,
        [tenantId]
      ).catch(() => {});
    }
  }
});
