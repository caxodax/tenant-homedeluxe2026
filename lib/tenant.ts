import { cache } from 'react';
import { revalidatePath, revalidateTag, unstable_cache } from 'next/cache';
import { assertValidTenantSchema, pool, queryOptionalWithSavepoint, withTenantDb } from './db';
import { TENANT_DEFAULTS } from './tenant/defaults';
import { normalizeAppointmentsConfig, type PublicLandingMode } from './plugins/appointments-booking';

const POS_HEARTBEAT_TIMEOUT_MS = 15 * 60 * 1000;

export interface TenantRecord {
  id: string;
  slug: string;
  name: string;
  db_schema_name: string;
  plan_id: string;
  status: string;
  owner_email: string;
  storefront_enabled: boolean;
  hidden_modules?: string[];
  active_plugins?: string[];
  appointments_config?: Record<string, unknown> | null;
  local_venezuela_config?: Record<string, unknown> | null;
  cxc_config?: Record<string, unknown> | null;
  max_stores?: number;
  contingency_offline_mode: string | null;
  safety_buffer_units: number | null;
  last_pos_heartbeat_at: string | Date | null;
}

async function runCached<T>(
  fn: () => Promise<T>,
  keyParts: string[],
  options: { tags: string[]; revalidate: number }
): Promise<T> {
  try {
    return await unstable_cache(fn, keyParts, options)();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('incrementalCache') || msg.includes('unstable_cache')) {
      return fn();
    }
    throw err;
  }
}

export interface TenantShellSettings {
  business_name: string;
  phone: string | null;
  whatsapp_number: string | null;
  address: string | null;
  business_hours?: string | null;
  logo_url: string | null;
  banner_url: string | null;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  primary_currency?: string;
  secondary_currency?: string | null;
  exchange_rate?: number;
  tax_enabled?: boolean;
  tax_rate?: number;
  prices_include_tax?: boolean;
  social_media?: Record<string, string>;
  features?: {
    tables_enabled?: boolean;
    recipes_enabled?: boolean;
    banner_style?: 'clean' | 'card';
  };
}

export interface TenantShellData {
  tenant: TenantRecord;
  settings: TenantShellSettings;
  inContingency: boolean;
  bufferUnits: number;
  activePlugins: string[];
  appointmentsMode: 'OFF' | PublicLandingMode;
}

export interface StorefrontPickupStore {
  id: string;
  name: string;
  address: string;
  is_default: boolean;
  timezone?: string | null;
}

export interface StorefrontOverlayData {
  store_id: string | null;
  unavailable_product_ids: string[];
  excluded_product_ids: string[];
  daily_86_product_ids: string[];
  price_overrides: Record<string, number>;
  promo_ends_at_by_product: Record<string, string>;
  stock_by_product: Record<string, number>;
  buffer_units: number;
}

export interface StorefrontCatalogItem {
  id: string;
  name: string;
  slug?: string;
  description?: string;
  barcode?: string;
  sku: string;
  price_usd: string;
  current_stock: string;
  min_stock_alert: string;
  category_name?: string;
  image_url?: string;
  is_tax_exempt?: boolean;
  variants?: Array<{
    id: string;
    name: string;
    sku: string;
    attributes: Record<string, unknown>;
    price_adjustment_primary: number | string;
  }>;
  modifier_groups?: Array<{
    group_id: string;
    group_name: string;
    min_select: number;
    max_select: number;
    required: boolean;
    options: Array<{
      product_id: string;
      name: string;
      price_primary: number | string;
    }>;
  }>;
}

export interface StorefrontCatalogCategory {
  id: string;
  name: string;
  slug: string;
}

export interface ActiveTenantSummary {
  id: string;
  slug: string;
  name: string;
  status: string;
  storefront_enabled: boolean;
}

export function isTenantInContingency(tenant: {
  last_pos_heartbeat_at?: string | Date | null;
  contingency_offline_mode?: string | null;
}): boolean {
  const mode = (tenant.contingency_offline_mode || 'normal').toLowerCase();

  // Si el modo configurado es 'normal', el comercio opera de forma regular (sin contingencia)
  if (mode === 'normal') {
    return false;
  }

  // Si el comercio activó una política de contingencia ('preorder_request' o 'safety_buffer'),
  // solo entra en estado de contingencia si el POS físico registró conexión previa y perdió latido por >15 min
  const hasHeartbeatTimeout = tenant.last_pos_heartbeat_at
    ? Date.now() - new Date(tenant.last_pos_heartbeat_at).getTime() > POS_HEARTBEAT_TIMEOUT_MS
    : false;

  return hasHeartbeatTimeout;
}

