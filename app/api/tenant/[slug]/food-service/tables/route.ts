import { NextRequest, NextResponse } from 'next/server';
import {
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import { hasPermission } from '@/lib/auth/rbac';
import {
  getZonesAndTables,
  FsZoneInputSchema,
  FsTableInputSchema,
} from '@/lib/plugins/food-service';
import { queryOptionalWithSavepoint, withTenantDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'pos', 'food_service');
    const { tenant, staff, activePlugins } = ctx;
    const isLocalVenezuela = activePlugins.includes('local_venezuela');
    const storeId = await resolveOperationalStoreId(ctx, request.nextUrl.searchParams.get('store_id'));

    const [zones, meta] = await Promise.all([
      getZonesAndTables(tenant.db_schema_name, storeId),
      withTenantDb(tenant.db_schema_name, null, async (client) => {
        const sRes = await client.query(
          `SELECT exchange_rate, secondary_currency, primary_currency FROM settings WHERE key = 'general' LIMIT 1`
        );
        let rate = Number(sRes.rows[0]?.exchange_rate || 0);
        if (!rate || rate <= 0) {
          const hRes = await queryOptionalWithSavepoint<{ rate_ves_usd: unknown }>(
            client,
            'sp_fs_rate_history',
            `SELECT rate_ves_usd FROM exchange_rate_history ORDER BY date_rate DESC LIMIT 1`
          );
          rate = Number(hRes?.rows[0]?.rate_ves_usd || 0);
        }
        const pmRes = await client.query(
          `SELECT code, name, currency FROM payment_methods WHERE is_active = true ORDER BY name ASC`
        );
        let pagoMovilConfig: Record<string, unknown> | null = null;
        const pmSettingsRes = await queryOptionalWithSavepoint<{
          value?: { pago_movil?: Record<string, unknown> } | Record<string, unknown>;
        }>(
          client,
          'sp_fs_pago_movil_cfg',
          `SELECT value FROM settings WHERE key IN ('payment_methods', 'pago_movil') LIMIT 1`
        );
        const rawVal = pmSettingsRes?.rows[0]?.value;
        if (rawVal) {
          pagoMovilConfig =
            'pago_movil' in rawVal && rawVal.pago_movil
              ? (rawVal.pago_movil as Record<string, unknown>)
              : (rawVal as Record<string, unknown>);
        }
        return {
          exchange_rate: rate > 0 ? rate : 0,
          primary_currency: sRes.rows[0]?.primary_currency || 'USD',
          secondary_currency: sRes.rows[0]?.secondary_currency || (isLocalVenezuela ? 'VES' : null),
          payment_methods: pmRes.rows.map((r) => ({
            ...r,
            config: r.code === 'PAGO_MOVIL' ? pagoMovilConfig : undefined,
          })),
        };
      }),
    ]);

    const canManageTables = hasPermission(staff.role, 'settings', staff.custom_permissions);
    const canValidatePayments = staff.role !== 'WAITER';

    return NextResponse.json({
      success: true,
      zones,
      can_manage_tables: canManageTables,
      can_validate_payments: canValidatePayments,
      staff_role: staff.role,
      exchange_rate: meta.exchange_rate,
      primary_currency: meta.primary_currency,
      secondary_currency: meta.secondary_currency,
      payment_methods: meta.payment_methods,
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error fetching food service tables:', error);
    return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'settings', 'food_service');
    const { tenant } = ctx;
    const body = await request.json();
    const rawRequestedStoreId =
      body?.store_id || body?.data?.store_id || request.nextUrl.searchParams.get('store_id') || null;
    const resolvedStoreId = await resolveOperationalStoreId(ctx, rawRequestedStoreId);

    if (body.type === 'zone') {
      const parsed = FsZoneInputSchema.safeParse(body.data);
      if (!parsed.success) {
        return NextResponse.json({ error: 'Datos de zona inválidos', details: parsed.error.flatten() }, { status: 400 });
      }

      const zone = await withTenantDb(tenant.db_schema_name, ctx.staffProfileId, async (client) => {
        let storeId = resolvedStoreId;
        if (!storeId) {
          const defRes = await client.query(
            `SELECT id FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`
          );
          storeId = defRes.rows[0]?.id || null;
        }
        if (!storeId) {
          throw new TenantAuthError('No existe una sucursal activa para crear la zona.', 400);
        }
        const res = await client.query(
          `INSERT INTO fs_zones (store_id, name, sort_order, is_active) VALUES ($1, $2, $3, $4) RETURNING *`,
          [storeId, parsed.data.name, parsed.data.sort_order, parsed.data.is_active]
        );
        return res.rows[0];
      });

      return NextResponse.json({ success: true, zone });
    }

    // Creación de Mesa (P-05: hereda store_id de su zona o de la sucursal operativa)
    const parsedTable = FsTableInputSchema.safeParse(body.data || body);
    if (!parsedTable.success) {
      return NextResponse.json({ error: 'Datos de mesa inválidos', details: parsedTable.error.flatten() }, { status: 400 });
    }

    const table = await withTenantDb(tenant.db_schema_name, ctx.staffProfileId, async (client) => {
      const scope = await resolveAccessibleStoreScope(ctx, undefined, { client });
      let storeId = resolvedStoreId;
      if (parsedTable.data.zone_id) {
        const zRes = await client.query(`SELECT store_id FROM fs_zones WHERE id = $1 LIMIT 1`, [
          parsedTable.data.zone_id,
        ]);
        if ((zRes.rowCount || 0) === 0) {
          throw new TenantAuthError('La zona seleccionada no existe.', 404);
        }
        assertStoreInScope(scope, zRes.rows[0].store_id, 'zona de salón', {
          allowNullForGlobalOnly: true,
        });
        if (
          rawRequestedStoreId &&
          rawRequestedStoreId !== 'ALL' &&
          zRes.rows[0].store_id &&
          zRes.rows[0].store_id !== resolvedStoreId
        ) {
          throw new TenantAuthError('La zona seleccionada pertenece a otra sucursal.', 403);
        }
        if (zRes.rows[0].store_id) {
          storeId = zRes.rows[0].store_id;
        }
      }
      if (!storeId) {
        const defRes = await client.query(
          `SELECT id FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`
        );
        storeId = defRes.rows[0]?.id || null;
      }
      if (!storeId) {
        throw new TenantAuthError('No existe una sucursal activa para crear la mesa.', 400);
      }

      const res = await client.query(
        `INSERT INTO fs_tables (store_id, zone_id, label, seats, status, is_active)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [
          storeId,
          parsedTable.data.zone_id || null,
          parsedTable.data.label,
          parsedTable.data.seats,
          parsedTable.data.status,
          parsedTable.data.is_active,
        ]
      );
      return res.rows[0];
    });

    return NextResponse.json({ success: true, table });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error creating food service table/zone:', error);
    return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'settings', 'food_service');
    const { tenant } = ctx;
    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type') || 'table';
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'ID requerido' }, { status: 400 });
    }
    assertValidUuid(id, type === 'zone' ? 'ID de zona' : 'ID de mesa');

    if (type === 'zone') {
      await withTenantDb(tenant.db_schema_name, null, async (client) => {
        const scope = await resolveAccessibleStoreScope(ctx, undefined, { client });
        const zRes = await client.query<{ store_id: string | null }>(
          `SELECT store_id FROM fs_zones WHERE id = $1 LIMIT 1 FOR UPDATE`,
          [id]
        );
        if ((zRes.rowCount || 0) === 0) {
          throw new TenantAuthError('Zona no encontrada', 404);
        }
        assertStoreInScope(scope, zRes.rows[0].store_id, 'zona de salón', {
          allowNullForGlobalOnly: true,
        });
        const busy = await client.query(
          `SELECT COUNT(*) FROM fs_tables WHERE zone_id = $1 AND is_active = true AND status != 'FREE'`,
          [id]
        );
        if (Number(busy.rows[0].count) > 0) {
          throw new TenantAuthError('No se puede eliminar una zona con mesas ocupadas o pendientes.', 400);
        }
        await client.query(`UPDATE fs_tables SET is_active = false WHERE zone_id = $1`, [id]);
        await client.query(`UPDATE fs_zones SET is_active = false WHERE id = $1`, [id]);
      });
      return NextResponse.json({ success: true });
    }

    await withTenantDb(tenant.db_schema_name, null, async (client) => {
      const scope = await resolveAccessibleStoreScope(ctx, undefined, { client });
      const check = await client.query<{ status: string; store_id: string | null }>(
        `SELECT t.status, COALESCE(t.store_id, z.store_id) AS store_id
         FROM fs_tables t
         LEFT JOIN fs_zones z ON z.id = t.zone_id
         WHERE t.id = $1
         LIMIT 1 FOR UPDATE`,
        [id]
      );
      if ((check.rowCount || 0) === 0) {
        throw new TenantAuthError('Mesa no encontrada', 404);
      }
      assertStoreInScope(scope, check.rows[0].store_id, 'mesa', {
        allowNullForGlobalOnly: true,
      });
      if (check.rows[0].status !== 'FREE') {
        throw new TenantAuthError('Solo se pueden eliminar mesas en estado LIBRE.', 400);
      }
      await client.query(`UPDATE fs_tables SET is_active = false WHERE id = $1`, [id]);
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error deleting food service table/zone:', error);
    return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
  }
}
