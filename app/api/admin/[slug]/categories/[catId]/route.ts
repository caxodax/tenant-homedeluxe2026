import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertGlobalStoreAccess,
  assertValidUuid,
  requireTenantStaffApi,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { isValidTenantPublicMediaUrl } from '@/lib/r2';
import { invalidateTenantCache } from '@/lib/tenant';
import { slugify } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; catId: string }> }
) {
  try {
    const { slug, catId } = await params;
    assertValidUuid(catId, 'ID de categoría');
    const ctx = await requireTenantStaffApi(slug, 'inventory');
    assertGlobalStoreAccess(ctx, 'gestión global de categorías');
    const { tenant } = ctx;
    const body = await request.json();

    let nextImageUrl: string | null | undefined;
    if (body.restore !== true && body.image_url !== undefined) {
      if (body.image_url === null) {
        nextImageUrl = null;
      } else if (typeof body.image_url !== 'string') {
        return NextResponse.json({ error: 'image_url inválida' }, { status: 400 });
      } else {
        const trimmedUrl = body.image_url.trim();
        if (trimmedUrl.length === 0) {
          nextImageUrl = null;
        } else {
          if (!isValidTenantPublicMediaUrl(trimmedUrl, slug, ['categories', 'products', 'general'])) {
            return NextResponse.json(
              { error: 'La URL de imagen no es válida o no pertenece a este comercio' },
              { status: 400 }
            );
          }
          nextImageUrl = trimmedUrl;
        }
      }
    }

    const updated = await withTenantDb(tenant.db_schema_name, null, async (client) => {
      // Soporte para restaurar categoría archivada (soft-deleted)
      if (body.restore === true) {
        const res = await client.query(
          `UPDATE categories 
           SET deleted_at = NULL, is_active = true, updated_at = now() 
           WHERE id = $1 
           RETURNING id, name, slug, sort_order, image_url, is_active, deleted_at, updated_at`,
          [catId]
        );
        return res.rows[0] ?? null;
      }

      const existingRes = await client.query('SELECT id, slug, name FROM categories WHERE id = $1', [catId]);
      if (existingRes.rows.length === 0) {
        return null;
      }
      const existing = existingRes.rows[0];

      let newName = existing.name;
      let newSlug = existing.slug;
      if (body.name && body.name.trim() !== '') {
        newName = body.name.trim();
        if (newName !== existing.name) {
          const baseSlug = slugify(newName) || 'categoria';
          let finalSlug = baseSlug;
          let counter = 1;
          while (true) {
            const check = await client.query(
              'SELECT id FROM categories WHERE slug = $1 AND id != $2 LIMIT 1',
              [finalSlug, catId]
            );
            if (check.rows.length === 0) break;
            finalSlug = `${baseSlug}-${counter}`;
            counter++;
          }
          newSlug = finalSlug;
        }
      }

      const sets: string[] = ['name = $2', 'slug = $3', 'updated_at = now()'];
      const vals: unknown[] = [catId, newName, newSlug];

      if (body.sort_order !== undefined) {
        vals.push(Number(body.sort_order));
        sets.push(`sort_order = $${vals.length}`);
      }
      if (body.is_active !== undefined) {
        vals.push(Boolean(body.is_active));
        sets.push(`is_active = $${vals.length}`);
      }
      if (nextImageUrl !== undefined) {
        vals.push(nextImageUrl);
        sets.push(`image_url = $${vals.length}`);
      }

      const query = `
        UPDATE categories 
        SET ${sets.join(', ')} 
        WHERE id = $1 
        RETURNING id, name, slug, sort_order, image_url, is_active, deleted_at, updated_at
      `;
      const res = await client.query(query, vals);
      return res.rows[0];
    });

    if (!updated) {
      return NextResponse.json({ error: 'Categoría no encontrada' }, { status: 404 });
    }

    invalidateTenantCache(slug, 'catalog');
    return NextResponse.json({ category: updated });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error updating category:', error);
    return NextResponse.json({ error: 'Error al actualizar categoría' }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string; catId: string }> }
) {
  try {
    const { slug, catId } = await params;
    assertValidUuid(catId, 'ID de categoría');
    const ctx = await requireTenantStaffApi(slug, 'inventory');
    assertGlobalStoreAccess(ctx, 'gestión global de categorías');
    const { tenant } = ctx;

    const result = await withTenantDb(tenant.db_schema_name, null, async (client) => {
      // Eliminación lógica canónica (Soft-Delete)
      // Se marca deleted_at = now() y se desactiva. No se eliminan filas físicas de la base de datos,
      // preservando la trazabilidad de auditoría, métricas históricas y permitiendo restauración.
      const res = await client.query(
        `UPDATE categories 
         SET deleted_at = now(), is_active = false, updated_at = now() 
         WHERE id = $1 AND deleted_at IS NULL 
         RETURNING id, name, deleted_at`,
        [catId]
      );
      return res.rows[0];
    });

    if (!result) {
      return NextResponse.json({ error: 'Categoría no encontrada o ya archivada' }, { status: 404 });
    }

    invalidateTenantCache(slug, 'catalog');
    return NextResponse.json({ success: true, softDeleted: true, deletedCategory: result });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error deleting category:', error);
    return NextResponse.json({ error: 'Error al eliminar categoría' }, { status: 500 });
  }
}
