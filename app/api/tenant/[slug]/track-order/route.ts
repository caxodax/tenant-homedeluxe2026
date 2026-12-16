import { NextRequest, NextResponse } from 'next/server';
import { pool, withTenantDb } from '@/lib/db';
import { createOrderAccessToken } from '@/lib/auth/session';
import { checkRateLimit, getTrustedClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const ORDER_NUMBER_REGEX = /^ORD-\d{6}-[A-Z0-9]{4,8}$/i;
const PHONE_LAST4_REGEX = /^\d{4}$/;

function maskCustomerName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'Cliente';
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[1][0]}.`;
}

function maskAddress(address: string | null, deliveryType: string): string {
  if (!address) return deliveryType === 'DELIVERY' ? 'Dirección registrada' : 'Retiro en tienda';
  if (deliveryType !== 'DELIVERY') return address;
  const trimmed = address.trim();
  if (trimmed.length <= 14) return `${trimmed.slice(0, 6)}***`;
  return `${trimmed.slice(0, 14)}***`;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const cleanSlug = slug.toLowerCase().trim();
    const rl = await checkRateLimit(
      `track:${cleanSlug}:${getTrustedClientIp(request.headers)}`,
      20,
      5 * 60_000
    );
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.resetAt, 'Demasiadas consultas seguidas. Intenta en unos minutos.');
    }

    const url = new URL(request.url);
    const orderNumber = (url.searchParams.get('order') || '').trim().toUpperCase();
    const phone4 = (url.searchParams.get('phone4') || '').replace(/\D/g, '');

    // S-04: Prohibida la enumeración por subcadenas (?q=ORD). Se exige N° exacto + últimos 4 dígitos del teléfono.
    if (!ORDER_NUMBER_REGEX.test(orderNumber) || !PHONE_LAST4_REGEX.test(phone4)) {
      return NextResponse.json(
        {
          error:
            'Ingresa el código exacto de tu orden (ej. ORD-202611-000001) y los últimos 4 dígitos de tu teléfono.',
        },
        { status: 400 }
      );
    }

    const tenantRes = await pool.query(
      `SELECT db_schema_name FROM platform.tenants WHERE slug = $1 AND status IN ('active', 'trial')`,
      [slug.toLowerCase().trim()]
    );

    if (tenantRes.rowCount === 0) {
      return NextResponse.json({ error: 'Comercio no encontrado' }, { status: 404 });
    }

    const { db_schema_name } = tenantRes.rows[0];

    const orders = await withTenantDb(db_schema_name, null, async (client) => {
      const res = await client.query(
        `SELECT o.id, o.order_number, o.customer_name,
                o.status, o.delivery_type, o.delivery_address,
                o.subtotal_primary, o.shipping_primary, o.total_primary, o.total_secondary,
                o.exchange_rate_applied, o.created_at,
                (
                  SELECT json_agg(
                    json_build_object(
                      'product_name', oi.product_name,
                      'quantity', oi.quantity,
                      'unit_price_primary', oi.unit_price_primary,
                      'metadata', json_build_object('modifiers', COALESCE(oi.metadata->'modifiers', '[]'::jsonb))
                    )
                  )
                  FROM order_items oi WHERE oi.order_id = o.id
                ) AS items,
                (
                  SELECT json_build_object('status', py.status, 'method', py.method)
                  FROM payments py WHERE py.order_id = o.id ORDER BY py.created_at DESC LIMIT 1
                ) AS payment
         FROM orders o
         WHERE UPPER(o.order_number) = $1
           AND RIGHT(REGEXP_REPLACE(COALESCE(o.customer_phone, ''), '\\D', '', 'g'), 4) = $2
         LIMIT 1`,
        [orderNumber, phone4]
      );

      return res.rows.map((row) => ({
        ...row,
        access_token: createOrderAccessToken(slug, String(row.id), 60 * 60 * 2),
        customer_name: maskCustomerName(String(row.customer_name || '')),
        delivery_address: maskAddress(row.delivery_address, String(row.delivery_type || 'PICKUP')),
      }));
    });

    return NextResponse.json(
      {
        success: true,
        orders,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    console.error('Error tracking order:', error);
    return NextResponse.json({ error: 'Error al consultar órdenes' }, { status: 500 });
  }
}