export interface TenantHeartbeatState {
  last_pos_heartbeat_at: string | Date | null;
  contingency_offline_mode: string | null;
  safety_buffer_units: number | null;
}

/**
 * PERF-04: Consulta ligera de latido/contingencia POS con tag independiente (`tenant-heartbeat-${slug}`)
 * para que los latidos frecuentes del POS nunca invaliden la caché de `settings` ni del catálogo.
 */
export const getCachedTenantHeartbeat = cache(
  async (slug: string): Promise<TenantHeartbeatState | null> => {
    const normalizedSlug = slug.toLowerCase().trim();

    return runCached(
      async (): Promise<TenantHeartbeatState | null> => {
        const res = await pool.query<TenantHeartbeatState>(
          `SELECT last_pos_heartbeat_at, contingency_offline_mode, safety_buffer_units
           FROM platform.tenants
           WHERE slug = $1 AND status IN ('active', 'trial')
           LIMIT 1`,
          [normalizedSlug]
        );
        return res.rows[0] ?? null;
      },
      ['tenant-heartbeat', normalizedSlug],
      {
        tags: [`tenant-heartbeat-${normalizedSlug}`],
        revalidate: 60,
      }
    );
  }
);

/**
 * PERF-02: Metadatos globales + plugins activos + hidden_modules + cuota max_stores en 1 SQL cacheado (300s).
 * Acepta cualquier estado de tenant para que resolveTenantContext distinga `not_found` de `maintenance`.
 */
export const getTenantRecordRaw = cache(async (slug: string): Promise<TenantRecord | null> => {
  const normalizedSlug = slug.toLowerCase().trim();

  return runCached(
    async (): Promise<TenantRecord | null> => {
      const res = await pool.query(
        `SELECT t.id, t.slug, t.name, t.db_schema_name, t.plan_id, t.status, t.owner_email,
                COALESCE(t.storefront_enabled, true) AS storefront_enabled,
                COALESCE(t.hidden_modules, '{}'::text[]) AS hidden_modules,
                COALESCE(sp.max_stores, 1)::int AS max_stores,
                  COALESCE(
                    ARRAY(
                      SELECT tp.plugin_id
                      FROM platform.tenant_plugins tp
                      WHERE tp.tenant_id = t.id AND tp.is_active = true
                    ),
                    '{}'::text[]
                  ) AS active_plugins,
                  (
                    SELECT tp.config
                    FROM platform.tenant_plugins tp
                    WHERE tp.tenant_id = t.id
                      AND tp.plugin_id = 'appointments_booking'
                      AND tp.is_active = true
                    LIMIT 1
                  ) AS appointments_config,
                  (
                    SELECT tp.config
                    FROM platform.tenant_plugins tp
                    WHERE tp.tenant_id = t.id
                      AND tp.plugin_id = 'local_venezuela'
                      AND tp.is_active = true
                    LIMIT 1
                  ) AS local_venezuela_config,
                  (
                    SELECT tp.config
                    FROM platform.tenant_plugins tp
                    WHERE tp.tenant_id = t.id
                      AND tp.plugin_id = 'credit_cxc'
                      AND tp.is_active = true
                    LIMIT 1
                  ) AS cxc_config,
                  t.contingency_offline_mode, t.safety_buffer_units, t.last_pos_heartbeat_at
         FROM platform.tenants t
         LEFT JOIN platform.subscription_plans sp ON sp.id = t.plan_id
         WHERE t.slug = $1
         LIMIT 1`,
        [normalizedSlug]
      );
      if ((res.rowCount || 0) === 0) return null;
      const tenant: TenantRecord = res.rows[0];
      tenant.db_schema_name = assertValidTenantSchema(tenant.db_schema_name);
      return tenant;
    },
    ['tenant-raw', normalizedSlug],
    {
      tags: [`tenant-${normalizedSlug}`],
      revalidate: 300,
    }
  );
});

