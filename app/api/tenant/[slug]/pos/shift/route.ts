import { NextRequest, NextResponse } from 'next/server';
import type { PoolClient } from 'pg';
import { withTenantDb } from '@/lib/db';
import { requireTenantStaffApi, resolveOperationalStoreId, TenantAuthError } from '@/lib/auth/tenant-guard';
import { fetchTenantPaymentMethods, writeTenantAuditLog } from '@/lib/payment-methods';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import {
  convertCurrencyAmount,
  fetchLatestCrossRates,
  resolveCashMethodCurrency,
  resolveTenantSecondaryCurrency,
} from '@/lib/currency';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const openShiftSchema = z.object({
  register_code: z.string().trim().default('POS-01'),
  opening_balance_primary: z.coerce.number().min(0, 'El fondo inicial debe ser >= 0').max(1000000),
  opening_balance_secondary: z.coerce
    .number()
    .min(0, 'El fondo secundario debe ser >= 0')
    .max(1000000000)
    .default(0),
});

const closeShiftSchema = z.object({
  shift_id: z.string().uuid('ID de turno inválido'),
  actual_by_method: z.record(z.string(), z.coerce.number().min(0)),
  cashier_notes: z.string().max(500).optional(),
});

async function loadShiftSummary(
  client: PoolClient,
  schemaName: string,
  shiftId: string,
  activePlugins: string[]
) {
  const rpcRes = await client.query(
    `SELECT platform.rpc_core_compute_shift_expected($1::text, $2::uuid) AS res`,
    [schemaName, shiftId]
  );
  const rawMethods = await fetchTenantPaymentMethods(client, {
    activePlugins,
    onlyActive: true,
    channel: 'pos',
  });

  const summary = rpcRes.rows[0]?.res || {};
  const expectedByMethod: Record<string, number> = summary.expectedByMethod || {};
  const primaryCurrency = String(summary.primaryCurrency || 'USD').toUpperCase();
  const secondaryCurrency = resolveTenantSecondaryCurrency(
    summary.secondaryCurrency,
    primaryCurrency,
    activePlugins.includes('local_venezuela')
  );

  const methods = rawMethods.map((m) => ({
    code: m.code,
    name: m.name,
    currency: resolveCashMethodCurrency(m.code, primaryCurrency, secondaryCurrency, m.currency),
  }));
  const seen = new Set(methods.map((m) => m.code));
  for (const k of Object.keys(expectedByMethod)) {
    if (!seen.has(k)) {
      methods.push({
        code: k,
        name: k === 'CASH_LOCAL' ? `Efectivo ${secondaryCurrency}` : k === 'CASH_EUR' ? 'Efectivo Euros (€)' : k,
        currency: resolveCashMethodCurrency(k, primaryCurrency, secondaryCurrency),
      });
    }
  }

  return {
    expectedByMethod,
    methods,
    salesCount: Number(summary.salesCount || 0),
    totalCollectedPrimary: Number(summary.totalCollectedPrimary || 0),
    openingPrimary: Number(summary.openingPrimary || 0),
    openingSecondary: Number(summary.openingSecondary || 0),
    primaryCurrency,
    secondaryCurrency,
  };
}

