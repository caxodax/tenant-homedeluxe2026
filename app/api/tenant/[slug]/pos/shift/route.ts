import { NextRequest, NextResponse } from 'next/server';
import type { PoolClient } from 'pg';
import { pool, withTenantDb } from '@/lib/db';
import { requireTenantStaffApi, resolveOperationalStoreId, TenantAuthError } from '@/lib/auth/tenant-guard';
import { fetchTenantPaymentMethods, writeTenantAuditLog } from '@/lib/payment-methods';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const openShiftSchema = z.object({
  register_code: z.string().trim().default('POS-01'),
  opening_balance_primary: z.coerce.number().min(0, 'El fondo inicial debe ser >= 0').max(1000000),
});

const closeShiftSchema = z.object({
  shift_id: z.string().uuid('ID de turno inválido'),
  actual_by_method: z.record(z.string(), z.coerce.number().min(0)),
  cashier_notes: z.string().max(500).optional(),
});

async function getActivePlugins(tenantId: string): Promise<string[]> {
  const res = await pool.query(
    `SELECT plugin_id FROM platform.tenant_plugins WHERE tenant_id = $1 AND is_active = true`,
    [tenantId]
  );
  return res.rows.map((r: { plugin_id: string }) => r.plugin_id);
}

async function computeShiftExpected(
  client: PoolClient,
  shift: { id: string; register_id?: string; opened_at: string; opening_balance_primary: string | number; store_id?: string | null },
  activePlugins: string[]
) {
  const [methods, setRes, otherOpenRes] = await Promise.all([
    fetchTenantPaymentMethods(client, {
      activePlugins,
      onlyActive: true,
      channel: 'pos',
    }),
    client.query(
      `SELECT COALESCE(NULLIF(primary_currency, ''), 'USD') AS primary_currency,
              COALESCE(NULLIF(secondary_currency, ''), 'VES') AS secondary_currency,
              COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate
       FROM settings WHERE key = 'general' LIMIT 1`
    ),
    shift.store_id
      ? client.query(
          `SELECT COUNT(*)::int AS cnt
           FROM cash_shifts cs
           JOIN cash_registers cr ON cr.id = cs.register_id
           WHERE cs.status = 'OPEN' AND cr.store_id = $1 AND cs.id != $2`,
          [shift.store_id, shift.id]
        )
      : Promise.resolve({ rows: [{ cnt: 0 }] }),
  ]);

  const primaryCurrency = String(setRes.rows[0]?.primary_currency || 'USD').toUpperCase();
  const secondaryCurrency = String(setRes.rows[0]?.secondary_currency || 'VES').toUpperCase();
  const fallbackRate = Math.max(Number(setRes.rows[0]?.exchange_rate || 1), 0.0001);
  const hasConcurrentShiftInStore = Number(otherOpenRes.rows[0]?.cnt || 0) > 0;

  const methodCurrencyMap = new Map<string, string>();
  const expectedByMethod: Record<string, number> = {};
  for (const m of methods) {
    expectedByMethod[m.code] = 0;
    const rawCur = String(m.currency || primaryCurrency).toUpperCase();
    methodCurrencyMap.set(m.code, rawCur === 'LOCAL' ? secondaryCurrency : rawCur);
  }

  // DB-09: Aislar estrictamente al turno actual (o fallback a ventas POS sin shift_id solo cuando hay 1 sola caja abierta en sede),
  // excluyendo siempre pedidos web (PICKUP/DELIVERY sin is_offline_sale) y evitando doble conteo entre cajas concurrentes.
  const params: unknown[] = [shift.id, shift.opened_at];
  let storeClause = '';
  if (shift.store_id) {
    params.push(shift.store_id);
    storeClause = `AND o.store_id = $${params.length}`;
  }

  const unlinkedPosFallback = hasConcurrentShiftInStore
    ? 'false'
    : `(o.shift_id IS NULL AND o.created_at >= $2 AND (o.delivery_type = 'POS_DESK' OR o.is_offline_sale = true) ${storeClause})`;

  const payRowsRes = await client.query(
    `SELECT
       o.id AS order_id,
       py.method,
       py.amount,
       py.currency,
       py.exchange_rate,
       o.exchange_rate_applied
     FROM payments py
     JOIN orders o ON o.id = py.order_id
     WHERE o.status != 'CANCELLED'
       AND py.status != 'REJECTED'
       AND (o.shift_id = $1 OR ${unlinkedPosFallback})`,
    params
  );

  const distinctOrders = new Set<string>();
  let totalCollectedPrimary = 0;

  for (const row of payRowsRes.rows) {
    const method = String(row.method);
    const amount = Number(parseFloat(row.amount || '0').toFixed(2));
    if (amount <= 0) continue;

    distinctOrders.add(String(row.order_id));
    expectedByMethod[method] = Number(((expectedByMethod[method] || 0) + amount).toFixed(2));

    const configuredMethodCur = methodCurrencyMap.get(method);
    const rowCur = String(row.currency || configuredMethodCur || primaryCurrency).toUpperCase();
    const isSecondaryTender =
      rowCur !== primaryCurrency ||
      configuredMethodCur === secondaryCurrency ||
      method === 'PAGO_MOVIL' ||
      method === 'CASH_LOCAL';

    if (isSecondaryTender) {
      const pyRate = Number(row.exchange_rate || 0);
      const ordRate = Number(row.exchange_rate_applied || 0);
      const effectiveRate = pyRate > 1 ? pyRate : ordRate > 1 ? ordRate : pyRate > 0 ? pyRate : fallbackRate;
      totalCollectedPrimary += effectiveRate > 0 ? amount / effectiveRate : amount;
    } else {
      totalCollectedPrimary += amount;
    }
  }

  const openingPrimary = Number(parseFloat(String(shift.opening_balance_primary || '0')).toFixed(2));
  const primaryCashMethod =
    methods.find((m) => m.code.startsWith('CASH') && methodCurrencyMap.get(m.code) === primaryCurrency)?.code ||
    'CASH_USD';
  if (Object.prototype.hasOwnProperty.call(expectedByMethod, primaryCashMethod) || openingPrimary > 0) {
    expectedByMethod[primaryCashMethod] = Number(
      ((expectedByMethod[primaryCashMethod] || 0) + openingPrimary).toFixed(2)
    );
  }

  return {
    expectedByMethod,
    methods: methods.map((m) => ({ code: m.code, name: m.name, currency: m.currency })),
    salesCount: distinctOrders.size,
    totalCollectedPrimary: Number(totalCollectedPrimary.toFixed(2)),
    openingPrimary,
    primaryCurrency,
    secondaryCurrency,
  };
}