/**
 * Consulta y almacena en caché los datos del inquilino activo/trial (`platform.tenants`).
 * TTL de 5 minutos (300s) con invalidación por tag (`tenant-${slug}`).
 */
export const getTenantBySlug = cache(async (slug: string): Promise<TenantRecord | null> => {
  const raw = await getTenantRecordRaw(slug);
  if (!raw || (raw.status !== 'active' && raw.status !== 'trial')) {
    return null;
  }
  return raw;
});

/**
 * Shell y configuración general del comercio compartida entre Metadata, Layout y Subrutas.
 * React `cache()` + consulta schema-qualified directa evita transacciones y consultas duplicadas.
 */
export const getCachedTenantShell = cache(
  async (slug: string): Promise<TenantShellData | null> => {
    const normalizedSlug = slug.toLowerCase().trim();

    const [baseShell, heartbeat] = await Promise.all([
      runCached(
        async (): Promise<TenantShellData | null> => {
          const tenant = await getTenantBySlug(normalizedSlug);
          if (!tenant) return null;

          const safeSchema = assertValidTenantSchema(tenant.db_schema_name);
          const sRes = await withTenantDb(safeSchema, null, (client) =>
            client.query(
              `SELECT business_name, phone, whatsapp_number, address,
                      logo_url, banner_url, primary_color, secondary_color, accent_color,
                      primary_currency, secondary_currency, exchange_rate, value
               FROM "${safeSchema}".settings
               WHERE key = 'general'
               LIMIT 1`
            )
          );
          const rawSettings = sRes.rows[0] ?? null;

          const taxes = rawSettings?.value?.taxes || {};
          const activePlugins = Array.isArray(tenant.active_plugins) ? tenant.active_plugins : [];
          const appointmentsMode: 'OFF' | PublicLandingMode = activePlugins.includes('appointments_booking')
            ? normalizeAppointmentsConfig(tenant.appointments_config).public_landing_mode
            : 'OFF';

          return {
            tenant,
            settings: {
              business_name: rawSettings?.business_name || tenant.name,
              phone: rawSettings?.phone || null,
              whatsapp_number: rawSettings?.whatsapp_number || null,
              address: rawSettings?.address || 'Dirección física de mostrador',
              business_hours: rawSettings?.business_hours || rawSettings?.value?.business_hours || null,
              logo_url: rawSettings?.logo_url || null,
              banner_url: rawSettings?.banner_url || null,
              primary_color: rawSettings?.primary_color || TENANT_DEFAULTS.PRIMARY_COLOR,
              secondary_color: rawSettings?.secondary_color || TENANT_DEFAULTS.SECONDARY_COLOR,
              accent_color: rawSettings?.accent_color || TENANT_DEFAULTS.ACCENT_COLOR,
              primary_currency: rawSettings?.primary_currency || 'USD',
              secondary_currency:
                rawSettings?.secondary_currency ||
                (activePlugins.includes('local_venezuela') ? 'VES' : null),
              exchange_rate: rawSettings?.exchange_rate ? Number(rawSettings.exchange_rate) : undefined,
              tax_enabled: taxes.tax_enabled ?? true,
              tax_rate: typeof taxes.tax_rate === 'number' ? taxes.tax_rate : 16.0,
              prices_include_tax: taxes.prices_include_tax ?? false,
              social_media: rawSettings?.value?.social_media || {},
              features: {
                tables_enabled: rawSettings?.value?.features?.tables_enabled !== false,
                recipes_enabled: rawSettings?.value?.features?.recipes_enabled === true,
                banner_style: (rawSettings?.value?.features?.banner_style as 'clean' | 'card') || 'clean',
              },
            },
            inContingency: false,
            bufferUnits: 0,
            activePlugins,
            appointmentsMode,
          };
        },
        ['tenant-shell', normalizedSlug],
        {
          tags: [`tenant-${normalizedSlug}`, `tenant-settings-${normalizedSlug}`],
          revalidate: 120,
        }
      ),
      getCachedTenantHeartbeat(normalizedSlug),
    ]);

    if (!baseShell) return null;

    const liveTenant: TenantRecord = heartbeat
      ? {
          ...baseShell.tenant,
          last_pos_heartbeat_at: heartbeat.last_pos_heartbeat_at,
          contingency_offline_mode: heartbeat.contingency_offline_mode,
          safety_buffer_units: heartbeat.safety_buffer_units,
        }
      : baseShell.tenant;

    const inContingency = isTenantInContingency(liveTenant);
    const bufferUnits = inContingency ? Number(liveTenant.safety_buffer_units ?? 2) : 0;

    return {
      ...baseShell,
      tenant: liveTenant,
      inContingency,
      bufferUnits,
    };
  }
);

