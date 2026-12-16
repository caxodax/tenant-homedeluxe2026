import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { assertGlobalStoreAccess, requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { isValidTenantPublicMediaUrl } from '@/lib/r2';
import { invalidateTenantCache } from '@/lib/tenant';
import { slugify } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const { tenant } = await requireTenantStaffApi(slug, 'inventory');
    const { searchParams } = new URL(request.url);
    const activeOnly = searchParams.get('active_only') === 'true';
    const deletedOnly = searchParams.get('deleted_only') === 'true';
    const includeDeleted = searchParams.get('include_deleted') === 'true';

    const categories = await withTenantDb(tenant.db_schema_name, null, async (client) => {
      let query = `
        SELECT c.id, c.name, c.slug, c.image_url, c.sort_order, c.is_active, c.deleted_at, c.created_at,
               COUNT(p.id)::int as product_count
        FROM categories c
        LEFT JOIN products p ON p.category_id = c.id
      `;
      const values: unknown[] = [];

      const conditions: string[] = [];

      if (deletedOnly) {
        conditions.push(`c.deleted_at IS NOT NULL`);
      } else if (!includeDeleted) {
        conditions.push(`c.deleted_at IS NULL`);
      }

      if (activeOnly) {
        conditions.push(`c.is_active = true`);
      }

      if (conditions.length > 0) {
        query += ` WHERE ${conditions.join(' AND ')} `;
      }

      query += `
        GROUP BY c.id
        ORDER BY c.sort_order ASC, c.name ASC
      `;

      const res = await client.query(query, values);
      return res.rows;
    });

    return NextResponse.json({ categories });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error fetching categories:', error);
    return NextResponse.json(
      { error: 'Error interno al consultar categorías' },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'inventory');
    assertGlobalStoreAccess(ctx, 'gestión global de categorías');
    const { tenant } = ctx;
    const body = await request.json();
    const name = (body.name || '').trim();

    if (!name) {
      return NextResponse.json(
        { error: 'El nombre de la categoría es requerido' },
        { status: 400 }
      );
    }

    const baseSlug = slugify(name) || 'categoria';
    const sortOrder = typeof body.sort_order === 'number' ? body.sort_order : 0;
    let imageUrl: string | null = null;
    if (body.image_url !== undefined && body.image_url !== null) {
      if (typeof body.image_url !== 'string') {
        return NextResponse.json({ error: 'image_url inválida' }, { status: 400 });
      }
      const trimmedUrl = body.image_url.trim();
      if (trimmedUrl.length > 0) {
        if (!isValidTenantPublicMediaUrl(trimmedUrl, slug, ['categories', 'products', 'general'])) {
          return NextResponse.json(
            { error: 'La URL de imagen no es válida o no pertenece a este comercio' },
            { status: 400 }
          );
        }
        imageUrl = trimmedUrl;
      }
    }
    const isActive = body.is_active !== undefined ? Boolean(body.is_active) : true;

    const newCategory = await withTenantDb(tenant.db_schema_name, null, async (client) => {
      // Garantizar slug único
      let finalSlug = baseSlug;
      let counter = 1;
      while (true) {
        const check = await client.query(
          'SELECT id FROM categories WHERE slug = $1 LIMIT 1',
          [finalSlug]
        );
        if (check.rows.length === 0) break;
        finalSlug = `${baseSlug}-${counter}`;
        counter++;
      }

      const res = await client.query(
        `INSERT INTO categories (name, slug, sort_order, image_url, is_active)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name, slug, sort_order, image_url, is_active, created_at`,
        [name, finalSlug, sortOrder, imageUrl, isActive]
      );
      return res.rows[0];
    });

    invalidateTenantCache(slug, 'catalog');
    return NextResponse.json({ category: newCategory }, { status: 201 });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error creating category:', error);
    return NextResponse.json(
      { error: 'Error al registrar la categoría' },
      { status: 500 }
    );
  }
}