function handleError(err: unknown) {
  if (err instanceof TenantAuthError) {
    return NextResponse.json({ error: err.message }, { status: err.statusCode });
  }
  console.error('POS Shift API error:', err);
  return NextResponse.json(
    { error: err instanceof Error ? err.message : 'Error en operación de caja' },
    { status: 400 }
  );
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'pos');
    const { tenant } = ctx;
    const storeId = await resolveOperationalStoreId(ctx, request.nextUrl.searchParams.get('store_id'));
    const activePlugins = await getActivePlugins(tenant.id);

    const payload = await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const [regRes, openRes, historyRes] = await Promise.all([
        client.query(
          `SELECT id, name, code, store_id FROM cash_registers WHERE is_active = true ${storeId ? 'AND store_id = $1' : ''} ORDER BY code ASC`,
          storeId ? [storeId] : []
        ),
        client.query(
          `SELECT cs.*, cr.name AS register_name, cr.code AS register_code, cr.store_id
           FROM cash_shifts cs
           JOIN cash_registers cr ON cr.id = cs.register_id
           WHERE cs.status = 'OPEN' ${storeId ? 'AND cr.store_id = $1' : ''}
           ORDER BY cs.opened_at DESC
           LIMIT 1`,
          storeId ? [storeId] : []
        ),
        client.query(
          `SELECT cs.*, cr.name AS register_name, cr.code AS register_code, cr.store_id
           FROM cash_shifts cs
           JOIN cash_registers cr ON cr.id = cs.register_id
           ${storeId ? 'WHERE cr.store_id = $1' : ''}
           ORDER BY cs.opened_at DESC
           LIMIT 12`,
          storeId ? [storeId] : []
        ),
      ]);

      const activeShift = openRes.rows[0] || null;
      let shiftSummary = null;
      if (activeShift) {
        shiftSummary = await computeShiftExpected(client, activeShift, activePlugins);
      }

      return {
        registers: regRes.rows,
        active_shift: activeShift,
        active_summary: shiftSummary,
        recent_shifts: historyRes.rows,
      };
    });

    return NextResponse.json(payload);
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'pos');
    const { tenant, staff } = ctx;

    const body = await request.json();
    const storeId = await resolveOperationalStoreId(ctx, typeof body?.store_id === 'string' ? body.store_id : null);
    const parsed = openShiftSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos' },
        { status: 400 }
      );
    }

    const activePlugins = await getActivePlugins(tenant.id);

    const opened = await withTenantDb(tenant.db_schema_name, staff.id, async (client) => {
      const regRes = await client.query(
        `SELECT id, name, code, store_id FROM cash_registers WHERE code = $1 AND is_active = true ${storeId ? 'AND store_id = $2' : ''} LIMIT 1`,
        storeId ? [parsed.data.register_code, storeId] : [parsed.data.register_code]
      );
      let register = regRes.rows[0];
      if (!register) {
        const fallbackReg = await client.query(
          `SELECT id, name, code, store_id FROM cash_registers WHERE is_active = true ${storeId ? 'AND store_id = $1' : ''} ORDER BY created_at ASC LIMIT 1`,
          storeId ? [storeId] : []
        );
        register = fallbackReg.rows[0];
      }
      if (!register) {
        throw new Error('No hay cajas registradoras activas configuradas');
      }

      const existingOpen = await client.query(
        `SELECT id FROM cash_shifts WHERE register_id = $1 AND status = 'OPEN' LIMIT 1`,
        [register.id]
      );
      if ((existingOpen.rowCount || 0) > 0) {
        throw new Error(`La caja ${register.code} ya tiene un turno abierto.`);
      }

      // Resolver UUID válido en staff_profiles (cash_shifts.cashier_id NOT NULL FK)
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(staff.id);
      let cashierUuid: string | null = null;
      if (isUuid) {
        const chk = await client.query(`SELECT id FROM staff_profiles WHERE id = $1 LIMIT 1`, [staff.id]);
        if ((chk.rowCount || 0) > 0) cashierUuid = staff.id;
      }
      if (!cashierUuid) {
        const ownerRes = await client.query(
          `SELECT id FROM staff_profiles WHERE is_active = true ORDER BY CASE WHEN role='OWNER' THEN 1 ELSE 2 END, created_at ASC LIMIT 1`
        );
        cashierUuid = ownerRes.rows[0]?.id || null;
      }
      if (!cashierUuid) {
        throw new Error('No se encontró un perfil de staff válido para abrir el turno');
      }

      const ins = await client.query(
        `INSERT INTO cash_shifts (
           register_id, cashier_id, cashier_name, status, opening_balance_primary
         ) VALUES ($1, $2, $3, 'OPEN', $4)
         RETURNING *`,
        [register.id, cashierUuid, staff.full_name, parsed.data.opening_balance_primary]
      );

      const newShift = { ...ins.rows[0], register_name: register.name, register_code: register.code, store_id: register.store_id };

      await writeTenantAuditLog(client, {
        actorId: ctx.staffProfileId,
        actorName: staff.full_name,
        actorRole: staff.role,
        action: 'POS_SHIFT_OPENED',
        entity: 'cash_shift',
        entityId: newShift.id,
        newData: {
          register_code: register.code,
          opening_balance_primary: parsed.data.opening_balance_primary,
        },
      });

      const summary = await computeShiftExpected(client, newShift, activePlugins);
      return { active_shift: newShift, active_summary: summary };
    });

    return NextResponse.json({ success: true, ...opened }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'pos');
    const { tenant, staff } = ctx;
    const storeId = await resolveOperationalStoreId(ctx);

    const body = await request.json();
    const parsed = closeShiftSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos para cierre de caja' },
        { status: 400 }
      );
    }

    const activePlugins = await getActivePlugins(tenant.id);

    const closeResult = await withTenantDb(tenant.db_schema_name, staff.id, async (client) => {
      const shiftRes = await client.query(
        `SELECT cs.*, cr.store_id
         FROM cash_shifts cs
         JOIN cash_registers cr ON cr.id = cs.register_id
         WHERE cs.id = $1 AND cs.status = 'OPEN' ${storeId ? 'AND cr.store_id = $2' : ''}
         LIMIT 1`,
        storeId ? [parsed.data.shift_id, storeId] : [parsed.data.shift_id]
      );
      if ((shiftRes.rowCount || 0) === 0) {
        throw new Error('Turno de caja no encontrado o ya fue cerrado.');
      }
      const shift = shiftRes.rows[0];
      const computed = await computeShiftExpected(client, shift, activePlugins);

      // Asegurar simetría exacta de claves entre expected_by_method y actual_by_method
      const expectedAligned: Record<string, number> = { ...computed.expectedByMethod };
      const actualAligned: Record<string, number> = {};
      const allKeys = new Set([
        ...Object.keys(expectedAligned),
        ...Object.keys(parsed.data.actual_by_method),
      ]);

      for (const k of allKeys) {
        expectedAligned[k] = Number((expectedAligned[k] || 0).toFixed(2));
        actualAligned[k] = Number((parsed.data.actual_by_method[k] ?? 0).toFixed(2));
      }

      const rpcRes = await client.query(
        `SELECT platform.rpc_core_close_pos_shift($1::text, $2::uuid, $3::jsonb, $4::jsonb, $5::text) AS res`,
        [
          tenant.db_schema_name,
          parsed.data.shift_id,
          JSON.stringify(expectedAligned),
          JSON.stringify(actualAligned),
          parsed.data.cashier_notes || null,
        ]
      );

      await writeTenantAuditLog(client, {
        actorId: ctx.staffProfileId,
        actorName: staff.full_name,
        actorRole: staff.role,
        action: 'POS_SHIFT_CLOSED',
        entity: 'cash_shift',
        entityId: parsed.data.shift_id,
        newData: {
          expected_by_method: expectedAligned,
          actual_by_method: actualAligned,
          discrepancy_by_method: rpcRes.rows[0]?.res?.discrepancy_by_method,
        },
      });

      return rpcRes.rows[0]?.res;
    });

    return NextResponse.json({ success: true, result: closeResult });
  } catch (err) {
    return handleError(err);
  }
}