/**
 * PERF-05: Sedes públicas activas cacheadas compartidas en SSR para evitar consultas repetidas en Storefront.
 */
export const getCachedStorefrontStores = cache(
  async (slug: string, dbSchemaName: string): Promise<StorefrontPickupStore[]> => {
    const normalizedSlug = slug.toLowerCase().trim();
    const safeSchema = assertValidTenantSchema(dbSchemaName);

    return runCached(
      async (): Promise<StorefrontPickupStore[]> => {
        const res = await withTenantDb(safeSchema, null, (client) =>
          client.query<{
            id: string;
            name: string;
            address: string;
            is_default: boolean;
            is_public_pickup: boolean;
            timezone: string | null;
          }>(
            `SELECT id, name, address, is_default, is_public_pickup, timezone
             FROM "${safeSchema}".stores
             WHERE is_active = true AND store_type <> 'WAREHOUSE_HUB'
             ORDER BY is_public_pickup DESC, is_default DESC, created_at ASC`
          )
        );
        const rows = res.rows;
        const pickupStores = rows.filter((s) => s.is_public_pickup !== false);
        return (pickupStores.length > 0 ? pickupStores : rows).map(({ id, name, address, is_default, timezone }) => ({
          id,
          name,
          address,
          is_default,
          timezone,
        }));
      },
      ['tenant-stores', normalizedSlug],
      {
        tags: [
          `tenant-${normalizedSlug}`,
          `tenant-settings-${normalizedSlug}`,
          `tenant-catalog-${normalizedSlug}`,
        ],
        revalidate: 120,
      }
    );
  }
);

/**
 * R3-15: Overlay de disponibilidad, precios por sede, platos 86 y stock por tienda cacheado (30s)
 * con invalidación inmediata vía `tenant-catalog-${slug}` al cambiar inventario/platos/overrides.
 */
