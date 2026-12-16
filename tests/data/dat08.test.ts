import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-dat08-test-key';

const SLUG = 'machatexmex';
const SCHEMA = 'tenant_machatexmex';

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('DAT-08: pagos públicos ignoran exchange_rate_applied del cliente, exigen cédula AND phone4 sin oráculo y validan proof_r2_key', async () => {
  const { pool } = await import('@/lib/db');
  const { createProofUploadReceipt } = await import('@/lib/auth/session');
  const { POST: bookPost } = await import('@/app/api/tenant/[slug]/appointments/bookings/route');
  const { POST: payPost } = await import('@/app/api/tenant/[slug]/appointments/payments/route');

  const [tenantRes, storeRes, settingsRes] = await Promise.all([
    pool.query<{ id: string }>(`SELECT id FROM platform.tenants WHERE slug = $1 LIMIT 1`, [SLUG]),
    pool.query<{ id: string }>(
      `SELECT id FROM "${SCHEMA}".stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`
    ),
    pool.query<{ exchange_rate: string }>(
      `SELECT COALESCE(NULLIF(exchange_rate, 0), 1.0000)::numeric AS exchange_rate
       FROM "${SCHEMA}".settings WHERE key = 'general' LIMIT 1`
    ),
  ]);

  const tenantId = tenantRes.rows[0].id;
  const storeId = storeRes.rows[0].id;
  const settingsRate = Number(settingsRes.rows[0]?.exchange_rate || 1);

  const prevPlugin = await pool.query<{ is_active: boolean }>(
    `SELECT is_active FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'appointments_booking' LIMIT 1`,
    [tenantId]
  );
  const hadPluginRow = (prevPlugin.rowCount || 0) > 0;
  const wasPluginActive = Boolean(prevPlugin.rows[0]?.is_active);

  const hasAppt = await pool.query<{ tbl: string | null }>(
    `SELECT to_regclass('${SCHEMA}.appt_payments')::text AS tbl`
  );
  if (!hasAppt.rows[0]?.tbl) {
    await pool.query(`SELECT platform.rpc_install_plugin_tables($1, 'appointments_booking')`, [SCHEMA]);
  }

  let specId: string | null = null;
  let serviceId: string | null = null;
  let resourceId: string | null = null;
  let bookingId: string | null = null;
  let ipCounter = 10;

  const sendPublicPayment = (payload: Record<string, unknown>) => {
    ipCounter += 1;
    return payPost(
      new NextRequest(`http://localhost/api/tenant/${SLUG}/appointments/payments`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': `10.208.0.${ipCounter}`,
        },
        body: JSON.stringify(payload),
      }),
      { params: Promise.resolve({ slug: SLUG }) }
    );
  };

  try {
    await pool.query(
      `INSERT INTO platform.tenant_plugins (tenant_id, plugin_id, is_active, config)
       VALUES ($1, 'appointments_booking', true, '{}'::jsonb)
       ON CONFLICT (tenant_id, plugin_id) DO UPDATE SET is_active = true`,
      [tenantId]
    );

    const suffix = `${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    const specRes = await pool.query<{ id: string }>(
      `INSERT INTO "${SCHEMA}".appt_specialties (name, slug) VALUES ('Esp DAT08', $1) RETURNING id`,
      [`esp-dat08-${suffix}`]
    );
    specId = specRes.rows[0].id;
    const svcRes = await pool.query<{ id: string }>(
      `INSERT INTO "${SCHEMA}".appt_services
         (specialty_id, name, slug, duration_minutes, price_primary, deposit_mode, deposit_value, is_public_bookable, is_active)
       VALUES ($1, 'Servicio DAT08', $2, 30, 40.00, 'PERCENT', 50.00, true, true) RETURNING id`,
      [specId, `svc-dat08-${suffix}`]
    );
    serviceId = svcRes.rows[0].id;
    const resRes = await pool.query<{ id: string }>(
      `INSERT INTO "${SCHEMA}".appt_resources (resource_type, primary_store_id, display_name, capacity, is_public_selectable, is_active)
       VALUES ('STAFF', $1, 'Dr DAT08', 1, true, true) RETURNING id`,
      [storeId]
    );
    resourceId = resRes.rows[0].id;
    await pool.query(
      `INSERT INTO "${SCHEMA}".appt_resource_services (resource_id, service_id, is_active) VALUES ($1, $2, true)`,
      [resourceId, serviceId]
    );
    await pool.query(
      `INSERT INTO "${SCHEMA}".appt_schedules (resource_id, store_id, day_of_week, start_time, end_time, slot_step_minutes, is_active)
       SELECT $1, $2, d, '00:00'::time, '23:59'::time, 30, true FROM generate_series(0, 6) AS d`,
      [resourceId, storeId]
    );

    const startsAt = new Date(Date.now() + 3 * 86400_000);
    startsAt.setUTCHours(16, 0, 0, 0);
    const customerIdNum = '25111222';
    const customerPhone = '04149994321';
    const phoneLast4 = '4321';
    const bookRes = await bookPost(
      new NextRequest(`http://localhost/api/tenant/${SLUG}/appointments/bookings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          store_id: storeId,
          service_id: serviceId,
          primary_resource_id: resourceId,
          starts_at: startsAt.toISOString(),
          customer_name: 'Paciente DAT08',
          customer_phone: customerPhone,
          customer_id_number: customerIdNum,
        }),
      }),
      { params: Promise.resolve({ slug: SLUG }) }
    );
    assert.equal(bookRes.status, 201);
    const bookJson = (await bookRes.json()) as { booking: { id: string } };
    bookingId = bookJson.booking.id;

    // 1. Payload con exchange_rate_applied manipulado (0.01) y key directa validada -> persiste tasa settings
    const directProofKey = `${SLUG}/proofs/dat08-pago-1.webp`;
    const directProofHash = crypto.createHash('sha256').update(`dat08-1-${suffix}`).digest('hex');
    const directProofReceipt = createProofUploadReceipt(SLUG, `/api/media/${directProofKey}`, directProofHash);
    const okDirectRes = await sendPublicPayment({
      booking_id: bookingId,
      customer_id_number: customerIdNum,
      phone_last4: phoneLast4,
      payment_kind: 'DEPOSIT',
      method: 'PAGO_MOVIL',
      currency: 'VES',
      amount_original: 1000,
      exchange_rate_applied: 0.01,
      reference_number: `REF-DIRECT-${suffix}`,
      proof_r2_key: directProofKey,
      proof_file_hash: directProofHash,
      proof_receipt: directProofReceipt,
    });
    assert.equal(okDirectRes.status, 201);
    const okDirectJson = (await okDirectRes.json()) as { payment: { id: string } };

    const payRow = await pool.query<{
      exchange_rate_applied: string;
      amount_primary: string;
      proof_r2_key: string;
    }>(
      `SELECT exchange_rate_applied, amount_primary, proof_r2_key FROM "${SCHEMA}".appt_payments WHERE id = $1`,
      [okDirectJson.payment.id]
    );
    assert.equal(Number(payRow.rows[0].exchange_rate_applied), settingsRate);
    assert.equal(
      Number(payRow.rows[0].amount_primary),
      Number((1000 / settingsRate).toFixed(2))
    );
    assert.equal(payRow.rows[0].proof_r2_key, `${SLUG}/proofs/dat08-pago-1.webp`);

    // 2. Formato /api/media/${slug}/proofs/... del portal web se normaliza y persiste limpio
    const mediaProofUrl = `/api/media/${SLUG}/proofs/dat08-pago-2.webp`;
    const mediaProofHash = crypto.createHash('sha256').update(`dat08-2-${suffix}`).digest('hex');
    const mediaProofReceipt = createProofUploadReceipt(SLUG, mediaProofUrl, mediaProofHash);
    const okMediaRes = await sendPublicPayment({
      booking_id: bookingId,
      customer_id_number: customerIdNum,
      phone_last4: phoneLast4,
      payment_kind: 'DEPOSIT',
      method: 'PAGO_MOVIL',
      currency: 'VES',
      amount_original: 500,
      reference_number: `REF-MEDIA-${suffix}`,
      proof_r2_key: mediaProofUrl,
      proof_file_hash: mediaProofHash,
      proof_receipt: mediaProofReceipt,
    });
    assert.equal(okMediaRes.status, 201);
    const okMediaJson = (await okMediaRes.json()) as { payment: { id: string } };
    const mediaRow = await pool.query<{ proof_r2_key: string }>(
      `SELECT proof_r2_key FROM "${SCHEMA}".appt_payments WHERE id = $1`,
      [okMediaJson.payment.id]
    );
    assert.equal(mediaRow.rows[0].proof_r2_key, `${SLUG}/proofs/dat08-pago-2.webp`);

    // 3. Validación conjunta obligatoria (sin solo phone4 ni solo cédula) + sin oráculo en 403
    const onlyPhoneRes = await sendPublicPayment({
      booking_id: bookingId,
      phone_last4: phoneLast4,
      payment_kind: 'DEPOSIT',
      method: 'PAGO_MOVIL',
      currency: 'USD',
      amount_original: 10,
      reference_number: `REF-ONLYP-${suffix}`,
    });
    assert.equal(onlyPhoneRes.status, 400);

    const onlyIdRes = await sendPublicPayment({
      booking_id: bookingId,
      customer_id_number: customerIdNum,
      payment_kind: 'DEPOSIT',
      method: 'PAGO_MOVIL',
      currency: 'USD',
      amount_original: 10,
      reference_number: `REF-ONLYID-${suffix}`,
    });
    assert.equal(onlyIdRes.status, 400);

    const wrongIdRes = await sendPublicPayment({
      booking_id: bookingId,
      customer_id_number: '99999999',
      phone_last4: phoneLast4,
      payment_kind: 'DEPOSIT',
      method: 'PAGO_MOVIL',
      currency: 'USD',
      amount_original: 10,
      reference_number: `REF-WID-${suffix}`,
    });
    const wrongPhoneRes = await sendPublicPayment({
      booking_id: bookingId,
      customer_id_number: customerIdNum,
      phone_last4: '0000',
      payment_kind: 'DEPOSIT',
      method: 'PAGO_MOVIL',
      currency: 'USD',
      amount_original: 10,
      reference_number: `REF-WPH-${suffix}`,
    });
    const missingBookingRes = await sendPublicPayment({
      booking_id: crypto.randomUUID(),
      customer_id_number: customerIdNum,
      phone_last4: phoneLast4,
      payment_kind: 'DEPOSIT',
      method: 'PAGO_MOVIL',
      currency: 'USD',
      amount_original: 10,
      reference_number: `REF-MISS-${suffix}`,
    });

    assert.equal(wrongIdRes.status, 403);
    assert.equal(wrongPhoneRes.status, 403);
    assert.equal(missingBookingRes.status, 403);
    const [wrongIdBody, wrongPhoneBody, missingBody] = (await Promise.all([
      wrongIdRes.json(),
      wrongPhoneRes.json(),
      missingBookingRes.json(),
    ])) as Array<{ error: string }>;
    assert.equal(wrongIdBody.error, wrongPhoneBody.error);
    assert.equal(wrongIdBody.error, missingBody.error);

    // 4. proof_r2_key fuera de ${slug}/proofs/ -> 400
    const badProofs = [
      'otro-tenant/proofs/a.webp',
      `${SLUG}/fiscal/factura.pdf`,
      `${SLUG}/proofs/../fiscal/a.pdf`,
      `/api/media/otro-tenant/proofs/a.webp`,
      `https://evil.example/${SLUG}/proofs/a.webp`,
    ];
    for (const badKey of badProofs) {
      const badRes = await sendPublicPayment({
        booking_id: bookingId,
        customer_id_number: customerIdNum,
        phone_last4: phoneLast4,
        payment_kind: 'DEPOSIT',
        method: 'PAGO_MOVIL',
        currency: 'USD',
        amount_original: 10,
        reference_number: `REF-BAD-${suffix}`,
        proof_r2_key: badKey,
      });
      assert.equal(badRes.status, 400, `proof_r2_key inválido "${badKey}" debe retornar 400`);
    }
  } finally {
    if (bookingId) {
      await pool.query(`DELETE FROM "${SCHEMA}".appt_payments WHERE booking_id = $1`, [bookingId]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA}".appt_bookings WHERE id = $1`, [bookingId]).catch(() => {});
    }
    if (resourceId) {
      await pool.query(`DELETE FROM "${SCHEMA}".appt_schedules WHERE resource_id = $1`, [resourceId]).catch(() => {});
    }
    if (serviceId) {
      await pool.query(`DELETE FROM "${SCHEMA}".appt_resource_services WHERE service_id = $1`, [serviceId]).catch(() => {});
    }
    if (resourceId) {
      await pool.query(`DELETE FROM "${SCHEMA}".appt_resources WHERE id = $1`, [resourceId]).catch(() => {});
    }
    if (serviceId) {
      await pool.query(`DELETE FROM "${SCHEMA}".appt_services WHERE id = $1`, [serviceId]).catch(() => {});
    }
    if (specId) {
      await pool.query(`DELETE FROM "${SCHEMA}".appt_specialties WHERE id = $1`, [specId]).catch(() => {});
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