function handleError(err: unknown) {
  if (err instanceof TenantAuthError) {
    return NextResponse.json({ error: err.message }, { status: err.statusCode });
  }
  const pgCode = (err as { code?: string } | null)?.code;
  if (pgCode === '23505') {
    return NextResponse.json(
      { error: 'La caja ya tiene un turno abierto.' },
      { status: 409 }
    );
  }
  return safeApiErrorResponse(err, 'Error en operación de caja', {
    defaultStatus: 400,
    logLabel: '[pos/shift]',
  });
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
    const activePlugins = [...ctx.activePlugins];

    const payload = await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const regRes = await client.query(
        `SELECT id, name, code, store_id FROM cash_registers WHERE is_active = true ${storeId ? 'AND store_id = $1' : ''} ORDER BY code ASC`,
        storeId ? [storeId] : []
      );
      const openRes = await client.query(
        `SELECT cs.*, cr.name AS register_name, cr.code AS register_code, cr.store_id
         FROM cash_shifts cs
         JOIN cash_registers cr ON cr.id = cs.register_id
         WHERE cs.status = 'OPEN' ${storeId ? 'AND cr.store_id = $1' : ''}
         ORDER BY cs.opened_at DESC
         LIMIT 1`,
        storeId ? [storeId] : []
      );
      const historyRes = await client.query(
        `SELECT cs.*, cr.name AS register_name, cr.code AS register_code, cr.store_id
         FROM cash_shifts cs
         JOIN cash_registers cr ON cr.id = cs.register_id
         ${storeId ? 'WHERE cr.store_id = $1' : ''}
         ORDER BY cs.opened_at DESC
         LIMIT 12`,
        storeId ? [storeId] : []
      );
      const posSettingsRes = await client.query(
        `SELECT
           (value->'pos'->>'max_drawer_cash_alert_primary')::numeric AS max_drawer_cash_alert_primary,
           (value->'pos'->>'max_cash_out_no_approval_primary')::numeric AS max_cash_out_no_approval_primary
         FROM settings WHERE key = 'general' LIMIT 1`
      );

      const activeShift = openRes.rows[0] || null;
      let shiftSummary = null;
      let shiftMovements: unknown[] = [];
      if (activeShift) {
        shiftSummary = await loadShiftSummary(client, tenant.db_schema_name, activeShift.id, activePlugins);
        const movRes = await client.query(
          `SELECT * FROM cash_shift_movements WHERE shift_id = $1 ORDER BY created_at DESC LIMIT 50`,
          [activeShift.id]
        );
        shiftMovements = movRes.rows;
      }

      const rawAlert = posSettingsRes.rows[0]?.max_drawer_cash_alert_primary;
      const rawMaxNoApp = posSettingsRes.rows[0]?.max_cash_out_no_approval_primary;

      return {
        registers: regRes.rows,
        active_shift: activeShift,
        active_summary: shiftSummary,
        shift_movements: shiftMovements,
        drawer_alert_threshold_primary: rawAlert !== null && rawAlert !== undefined ? Number(rawAlert) : null,
        max_cash_out_no_approval_primary:
          rawMaxNoApp !== null && rawMaxNoApp !== undefined ? Number(rawMaxNoApp) : 50,
        recent_shifts: historyRes.rows,
        operator: {
          full_name: ctx.staff.full_name,
          role: ctx.staff.role,
        },
      };
    });

    return NextResponse.json(payload, {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    });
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

    const activePlugins = [...ctx.activePlugins];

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
        throw new TenantAuthError('No hay cajas registradoras activas configuradas', 400);
      }

      const existingOpen = await client.query(
        `SELECT id FROM cash_shifts WHERE register_id = $1 AND status = 'OPEN' LIMIT 1`,
        [register.id]
      );
      if ((existingOpen.rowCount || 0) > 0) {
        throw new TenantAuthError(`La caja ${register.code} ya tiene un turno abierto.`, 409);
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
        throw new TenantAuthError('No se encontró un perfil de staff válido para abrir el turno', 400);
      }

      const ins = await client.query(
        `INSERT INTO cash_shifts (
           register_id, cashier_id, cashier_name, status, opening_balance_primary, opening_balance_secondary
         ) VALUES ($1, $2, $3, 'OPEN', $4, $5)
         RETURNING *`,
        [
          register.id,
          cashierUuid,
          staff.full_name,
          parsed.data.opening_balance_primary,
          parsed.data.opening_balance_secondary,
        ]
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
          opening_balance_secondary: parsed.data.opening_balance_secondary,
        },
      });

      const summary = await loadShiftSummary(client, tenant.db_schema_name, newShift.id, activePlugins);
      return { active_shift: newShift, active_summary: summary, shift_movements: [] };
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

    const body = await request.json();
    const parsed = closeShiftSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos para cierre de caja' },
        { status: 400 }
      );
    }

    const activePlugins = [...ctx.activePlugins];

    const closeResult = await withTenantDb(tenant.db_schema_name, staff.id, async (client) => {
      const shiftRes = await client.query(
        `SELECT cs.*, cr.store_id
         FROM cash_shifts cs
         JOIN cash_registers cr ON cr.id = cs.register_id
         WHERE cs.id = $1 AND cs.status = 'OPEN'
         LIMIT 1
         FOR UPDATE OF cs`,
        [parsed.data.shift_id]
      );
      if ((shiftRes.rowCount || 0) === 0) {
        throw new TenantAuthError('Turno de caja no encontrado o ya fue cerrado.', 404);
      }
      const shift = shiftRes.rows[0];
      await resolveOperationalStoreId(ctx, shift.store_id, { client });
      const computed = await loadShiftSummary(client, tenant.db_schema_name, shift.id, activePlugins);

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

      const cashEntries = Object.entries(actualAligned).filter(
        ([method, amt]) => method.startsWith('CASH') && amt > 0
      );
      const vaultTransfers: unknown[] = [];
      if (cashEntries.length > 0) {
        const rateRes = await client.query(
          `SELECT COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate FROM settings WHERE key = 'general' LIMIT 1`
        );
        const storeRes = await client.query(`SELECT name FROM stores WHERE id = $1 LIMIT 1`, [shift.store_id]);
        const rate = Math.max(Number(rateRes.rows[0]?.exchange_rate || 1), 0.0001);
        const crossRates = activePlugins.includes('local_venezuela') ? await fetchLatestCrossRates(client) : null;
        const methodCurByCode = new Map(computed.methods.map((m) => [m.code, m.currency]));
        const storeName = String(storeRes.rows[0]?.name || 'Sede');

        for (const [method, amount] of cashEntries) {
          const cur = resolveCashMethodCurrency(
            method,
            computed.primaryCurrency,
            computed.secondaryCurrency,
            methodCurByCode.get(method)
          );
          const amtOrig = Number(amount.toFixed(2));
          const amtPri = convertCurrencyAmount({
            amount: amtOrig,
            fromCurrency: cur,
            toCurrency: computed.primaryCurrency,
            primaryCurrency: computed.primaryCurrency,
            secondaryCurrency: computed.secondaryCurrency,
            exchangeRate: rate,
            rateVesUsd: crossRates?.rateVesUsd,
            rateEurUsd: crossRates?.rateEurUsd,
          });

          const findVaultSql = `SELECT id FROM cxp_payment_accounts
             WHERE store_id = $1 AND account_scope = 'STORE_SAFE_VAULT' AND is_active = true
               AND upper(COALESCE(currency, $2)) = $2
             ORDER BY is_default DESC, created_at ASC LIMIT 1`;
          const existingVault = await client.query(findVaultSql, [shift.store_id, cur]);
          let vaultId = existingVault.rows[0]?.id;
          if (!vaultId) {
            const hasDefRes = await client.query(
              `SELECT 1 FROM cxp_payment_accounts
               WHERE store_id = $1 AND account_scope = 'STORE_SAFE_VAULT' AND is_default = true LIMIT 1`,
              [shift.store_id]
            );
            const insVault = await client.query(
              `INSERT INTO cxp_payment_accounts (
                 name, type, store_id, account_scope, currency, track_running_balance, is_default
               ) VALUES ($1, 'CASH', $2, 'STORE_SAFE_VAULT', $3, true, $4)
               ON CONFLICT DO NOTHING
               RETURNING id`,
              [`Bóveda Efectivo ${cur} — ${storeName}`, shift.store_id, cur, hasDefRes.rowCount === 0]
            );
            vaultId = insVault.rows[0]?.id;
            if (!vaultId) {
              const retryVault = await client.query(findVaultSql, [shift.store_id, cur]);
              vaultId = retryVault.rows[0]?.id;
            }
            if (!vaultId) {
              const nonDefVault = await client.query(
                `INSERT INTO cxp_payment_accounts (
                   name, type, store_id, account_scope, currency, track_running_balance, is_default
                 ) VALUES ($1, 'CASH', $2, 'STORE_SAFE_VAULT', $3, true, false)
                 RETURNING id`,
                [`Bóveda Efectivo ${cur} — ${storeName}`, shift.store_id, cur]
              );
              vaultId = nonDefVault.rows[0].id;
            }
          }

          const txRes = await client.query(
            `SELECT platform.rpc_treasury_create_internal_transfer($1::text, $2::jsonb, $3::uuid) AS res`,
            [
              tenant.db_schema_name,
              JSON.stringify({
                transfer_kind: 'SHIFT_TO_VAULT',
                source_store_id: shift.store_id,
                destination_store_id: shift.store_id,
                source_shift_id: parsed.data.shift_id,
                destination_account_id: vaultId,
                sent_currency: cur,
                received_currency: cur,
                sent_amount_original: amtOrig,
                sent_amount_primary: amtPri,
                exchange_rate_applied: rate,
                notes: `Remesa cierre de turno POS (${method})`,
              }),
              ctx.staffProfileId,
            ]
          );
          if (txRes.rows[0]?.res) vaultTransfers.push(txRes.rows[0].res);
        }
      }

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
          vault_transfers: vaultTransfers,
        },
      });

      return { close: rpcRes.rows[0]?.res, vault_transfers: vaultTransfers };
    });

    return NextResponse.json({
      success: true,
      result: closeResult.close,
      vault_transfers: closeResult.vault_transfers,
    });
  } catch (err) {
    return handleError(err);
  }
}