export const getCachedStorefrontOverlay = cache(
  async (
    slug: string,
    dbSchemaName: string,
    storeId: string,
    storeTimezone: string | null,
    bufferUnits = 0
  ): Promise<StorefrontOverlayData> => {
    const normalizedSlug = slug.toLowerCase().trim();
    const safeSchema = assertValidTenantSchema(dbSchemaName);
    const safeBuffer = Math.max(0, Number(bufferUnits) || 0);

    const raw = await runCached(
      async (): Promise<Omit<StorefrontOverlayData, 'buffer_units'>> => {
        return withTenantDb(safeSchema, null, async (client) => {
          const overridesRes = await client.query(
            `SELECT spo.product_id, spo.is_available, spo.price_override,
                    spo.promo_price_primary, spo.promo_ends_at,
                    (spo.promo_price_primary IS NOT NULL
                     AND (spo.promo_starts_at IS NULL OR now() >= spo.promo_starts_at)
                     AND (spo.promo_ends_at IS NULL OR now() <= spo.promo_ends_at)) AS is_promo_active,
                    fn_effective_product_price(
                      p.price_primary, spo.price_override, spo.promo_price_primary, spo.promo_starts_at, spo.promo_ends_at
                    ) AS effective_price_primary
             FROM store_product_overrides spo
             JOIN products p ON p.id = spo.product_id
             WHERE spo.store_id = $1
               AND p.is_active = true
               AND p.deleted_at IS NULL
             LIMIT 10000`,
            [storeId]
          );
          const scopesRes = await client.query(
            `SELECT DISTINCT sps.product_id
             FROM store_product_scopes sps
             JOIN products p ON p.id = sps.product_id
             WHERE p.is_active = true
               AND p.deleted_at IS NULL
               AND NOT EXISTS (
                 SELECT 1 FROM store_product_scopes sps2
                 WHERE sps2.product_id = sps.product_id AND sps2.store_id = $1
               )
             LIMIT 10000`,
            [storeId]
          );
          const invRes = await client.query(
            `SELECT i.product_id, COALESCE(SUM(i.quantity), 0) AS qty
             FROM inventory i
             JOIN products p ON p.id = i.product_id
             WHERE i.store_id = $1
               AND p.is_active = true
               AND p.deleted_at IS NULL
             GROUP BY i.product_id
             LIMIT 10000`,
            [storeId]
          );

          const d86Res = await queryOptionalWithSavepoint<{ product_id: string }>(
            client,
            'sp_overlay_daily_86',
            `SELECT d.product_id
             FROM fs_daily_86 d
             JOIN products p ON p.id = d.product_id
             WHERE d.store_id = $1
               AND d.service_date = platform.fn_store_local_date($2)
               AND d.is_86 = true
               AND p.is_active = true
               AND p.deleted_at IS NULL
             LIMIT 5000`,
            [storeId, storeTimezone]
          );
          const daily86Ids = (d86Res?.rows || []).map((r) => r.product_id);

          const unavailableIds: string[] = [];
          const priceOverrides: Record<string, number> = {};
          const promoEndsAtByProduct: Record<string, string> = {};
          for (const row of overridesRes.rows) {
            if (row.is_available === false) unavailableIds.push(row.product_id);
            if (row.is_promo_active || row.price_override !== null) {
              priceOverrides[row.product_id] = Number(row.effective_price_primary);
            }
            if (row.is_promo_active && row.promo_ends_at) {
              promoEndsAtByProduct[row.product_id] = new Date(row.promo_ends_at).toISOString();
            }
          }

          const stockByProduct: Record<string, number> = {};
          for (const row of invRes.rows) {
            stockByProduct[row.product_id] = Number(row.qty);
          }

          return {
            store_id: storeId,
            unavailable_product_ids: unavailableIds,
            excluded_product_ids: scopesRes.rows.map((r: { product_id: string }) => r.product_id),
            daily_86_product_ids: daily86Ids,
            price_overrides: priceOverrides,
            promo_ends_at_by_product: promoEndsAtByProduct,
            stock_by_product: stockByProduct,
          };
        });
      },
      ['storefront-overlay', normalizedSlug, storeId],
      {
        tags: [
          `tenant-overlay-${normalizedSlug}-${storeId}`,
          `tenant-overlay-all-${normalizedSlug}`,
          `tenant-${normalizedSlug}`,
        ],
        revalidate: 30,
      }
    );

    const bufferedStock: Record<string, number> = {};
    for (const [productId, qty] of Object.entries(raw.stock_by_product)) {
      bufferedStock[productId] = Math.max(0, Number(qty) - safeBuffer);
    }

    return {
      ...raw,
      stock_by_product: bufferedStock,
      buffer_units: safeBuffer,
    };
  }
);

export const STOREFRONT_INITIAL_SSR_LIMIT = 120;

/**
 * Catálogo público cacheado (60s ISR / Data Cache) con buffer de contingencia aplicado.
 * Acotado inicialmente a STOREFRONT_INITIAL_SSR_LIMIT SKUs; bloques siguientes cargan vía /storefront/products.
 */
