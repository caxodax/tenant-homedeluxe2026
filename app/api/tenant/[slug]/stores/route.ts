import { NextRequest, NextResponse } from 'next/server';
import { pool, withTenantDb } from '@/lib/db';
import {
  assertGlobalStoreAccess,
  assertTenantPlanQuota,
  getStaffAllowedStoreIds,
  isGlobalStoreAccess,
  requireTenantStaffApi,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { invalidateTenantCache } from '@/lib/tenant';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const STORE_TYPES = ['STORE', 'WAREHOUSE_HUB', 'DARK_STORE'] as const;

const createStoreSchema = z.object({
  name: z.string().trim().min(2, 'El nombre de la sede es requerido').max(120),
  code: z
    .string()
    .trim()
    .min(2)
    .max(20)
    .transform((v) => v.toUpperCase().replace(/[^A-Z0-9_-]/g, '')),
  address: z.string().trim().min(4, 'La dirección es requerida').max(300),
  phone: z.string().trim().max(40).optional().nullable(),
  whatsapp_number: z.string().trim().max(40).optional().nullable(),
  tax_id: z.string().trim().max(40).optional().nullable(),
  schedule: z.record(z.string(), z.unknown()).optional(),
  store_type: z.enum(STORE_TYPES).optional().default('STORE'),
  is_public_pickup: z.boolean().optional(),
  parent_store_id: z.string().uuid('Sede matriz inválida').optional().nullable(),
  resupply_from_store_id: z.string().uuid('Sede de reabastecimiento inválida').optional().nullable(),
  timezone: z.string().trim().min(3).max(60).optional().default('America/Caracas'),
});

const patchStoreSchema = z.object({
  id: z.string().uuid('ID de sede inválido'),
  name: z.string().trim().min(2).max(120).optional(),
  address: z.string().trim().min(4).max(300).optional(),
  phone: z.string().trim().max(40).optional().nullable(),
  whatsapp_number: z.string().trim().max(40).optional().nullable(),
  tax_id: z.string().trim().max(40).optional().nullable(),
  schedule: z.record(z.string(), z.unknown()).optional(),
  is_active: z.boolean().optional(),
  is_default: z.boolean().optional(),
  store_type: z.enum(STORE_TYPES).optional(),
  is_public_pickup: z.boolean().optional(),
  parent_store_id: z.string().uuid('Sede matriz inválida').optional().nullable(),
  resupply_from_store_id: z.string().uuid('Sede de reabastecimiento inválida').optional().nullable(),
  timezone: z.string().trim().min(3).max(60).optional(),
});

async function assertStoreRefsExist(
  client: import('pg').PoolClient,
  refs: Array<string | null | undefined>,
  selfId?: string
): Promise<void> {
  const uniqueRefs = Array.from(new Set(refs.filter((v): v is string => Boolean(v))));
  if (selfId && uniqueRefs.includes(selfId)) {
    throw new TenantAuthError('Una sede no puede referenciarse a sí misma como matriz o origen de reabastecimiento', 400);
  }
  if (uniqueRefs.length === 0) return;
  const res = await client.query(`SELECT id FROM stores WHERE id = ANY($1::uuid[])`, [uniqueRefs]);
  if ((res.rowCount || 0) !== uniqueRefs.length) {
    throw new TenantAuthError('La sede matriz o de reabastecimiento indicada no existe', 400);
  }
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug);
    const { tenant } = ctx;
    const allowedIds = getStaffAllowedStoreIds(ctx);
    const isGlobal = isGlobalStoreAccess(ctx, allowedIds);

    const [planRes, stores] = await Promise.all([
      pool.query(
        `SELECT sp.max_stores
         FROM platform.tenants t
         LEFT JOIN platform.subscription_plans sp ON sp.id = t.plan_id
         WHERE t.id = $1
         LIMIT 1`,
        [tenant.id]
      ),
      withTenantDb(tenant.db_schema_name, null, async (client) => {
        const storeFilter = !isGlobal && allowedIds.length > 0 ? 'WHERE id = ANY($1::uuid[])' : '';
        const qParams = !isGlobal && allowedIds.length > 0 ? [allowedIds] : [];
        const res = await client.query(`
          SELECT id, name, code, address, phone, is_default, schedule, whatsapp_number, tax_id,
                 store_type, is_public_pickup, parent_store_id, resupply_from_store_id, timezone,
                 is_active, created_at
          FROM stores
          ${storeFilter}
          ORDER BY is_default DESC, created_at ASC
        `, qParams);
        return res.rows;
      }),
    ]);

    return NextResponse.json({
      success: true,
      max_stores: Number(planRes.rows[0]?.max_stores ?? 1),
      stores,
    });
  } catch (err) {
    if (err instanceof TenantAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    console.error('Error fetching stores:', err);
    return NextResponse.json({ error: 'Error al consultar sucursales' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'settings');
    assertGlobalStoreAccess(ctx, 'gestión de sucursales');
    const { tenant } = ctx;
    const body = await request.json();
    const parsed = createStoreSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos' },
        { status: 400 }
      );
    }

    const created = await withTenantDb(tenant.db_schema_name, null, async (client) => {
      await assertTenantPlanQuota(client, tenant.id, 'stores', 1);

      const d = parsed.data;
      const storeType = d.store_type ?? 'STORE';
      const isPublicPickup = storeType === 'WAREHOUSE_HUB' ? false : (d.is_public_pickup ?? storeType === 'STORE');
      await assertStoreRefsExist(client, [d.parent_store_id, d.resupply_from_store_id]);

      const ins = await client.query(
        `INSERT INTO stores (
           name, code, address, phone, whatsapp_number, tax_id, schedule,
           store_type, is_public_pickup, parent_store_id, resupply_from_store_id, timezone, is_default
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, false)
         RETURNING *`,
        [
          d.name,
          d.code,
          d.address,
          d.phone || null,
          d.whatsapp_number || null,
          d.tax_id || null,
          JSON.stringify(d.schedule || {}),
          storeType,
          isPublicPickup,
          d.parent_store_id || null,
          d.resupply_from_store_id || null,
          d.timezone || 'America/Caracas',
        ]
      );
      const store = ins.rows[0];

      // Crear caja registradora por defecto para que la nueva sede pueda operar en POS de inmediato
      await client.query(
        `INSERT INTO cash_registers (store_id, name, code)
         VALUES ($1, $2, $3)
         ON CONFLICT (code) DO NOTHING`,
        [store.id, `Caja ${d.name}`, `POS-${d.code}`]
      );

      return store;
    });

    invalidateTenantCache(tenant.slug, 'settings');
    return NextResponse.json({ success: true, store: created }, { status: 201 });
  } catch (err) {
    if (err instanceof TenantAuthError) {
      return NextResponse.json({ error: err.message, code: err.statusCode === 403 ? 'QUOTA_EXCEEDED' : undefined }, { status: err.statusCode });
    }
    console.error('Error creating store:', err);
    return NextResponse.json({ error: 'Error al crear sucursal' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'settings');
    assertGlobalStoreAccess(ctx, 'gestión de sucursales');
    const { tenant } = ctx;
    const body = await request.json();
    const parsed = patchStoreSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos' },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const setClauses: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    const pushField = (col: string, val: unknown, cast = '') => {
      setClauses.push(`${col} = $${idx++}${cast}`);
      values.push(val);
    };

    const effectivePickup = d.store_type === 'WAREHOUSE_HUB' ? false : d.is_public_pickup;

    if (d.name !== undefined) pushField('name', d.name);
    if (d.address !== undefined) pushField('address', d.address);
    if (d.phone !== undefined) pushField('phone', d.phone && d.phone.length > 0 ? d.phone : null);
    if (d.whatsapp_number !== undefined) pushField('whatsapp_number', d.whatsapp_number && d.whatsapp_number.length > 0 ? d.whatsapp_number : null);
    if (d.tax_id !== undefined) pushField('tax_id', d.tax_id && d.tax_id.length > 0 ? d.tax_id : null);
    if (d.schedule !== undefined) pushField('schedule', JSON.stringify(d.schedule), '::jsonb');
    if (d.store_type !== undefined) pushField('store_type', d.store_type);
    if (effectivePickup !== undefined) pushField('is_public_pickup', effectivePickup);
    if (d.parent_store_id !== undefined) pushField('parent_store_id', d.parent_store_id || null);
    if (d.resupply_from_store_id !== undefined) pushField('resupply_from_store_id', d.resupply_from_store_id || null);
    if (d.timezone !== undefined) pushField('timezone', d.timezone);
    if (d.is_active !== undefined) pushField('is_active', d.is_active);
    if (d.is_default !== undefined) pushField('is_default', d.is_default);

    if (setClauses.length === 0) {
      return NextResponse.json({ error: 'No se enviaron campos para actualizar' }, { status: 400 });
    }

    const updated = await withTenantDb(tenant.db_schema_name, null, async (client) => {
      await assertStoreRefsExist(client, [d.parent_store_id, d.resupply_from_store_id], d.id);

      const curRes = await client.query<{ id: string; store_type: string; is_active: boolean }>(
        `SELECT id, store_type, is_active FROM stores WHERE id = $1 LIMIT 1 FOR UPDATE`,
        [d.id]
      );
      if ((curRes.rowCount || 0) === 0) {
        throw new TenantAuthError('Sucursal no encontrada', 404);
      }
      if (!curRes.rows[0].is_active && d.is_active === true) {
        await assertTenantPlanQuota(client, tenant.id, 'stores', 1);
      }
      const nextType = d.store_type ?? curRes.rows[0].store_type ?? 'STORE';
      if (d.is_default === true) {
        if (nextType === 'WAREHOUSE_HUB') {
          const otherNonHub = await client.query(
            `SELECT 1 FROM stores WHERE is_active = true AND id <> $1 AND store_type <> 'WAREHOUSE_HUB' LIMIT 1`,
            [d.id]
          );
          if ((otherNonHub.rowCount || 0) > 0) {
            throw new TenantAuthError('Un Galpón Central (WAREHOUSE_HUB) no puede ser sede principal mientras exista otra tienda activa.', 400);
          }
        } else if (nextType === 'DARK_STORE') {
          const otherPublic = await client.query(
            `SELECT 1 FROM stores WHERE is_active = true AND id <> $1 AND store_type = 'STORE' LIMIT 1`,
            [d.id]
          );
          if ((otherPublic.rowCount || 0) > 0) {
            throw new TenantAuthError('Una Dark Store solo puede ser sede principal si no hay tiendas públicas activas.', 400);
          }
        }
        await client.query(`UPDATE stores SET is_default = false WHERE is_default = true AND id != $1`, [d.id]);
      }

      values.push(d.id);
      const res = await client.query(
        `UPDATE stores
         SET ${setClauses.join(', ')},
             updated_at = now()
         WHERE id = $${idx}
         RETURNING *`,
        values
      );
      return res.rows[0];
    });

    invalidateTenantCache(tenant.slug, 'settings');
    return NextResponse.json({ success: true, store: updated });
  } catch (err) {
    if (err instanceof TenantAuthError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('Error updating store:', err);
    return NextResponse.json({ error: 'Error al actualizar sucursal' }, { status: 500 });
  }
}