export const getCachedStorefrontCatalog = cache(
  async (
    slug: string,
    dbSchemaName: string,
    bufferUnits: number
  ): Promise<{
    products: StorefrontCatalogItem[];
    categories: StorefrontCatalogCategory[];
    totalProducts: number;
    hasMore: boolean;
  }> => {
    const normalizedSlug = slug.toLowerCase().trim();

    return runCached(
      async () => {
        const raw = await withTenantDb(dbSchemaName, null, async (client) => {
          const pluginsRes = await client.query(
            `SELECT 1 FROM platform.tenant_plugins tp
             JOIN platform.tenants t ON t.id = tp.tenant_id
             WHERE t.db_schema_name = $1 AND tp.plugin_id = 'food_service' AND tp.is_active = true`,
            [dbSchemaName]
          );
          const hasFoodService = (pluginsRes.rowCount ?? 0) > 0;

          const modifierGroupsSql = hasFoodService
            ? `, COALESCE(
                 (SELECT jsonb_agg(jsonb_build_object(
                   'group_id', mg.id,
                   'group_name', mg.name,
                   'min_select', mg.min_select,
                   'max_select', mg.max_select,
                   'required', mg.required,
                   'options', (
                     SELECT COALESCE(jsonb_agg(jsonb_build_object(
                       'product_id', opt.id,
                       'name', opt.name,
                       'price_primary', COALESCE(opt.price_primary, 0)
                     )), '[]'::jsonb)
                     FROM fs_group_modifiers gm
                     JOIN products opt ON opt.id = gm.product_id
                     WHERE gm.group_id = mg.id AND opt.is_active = true AND opt.deleted_at IS NULL
                   )
                 ))
                 FROM fs_product_groups pg
                 JOIN fs_modifier_groups mg ON mg.id = pg.group_id
                 WHERE pg.product_id = p.id AND mg.is_active = true),
                 '[]'::jsonb
               ) as modifier_groups`
            : `, '[]'::jsonb as modifier_groups`;

          const productsRes = await client.query(
            `WITH paged_products AS (
               SELECT
                 p.id,
                 p.name,
                 p.slug,
                 p.description,
                 p.barcode,
                 p.sku,
                 COALESCE(p.price_primary, 0) AS price_usd,
                 p.current_stock,
                 p.min_stock_alert,
                 p.image_url,
                 p.is_tax_exempt,
                 c.name AS category_name,
                 COALESCE(c.sort_order, 999) AS cat_sort_order,
                 COUNT(*) OVER()::int AS _total_count
               FROM products p
               LEFT JOIN categories c ON p.category_id = c.id AND c.deleted_at IS NULL AND c.is_active = true
               WHERE p.is_active = true AND p.deleted_at IS NULL
               ORDER BY COALESCE(c.sort_order, 999) ASC, c.name ASC, p.name ASC, p.id ASC
               LIMIT $1
             )
             SELECT
               p.id,
               p.name,
               p.slug,
               p.description,
               p.barcode,
               p.sku,
               p.price_usd,
               p.current_stock,
               p.min_stock_alert,
               p.image_url,
               p.is_tax_exempt,
               p.category_name,
               p._total_count,
               COALESCE(
                 (SELECT jsonb_agg(jsonb_build_object(
                   'id', pv.id,
                   'name', pv.name,
                   'sku', pv.sku,
                   'attributes', pv.attributes,
                   'price_adjustment_primary', pv.price_adjustment_primary
                 )) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = true),
                 '[]'::jsonb
               ) as variants
               ${modifierGroupsSql}
             FROM paged_products p
             ORDER BY p.cat_sort_order ASC, p.category_name ASC, p.name ASC, p.id ASC`,
            [STOREFRONT_INITIAL_SSR_LIMIT]
          );

          const categoriesRes = await client.query(`
            SELECT id, name, slug
            FROM categories
            WHERE is_active = true AND deleted_at IS NULL
            ORDER BY sort_order ASC, name ASC
          `);

          const totalProducts = Number(productsRes.rows[0]?._total_count ?? productsRes.rows.length);

          return {
            products: productsRes.rows,
            categories: categoriesRes.rows as StorefrontCatalogCategory[],
            totalProducts,
          };
        });

        const products: StorefrontCatalogItem[] = raw.products.map((p) => {
          const realStock = parseFloat(p.current_stock || '0');
          const adjustedStock = Math.max(0, realStock - bufferUnits);
          return {
            id: p.id,
            name: p.name,
            slug: p.slug || undefined,
            description: p.description || undefined,
            barcode: p.barcode || undefined,
            sku: p.sku || '',
            price_usd: p.price_usd,
            current_stock: adjustedStock.toString(),
            min_stock_alert: p.min_stock_alert,
            category_name: p.category_name || undefined,
            image_url: p.image_url || undefined,
            is_tax_exempt: Boolean(p.is_tax_exempt),
            variants: p.variants || [],
            modifier_groups: p.modifier_groups || [],
          };
        });

        return {
          products,
          categories: raw.categories,
          totalProducts: raw.totalProducts,
          hasMore: raw.totalProducts > products.length,
        };
      },
      ['storefront-catalog-v2', normalizedSlug, dbSchemaName, String(bufferUnits)],
      {
        tags: [`tenant-catalog-${normalizedSlug}`, `tenant-${normalizedSlug}`],
        revalidate: 60,
      }
    );
  }
);

/**
 * Directorio de comercios activos cacheado para la portada SaaS `/`.
 */
export async function getCachedTenantDirectory(): Promise<ActiveTenantSummary[]> {
  return runCached(
    async (): Promise<ActiveTenantSummary[]> => {
      try {
        const res = await pool.query(`
          SELECT id, slug, name, status, COALESCE(storefront_enabled, true) AS storefront_enabled
          FROM platform.tenants
          WHERE status IN ('active', 'trial')
          ORDER BY created_at ASC
          LIMIT 12
        `);
        return res.rows;
      } catch {
        return [];
      }
    },
    ['tenants-directory'],
    {
      tags: ['tenants-directory'],
      revalidate: 120,
    }
  );
}

export type TenantCacheInvalidationScope = 'catalog' | 'overlay' | 'settings' | 'heartbeat' | 'all';

function normalizeInvalidationStoreIds(storeIds?: string | string[] | null): string[] {
  const list = Array.isArray(storeIds) ? storeIds : storeIds ? [storeIds] : [];
  const unique = new Set<string>();
  for (const id of list) {
    const clean = typeof id === 'string' ? id.trim() : '';
    if (clean) unique.add(clean);
  }
  return Array.from(unique);
}

/**
 * Calcula los cache tags que deben invalidarse según el ámbito de mutación.
 */
export function getTenantCacheInvalidationTags(
  slug: string,
  scope: TenantCacheInvalidationScope = 'all',
  storeIds?: string | string[] | null
): string[] {
  const normalizedSlug = slug.toLowerCase().trim();
  const scopedStores = normalizeInvalidationStoreIds(storeIds);

  if (scope === 'overlay') {
    if (scopedStores.length > 0) {
      return scopedStores.map((id) => `tenant-overlay-${normalizedSlug}-${id}`);
    }
    return [`tenant-overlay-all-${normalizedSlug}`];
  }
  if (scope === 'catalog') {
    if (scopedStores.length > 0) {
      return [
        `tenant-catalog-${normalizedSlug}`,
        ...scopedStores.map((id) => `tenant-overlay-${normalizedSlug}-${id}`),
      ];
    }
    return [`tenant-catalog-${normalizedSlug}`, `tenant-overlay-all-${normalizedSlug}`];
  }
  if (scope === 'heartbeat') {
    return [`tenant-heartbeat-${normalizedSlug}`];
  }
  if (scope === 'settings') {
    return [
      `tenant-${normalizedSlug}`,
      `tenant-settings-${normalizedSlug}`,
      `tenant-heartbeat-${normalizedSlug}`,
      `tenant-overlay-all-${normalizedSlug}`,
    ];
  }
  return [
    `tenant-catalog-${normalizedSlug}`,
    `tenant-overlay-all-${normalizedSlug}`,
    `tenant-${normalizedSlug}`,
    `tenant-settings-${normalizedSlug}`,
    `tenant-heartbeat-${normalizedSlug}`,
  ];
}

/**
 * Invalida quirúrgicamente las etiquetas y rutas del comercio afectado tras mutaciones.
 */
export function invalidateTenantCache(
  slug: string,
  scope: TenantCacheInvalidationScope = 'all',
  mode: 'immediate' | 'swr' = 'immediate',
  storeIds?: string | string[] | null
): void {
  const normalizedSlug = slug.toLowerCase().trim();
  const profile = mode === 'swr' ? 'max' : { expire: 0 };
  const tags = getTenantCacheInvalidationTags(normalizedSlug, scope, storeIds);

  try {
    for (const tag of tags) {
      revalidateTag(tag, profile);
    }
    if (scope === 'catalog' || scope === 'all') {
      revalidatePath(`/t/${normalizedSlug}`);
    }
    if (scope === 'settings' || scope === 'all') {
      revalidatePath(`/t/${normalizedSlug}`);
      revalidatePath(`/t/${normalizedSlug}/cart`);
      revalidatePath(`/t/${normalizedSlug}/checkout`);
      revalidatePath(`/t/${normalizedSlug}/pos`);
      revalidatePath(`/t/${normalizedSlug}/admin`);
    }
  } catch {
    // Ignorar de forma segura fuera de un request context Next.js
  }
}
