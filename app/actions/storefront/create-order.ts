'use server';

import { headers } from 'next/headers';
import { pool, withTenantDb } from '@/lib/db';
import { fetchTenantPaymentMethods } from '@/lib/payment-methods';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { invalidateTenantCache } from '@/lib/tenant';
import { scheduleTenantOrderBroadcast } from '@/lib/realtime/server-broadcast';
import { isValidTenantProofUrl } from '@/lib/r2';
import { createOrderAccessToken, verifyProofUploadReceipt } from '@/lib/auth/session';
import { checkRateLimit, getTrustedClientIp } from '@/lib/rate-limit';
import { getSafeDomainOrGenericError } from '@/lib/security/http-sanitize';
<<<<<<< ours
import { convertCurrencyAmount, fetchLatestCrossRates } from '@/lib/currency';
=======
import { convertCurrencyAmount, fetchLatestCrossRates, resolveTenantSecondaryCurrency } from '@/lib/currency';
>>>>>>> theirs
import { getCurrencySymbol } from '@/lib/utils';

const ModifierInputSchema = z.object({
  id: z.string().uuid('ID de modificador inválido'),
  name: z.string().max(120).optional(),
});

const CartItemSchema = z.object({
  product_id: z.string().uuid('ID de producto inválido'),
  product_name: z.string().max(200),
  quantity: z.number().int().positive().max(999),
  // Informativo únicamente: el servidor calcula siempre el precio autoritativo desde la BD (S-01)
  unit_price_primary: z.number().nonnegative().optional(),
  variant_id: z.string().uuid().optional().nullable(),
  metadata: z.record(z.string(), z.unknown()).optional().nullable(),
});

const CheckoutSchema = z.object({
  slug: z.string().min(1).max(80),
  customer_name: z.string().min(3, 'El nombre debe tener al menos 3 caracteres').max(120),
  customer_phone: z.string().min(7, 'El teléfono es requerido para coordinar la entrega').max(40),
  customer_id_number: z.string().max(40).optional().default('N/A'),
  payment_method: z.string().trim().min(2, 'Selecciona un método de pago').max(50),
  payment_reference: z.string().trim().max(100).optional(),
  bank_source: z.string().trim().max(100).optional(),
  proof_image_url: z.string().trim().max(500).optional(),
  proof_file_hash: z.string().trim().max(128).optional(),
  proof_receipt: z.string().trim().max(512).optional(),
  notes: z.string().max(1000).optional(),
  items: z.array(CartItemSchema).min(1, 'El carrito no puede estar vacío').max(50),
  delivery_type: z.enum(['PICKUP', 'DELIVERY']).default('PICKUP'),
  store_id: z.string().uuid().optional().nullable(),
  delivery_address: z.string().max(400).optional(),
  delivery_zone_id: z.string().uuid().optional().nullable(),
  delivery_reference_point: z.string().max(250).optional().nullable(),
  delivery_latitude: z.number().nullable().optional(),
  delivery_longitude: z.number().nullable().optional(),
  delivery_accuracy: z.number().nullable().optional(),
  delivery_gps_consent: z.boolean().default(false),
  cash_tendered_primary: z.number().optional().nullable(),
  cash_change_primary: z.number().optional().nullable(),
  turnstile_token: z.string().max(4096).optional(),
  idempotency_key: z.string().trim().uuid().optional().nullable(),
});

export type CheckoutFormData = z.infer<typeof CheckoutSchema>;

export async function createStorefrontOrder(data: CheckoutFormData) {
  try {
    const validated = CheckoutSchema.safeParse(data);
    if (!validated.success) {
      return {
        success: false,
        error: validated.error.issues.map((i) => i.message).join('. '),
      };
    }

    const {
      slug,
      customer_name,
      customer_phone,
      customer_id_number,
      payment_method,
      payment_reference,
      bank_source,
      proof_image_url,
      proof_file_hash,
      proof_receipt,
      notes,
      items,
      delivery_type,
      store_id: requestedStoreId,
      delivery_address,
      delivery_zone_id,
      delivery_reference_point,
      delivery_latitude,
      delivery_longitude,
      delivery_accuracy,
      delivery_gps_consent,
      cash_tendered_primary,
      cash_change_primary,
      turnstile_token,
      idempotency_key,
    } = validated.data;

    let clientIp = 'unknown';
    try {
      const hdrs = await headers();
      clientIp = getTrustedClientIp(hdrs);
    } catch {
      clientIp = 'unknown';
    }

    const cleanSlug = slug.toLowerCase().trim();
    const rl = await checkRateLimit(`storefront-order:${cleanSlug}:${clientIp}`, 10, 10 * 60_000);
    if (!rl.allowed) {
      return {
        success: false,
        error: 'Demasiados pedidos realizados en poco tiempo. Espera unos minutos antes de intentar nuevamente.',
      };
    }

    const turnstileSecret = process.env.TURNSTILE_SECRET_KEY?.trim();
    if (turnstileSecret) {
      if (!turnstile_token) {
        return {
          success: false,
          error: 'Verificación de seguridad requerida para completar el pedido.',
        };
      }
      try {
        const verifyRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            secret: turnstileSecret,
            response: turnstile_token,
            ...(clientIp !== 'unknown' ? { remoteip: clientIp } : {}),
          }),
          signal: AbortSignal.timeout(4000),
        });
        const verifyJson = (await verifyRes.json()) as { success?: boolean };
        if (!verifyRes.ok || !verifyJson?.success) {
          return {
            success: false,
            error: 'No se pudo validar la verificación anti-bot. Recarga la página e intenta de nuevo.',
          };
        }
      } catch {
        return {
          success: false,
          error: 'Error validando la verificación de seguridad. Intenta nuevamente.',
        };
      }
    }

    const hasAnyProof = Boolean(
      (proof_image_url && proof_image_url.trim() !== '') ||
        (proof_file_hash && proof_file_hash.trim() !== '') ||
        (proof_receipt && proof_receipt.trim() !== '')
    );

    if (proof_image_url && !isValidTenantProofUrl(proof_image_url, slug)) {
      return {
        success: false,
        error: 'Ruta de comprobante inválida para este comercio.',
      };
    }

    if (
      hasAnyProof &&
      (!proof_image_url ||
        !proof_file_hash ||
        !verifyProofUploadReceipt(proof_receipt, cleanSlug, proof_image_url, proof_file_hash))
    ) {
      return {
        success: false,
        error: 'Comprobante de pago inválido o alterado. Vuelve a subir la captura.',
      };
    }

    // 1. Obtener datos del tenant y plugins activos (1 sola consulta plataforma)
    const tRes = await pool.query(
      `SELECT t.id, t.name, t.db_schema_name, t.status,
              COALESCE(t.storefront_enabled, true) AS storefront_enabled,
              COALESCE(
                (SELECT array_agg(tp.plugin_id) FROM platform.tenant_plugins tp WHERE tp.tenant_id = t.id AND tp.is_active = true),
                '{}'::text[]
              ) AS active_plugins
       FROM platform.tenants t
       WHERE t.slug = $1 AND t.status IN ('active', 'trial')`,
      [slug.toLowerCase().trim()]
    );

    if (tRes.rowCount === 0) {
      return { success: false, error: 'Comercio no encontrado o inactivo' };
    }

    const tenant = tRes.rows[0];
    if (tenant.storefront_enabled === false) {
      return {
        success: false,
        error: 'El catálogo digital público de este comercio está deshabilitado.',
      };
    }

    const activePlugins: string[] = Array.isArray(tenant.active_plugins) ? tenant.active_plugins : [];
    const isDeliveryFleet = activePlugins.includes('delivery_fleet');
    const isFoodService = activePlugins.includes('food_service');
    const isLocalVenezuela = activePlugins.includes('local_venezuela');

    // 2. Resolver sucursal, catálogo autoritativo y crear orden en UNA sola transacción atómica
    const txOutcome = await withTenantDb(tenant.db_schema_name, null, async (client) => {
      // 2.1 Resolver zona de delivery primero (incluyendo store_id asignado a la zona si aplica)
      let shippingPrimary = 0.0;
      let resolvedZoneId: string | null = null;
      let zoneStoreId: string | null = null;

      if (delivery_type === 'DELIVERY' && isDeliveryFleet) {
        if (delivery_zone_id) {
          const zRes = await client.query(
            `SELECT id, rate_primary, store_id FROM df_zones WHERE id = $1 AND is_active = true LIMIT 1`,
            [delivery_zone_id]
          );
          if (zRes.rows[0]) {
            resolvedZoneId = zRes.rows[0].id;
            shippingPrimary = Number(zRes.rows[0].rate_primary) || 0.0;
            zoneStoreId = zRes.rows[0].store_id || null;
          }
        } else if (delivery_latitude != null && delivery_longitude != null) {
          const resolved = await client.query(
            `SELECT platform.rpc_df_resolve_zone($1, $2, $3) AS zone`,
            [tenant.db_schema_name, delivery_latitude, delivery_longitude]
          );
          const z = resolved.rows[0]?.zone;
          if (z?.id) {
            const zsRes = await client.query(
              `SELECT id, store_id, rate_primary FROM df_zones WHERE id = $1 AND is_active = true LIMIT 1`,
              [z.id]
            );
            if (zsRes.rows[0]) {
              resolvedZoneId = zsRes.rows[0].id;
              shippingPrimary = Number(zsRes.rows[0].rate_primary ?? z.rate_primary) || 0.0;
              zoneStoreId = zsRes.rows[0].store_id || null;
            }
          }
        }
        if (!resolvedZoneId) {
          return {
            ok: false as const,
            error: 'Debes seleccionar una zona de cobertura válida para el servicio de delivery.',
          };
        }
      }

      // 2.2 Resolver sede operativa efectiva (excluye WAREHOUSE_HUB y respeta is_public_pickup en Storefront)
      const candidateStoreId = (delivery_type === 'DELIVERY' && zoneStoreId) ? zoneStoreId : requestedStoreId;
      let storeRow: { id: string; address: string | null; store_type?: string; is_public_pickup?: boolean; timezone?: string | null } | null = null;
      if (candidateStoreId) {
        const stRes = await client.query(
          `SELECT id, address, store_type, is_public_pickup, timezone FROM stores WHERE id = $1 AND is_active = true LIMIT 1`,
          [candidateStoreId]
        );
        storeRow = stRes.rows[0] || null;
        if (storeRow?.store_type === 'WAREHOUSE_HUB') {
          return { ok: false as const, error: 'Un Galpón Central (WAREHOUSE_HUB) no puede recibir pedidos públicos de Vitrina.' };
        }
        if (storeRow && delivery_type === 'PICKUP' && storeRow.is_public_pickup === false) {
          return { ok: false as const, error: 'La sede seleccionada no admite retiro en tienda (PICKUP).' };
        }
      }
      if (!storeRow) {
        const defRes = await client.query(
          `SELECT id, address, store_type, is_public_pickup, timezone FROM stores
           WHERE is_active = true
             AND store_type <> 'WAREHOUSE_HUB'
             ${delivery_type === 'PICKUP' ? 'AND is_public_pickup = true' : ''}
           ORDER BY is_public_pickup DESC, is_default DESC, created_at ASC
           LIMIT 1`
        );
        storeRow = defRes.rows[0] || null;
      }
      if (!storeRow) {
        return { ok: false as const, error: 'No se encontró una sucursal pública activa para despachar el pedido' };
      }

      const storeId = storeRow.id;
      const productIds = Array.from(new Set(items.map((i) => i.product_id)));
      const variantIds = Array.from(
        new Set(
          items
            .map((i) => i.variant_id || (typeof i.metadata?.variant_id === 'string' ? i.metadata.variant_id : null))
            .filter((v): v is string => Boolean(v))
        )
      );
      const hasRequestedModifiers = items.some(
        (i) => Array.isArray(i.metadata?.modifiers) && (i.metadata!.modifiers as unknown[]).length > 0
      );

      if (hasRequestedModifiers && !isFoodService) {
        return { ok: false as const, error: 'Los modificadores de producto no están habilitados en este comercio' };
      }

      // 2.3 Consultas autoritativas en la misma conexión client (secuencial sobre PoolClient único)
      const sRes = await client.query(
        `SELECT address, primary_currency, secondary_currency, exchange_rate, value
         FROM settings WHERE key = 'general' LIMIT 1`
      );
      const methods = await fetchTenantPaymentMethods(client, {
        activePlugins,
        onlyActive: true,
        channel: 'storefront',
      });
      const lvPluginRes = isLocalVenezuela
        ? await client.query(
            `SELECT config FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'local_venezuela' AND is_active = true`,
            [tenant.id]
          )
        : { rows: [] as Array<{ config?: { igtf_enabled?: boolean } }> };
      const prodRes = await client.query(
        `SELECT p.id, p.name, p.price_primary, p.is_tax_exempt, p.is_active, p.deleted_at,
                spo.price_override, spo.is_available AS override_available,
                fn_effective_product_price(
                  p.price_primary, spo.price_override, spo.promo_price_primary, spo.promo_starts_at, spo.promo_ends_at
                ) AS effective_price_primary
         FROM products p
         LEFT JOIN store_product_overrides spo ON spo.product_id = p.id AND spo.store_id = $2
         WHERE p.id = ANY($1::uuid[])`,
        [productIds, storeId]
      );
      const varRes =
        variantIds.length > 0
          ? await client.query(
              `SELECT id, product_id, name, price_adjustment_primary, is_active
               FROM product_variants
               WHERE id = ANY($1::uuid[])`,
              [variantIds]
            )
          : { rows: [] as Array<{ id: string; product_id: string; name: string; price_adjustment_primary: string | number; is_active: boolean }> };
      const modRes = hasRequestedModifiers
        ? await client.query(
            `SELECT pg.product_id AS parent_product_id, opt.id AS mod_id, opt.name AS mod_name,
                    COALESCE(opt.price_primary, 0) AS price_primary
             FROM fs_product_groups pg
             JOIN fs_modifier_groups mg ON mg.id = pg.group_id AND mg.is_active = true
             JOIN fs_group_modifiers gm ON gm.group_id = mg.id
             JOIN products opt ON opt.id = gm.product_id AND opt.is_active = true AND opt.deleted_at IS NULL
             WHERE pg.product_id = ANY($1::uuid[])`,
            [productIds]
          )
        : { rows: [] as Array<{ parent_product_id: string; mod_id: string; mod_name: string; price_primary: string | number }> };
      const daily86Res = isFoodService
        ? await client.query(
            `SELECT product_id FROM fs_daily_86
             WHERE store_id = $1 AND service_date = platform.fn_store_local_date($3) AND is_86 = true AND product_id = ANY($2::uuid[])`,
            [storeId, productIds, storeRow.timezone || null]
          )
        : { rows: [] as Array<{ product_id: string }> };

      const settingsRow = sRes.rows[0] || {};
      const primaryCurrency = String(settingsRow.primary_currency || 'USD').toUpperCase();
<<<<<<< ours
      const secondaryCurrency = String(
        settingsRow.secondary_currency || (isLocalVenezuela ? 'VES' : primaryCurrency)
      ).toUpperCase();
=======
      const secondaryCurrency = resolveTenantSecondaryCurrency(
        settingsRow.secondary_currency,
        primaryCurrency,
        isLocalVenezuela
      );
>>>>>>> theirs
      const exchangeRate =
        secondaryCurrency !== primaryCurrency && settingsRow.exchange_rate
          ? Number(settingsRow.exchange_rate)
          : 1.0;
      const storeAddress = storeRow.address || settingsRow.address || 'Sede Principal del Comercio';
      const selectedMethod = methods.find((m) => m.code === payment_method) || null;

      if (!selectedMethod) {
        return { ok: false as const, error: 'El método de pago seleccionado no está habilitado en este comercio' };
      }
      if (selectedMethod.requires_reference && (!payment_reference || payment_reference.trim().length < 4)) {
        return {
          ok: false as const,
          error: `El método "${selectedMethod.name}" requiere un número de referencia de al menos 4 caracteres.`,
        };
      }
      if (selectedMethod.requires_proof && !proof_image_url) {
        return {
          ok: false as const,
          error: `El método "${selectedMethod.name}" requiere adjuntar la captura del comprobante de pago.`,
        };
      }

      const productMap = new Map(prodRes.rows.map((r) => [String(r.id), r]));
      const variantMap = new Map(varRes.rows.map((r) => [String(r.id), r]));
      const modMapByParent = new Map<string, Map<string, { name: string; price_primary: number }>>();
      for (const mr of modRes.rows) {
        const parentId = String(mr.parent_product_id);
        if (!modMapByParent.has(parentId)) {
          modMapByParent.set(parentId, new Map());
        }
        modMapByParent.get(parentId)!.set(String(mr.mod_id), {
          name: String(mr.mod_name),
          price_primary: Number(mr.price_primary || 0),
        });
      }

      // 2.4 Calcular precios unitarios y subtotales EXCLUSIVAMENTE desde la BD (S-01)
      let subtotalExemptPrimary = 0;
      let subtotalTaxablePrimary = 0;

      const authoritativeItems: Array<{
        product_id: string;
        product_name: string;
        quantity: number;
        variant_id?: string;
        unit_price_primary: number;
        total_price_primary: number;
        metadata: Record<string, unknown>;
      }> = [];

      const daily86Set = new Set(daily86Res.rows.map((r) => String(r.product_id)));

      for (const item of items) {
        const prod = productMap.get(item.product_id);
        if (!prod || !prod.is_active || prod.deleted_at || prod.override_available === false) {
          return {
            ok: false as const,
            error: `El producto "${item.product_name}" ya no se encuentra disponible en esta sucursal.`,
          };
        }
        if (daily86Set.has(item.product_id)) {
          return {
            ok: false as const,
            error: `El plato "${prod.name}" está agotado hoy en esta sucursal.`,
          };
        }

        const basePricePrimary = Number(
          prod.effective_price_primary ?? prod.price_override ?? prod.price_primary ?? 0
        );

        const rawVariantId =
          item.variant_id ||
          (typeof item.metadata?.variant_id === 'string' && item.metadata.variant_id ? item.metadata.variant_id : undefined);
        let variantAdjPrimary = 0;
        let resolvedVariantName: string | undefined;

        if (rawVariantId) {
          const variant = variantMap.get(rawVariantId);
          if (!variant || String(variant.product_id) !== item.product_id || !variant.is_active) {
            return {
              ok: false as const,
              error: `La variante seleccionada para "${prod.name}" no es válida o está inactiva.`,
            };
          }
          variantAdjPrimary = Number(variant.price_adjustment_primary || 0);
          resolvedVariantName = String(variant.name);
        }

        let modifiersPrimary = 0;
        const sanitizedModifiers: Array<{ id: string; name: string; price: number }> = [];
        const rawMods = Array.isArray(item.metadata?.modifiers) ? item.metadata!.modifiers : [];

        if (rawMods.length > 0) {
          const seenModIds = new Set<string>();
          const allowedMods = modMapByParent.get(item.product_id);
          for (const rawMod of rawMods) {
            const parsedMod = ModifierInputSchema.safeParse(rawMod);
            if (!parsedMod.success || seenModIds.has(parsedMod.data.id)) {
              return { ok: false as const, error: `Modificador inválido o duplicado en "${prod.name}".` };
            }
            const dbMod = allowedMods?.get(parsedMod.data.id);
            if (!dbMod) {
              return { ok: false as const, error: `El adicional seleccionado no pertenece a "${prod.name}".` };
            }
            seenModIds.add(parsedMod.data.id);
            modifiersPrimary += dbMod.price_primary;
            sanitizedModifiers.push({
              id: parsedMod.data.id,
              name: dbMod.name,
              price: dbMod.price_primary,
            });
          }
        }

        const unitPricePrimary = Number((basePricePrimary + variantAdjPrimary + modifiersPrimary).toFixed(2));
        const totalPricePrimary = Number((unitPricePrimary * item.quantity).toFixed(2));

        if (prod.is_tax_exempt) {
          subtotalExemptPrimary += totalPricePrimary;
        } else {
          subtotalTaxablePrimary += totalPricePrimary;
        }

        const prepNotes =
          typeof item.metadata?.prep_notes === 'string' && item.metadata.prep_notes.trim()
            ? item.metadata.prep_notes.trim().slice(0, 300)
            : undefined;

        authoritativeItems.push({
          product_id: item.product_id,
          product_name: resolvedVariantName ? `${prod.name} (${resolvedVariantName})` : String(prod.name),
          quantity: item.quantity,
          variant_id: rawVariantId,
          unit_price_primary: unitPricePrimary,
          total_price_primary: totalPricePrimary,
          metadata: {
            ...(rawVariantId ? { variant_id: rawVariantId, variant_name: resolvedVariantName } : {}),
            ...(sanitizedModifiers.length > 0 ? { modifiers: sanitizedModifiers } : {}),
            ...(prepNotes ? { prep_notes: prepNotes } : {}),
          },
        });
      }

      // 2.5 Ecuación contable e impuestos en moneda primaria (_primary) y secundaria (_secondary)
      const subtotalPrimary = Number((subtotalExemptPrimary + subtotalTaxablePrimary).toFixed(2));
      const taxSettings = settingsRow.value?.taxes || {};
      const taxEnabled = taxSettings.tax_enabled ?? true;
      const taxRate = typeof taxSettings.tax_rate === 'number' ? taxSettings.tax_rate : 16.0;
      const pricesIncludeTax = taxSettings.prices_include_tax ?? false;
      const activeTaxRate = taxRate / 100;

      let vatPrimary = 0.0;
      if (taxEnabled && activeTaxRate > 0) {
        vatPrimary = pricesIncludeTax
          ? Number((subtotalTaxablePrimary - subtotalTaxablePrimary / (1 + activeTaxRate)).toFixed(2))
          : Number((subtotalTaxablePrimary * activeTaxRate).toFixed(2));
      }

      const igtfEnabled = Boolean(lvPluginRes.rows[0]?.config?.igtf_enabled ?? true);
      const isCashForeignCurrency = selectedMethod.code === 'CASH_USD' || selectedMethod.code === 'CASH_EUR';
      let igtfPrimary = 0.0;
      if (taxEnabled && isLocalVenezuela && isCashForeignCurrency && igtfEnabled) {
        const baseForIgtf = pricesIncludeTax ? subtotalPrimary : Number((subtotalPrimary + vatPrimary).toFixed(2));
        igtfPrimary = Number((baseForIgtf * 0.03).toFixed(2));
      }

      const totalTaxPrimary = Number((vatPrimary + igtfPrimary).toFixed(2));
      const totalPrimaryBeforeShipping = !taxEnabled
        ? subtotalPrimary
        : pricesIncludeTax
          ? Number((subtotalPrimary + igtfPrimary).toFixed(2))
          : Number((subtotalPrimary + vatPrimary + igtfPrimary).toFixed(2));

      const totalPrimary = Number((totalPrimaryBeforeShipping + shippingPrimary).toFixed(2));
      const additiveTaxPrimary = !taxEnabled ? 0.0 : pricesIncludeTax ? igtfPrimary : totalTaxPrimary;

      const isEurCashPayment = selectedMethod.code === 'CASH_EUR';
      const isSecondaryCurrencyPayment =
        !isEurCashPayment &&
        (selectedMethod.currency === secondaryCurrency ||
          selectedMethod.currency === 'LOCAL' ||
          (isLocalVenezuela && (selectedMethod.code === 'PAGO_MOVIL' || selectedMethod.code === 'CASH_LOCAL')));

      const paymentCurrency = isEurCashPayment
        ? 'EUR'
        : isSecondaryCurrencyPayment
          ? secondaryCurrency
          : selectedMethod.currency || primaryCurrency;

      const needsCrossRate =
        paymentCurrency !== primaryCurrency &&
        (paymentCurrency === 'EUR' || primaryCurrency === 'EUR' || paymentCurrency !== secondaryCurrency);
      const crossRates = isLocalVenezuela && needsCrossRate ? await fetchLatestCrossRates(client) : null;

      const paymentAmount = convertCurrencyAmount({
        amount: totalPrimary,
        fromCurrency: primaryCurrency,
        toCurrency: paymentCurrency,
        primaryCurrency,
        secondaryCurrency,
        exchangeRate,
        rateVesUsd: crossRates?.rateVesUsd,
        rateEurUsd: crossRates?.rateEurUsd,
        strict: true,
      });

      const totalSecondary =
        exchangeRate > 0 && secondaryCurrency !== primaryCurrency
          ? Number((totalPrimary * exchangeRate).toFixed(2))
          : 0.0;
      const exchangeRateApplied = exchangeRate > 0 ? exchangeRate : 1.0;

      const needsVerification =
        selectedMethod.requires_reference || selectedMethod.requires_proof || Boolean(proof_image_url);
      const initialStatus = needsVerification ? 'PENDING_PAYMENT_VERIFICATION' : 'CREATED';
      const primarySymbol = getCurrencySymbol(primaryCurrency);

      const formattedNotes = [
        customer_id_number && customer_id_number !== 'N/A' ? `[Doc: ${customer_id_number}]` : '',
        pricesIncludeTax && vatPrimary > 0 ? `[IVA inc: ${primarySymbol}${vatPrimary.toFixed(2)}]` : '',
        delivery_reference_point ? `[Ref: ${delivery_reference_point}]` : '',
        notes || (delivery_type === 'DELIVERY' ? 'Pedido para Delivery' : 'Pedido desde Catálogo Digital'),
      ]
        .filter(Boolean)
        .join(' ');

      const orderPayload = {
        order_source: 'STOREFRONT',
        initial_status: initialStatus,
        store_id: storeId,
        customer_name,
        customer_phone,
        customer_id_number,
        delivery_type: delivery_type === 'DELIVERY' ? 'DELIVERY' : 'PICKUP',
        delivery_address: delivery_type === 'DELIVERY' ? delivery_address || 'Dirección de Entrega' : storeAddress,
        subtotal_primary: subtotalPrimary,
        discount_primary: 0.0,
        tax_primary: additiveTaxPrimary,
        shipping_primary: shippingPrimary,
        total_primary: totalPrimary,
        total_secondary: totalSecondary,
        exchange_rate_applied: exchangeRateApplied,
        is_offline_sale: false,
        idempotency_key: idempotency_key || undefined,
        notes: formattedNotes,
        items: authoritativeItems,
        payment: {
          method: selectedMethod.code,
          amount: paymentAmount,
          currency: paymentCurrency,
          reference_number: payment_reference || undefined,
          proof_image_url: proof_image_url || undefined,
          proof_file_hash: proof_file_hash || undefined,
          bank_source: bank_source || undefined,
        },
      };

      // 2.6 Crear orden de forma atómica en el mismo cliente transaccional
      const rpcRes = await client.query(
        `SELECT platform.rpc_core_create_order($1, $2::jsonb) AS result`,
        [tenant.db_schema_name, JSON.stringify(orderPayload)]
      );
      const result = rpcRes.rows[0]?.result;
      if (!result || !result.success) {
        return {
          ok: false as const,
          error: result?.error || 'No se pudo crear la orden en el core transaccional',
        };
      }

      const isIdempotent = Boolean(result.idempotent);

      // 2.7 Si es DELIVERY con delivery_fleet activo, crear ruta dentro de SAVEPOINT en la misma transacción (omitir en reintento idempotente)
      if (!isIdempotent && delivery_type === 'DELIVERY' && isDeliveryFleet) {
        await client.query('SAVEPOINT sp_delivery_dispatch');
        try {
          await client.query(
            `SELECT platform.rpc_df_create_dispatch($1, $2, $3::jsonb) AS dispatch`,
            [
              tenant.db_schema_name,
              result.order_id,
              JSON.stringify({
                zone_id: resolvedZoneId,
                delivery_address: delivery_address || storeAddress,
                reference_point: delivery_reference_point || null,
                customer_name,
                customer_phone,
                latitude: delivery_latitude ?? null,
                longitude: delivery_longitude ?? null,
                accuracy_m: delivery_accuracy ?? null,
                gps_consent: delivery_gps_consent,
                cash_tendered_primary: cash_tendered_primary ?? null,
                cash_change_primary: cash_change_primary ?? null,
                notes: notes || null,
              }),
            ]
          );
          await client.query('RELEASE SAVEPOINT sp_delivery_dispatch');
        } catch (dispErr) {
          await client.query('ROLLBACK TO SAVEPOINT sp_delivery_dispatch');
          console.error('Error creating dispatch route:', dispErr);
        }
      }

      return {
        ok: true as const,
        idempotent: isIdempotent,
        storeId,
        orderId: String(result.order_id),
        orderNumber: String(result.order_number),
        totalPrimary: Number(result.total_primary ?? totalPrimary),
        primaryCurrency,
        status: String(result.status ?? initialStatus),
        selectedMethodName: selectedMethod.name,
        needsVerification,
      };
    });

    if (!txOutcome.ok) {
      return { success: false, error: txOutcome.error };
    }

    if (!txOutcome.idempotent) {
      // 3. Emitir evento Realtime hacia los paneles Admin conectados sin bloquear respuesta HTTP
      scheduleTenantOrderBroadcast(slug, {
        type: 'ORDER_CREATED',
        orderId: txOutcome.orderId,
        orderNumber: txOutcome.orderNumber,
        status: txOutcome.status,
        totalPrimary: txOutcome.totalPrimary,
        primaryCurrency: txOutcome.primaryCurrency,
        customerName: customer_name,
        paymentMethodName: txOutcome.selectedMethodName,
        source: 'STOREFRONT',
        needsVerification: txOutcome.needsVerification,
        hasProof: Boolean(proof_image_url),
      });

      // 4. Invalidar caches relevantes (overlay aislado por sucursal)
      invalidateTenantCache(slug, 'overlay', 'immediate', txOutcome.storeId);
      try {
        revalidatePath(`/t/${slug}/admin`);
        revalidatePath(`/t/${slug}/admin/orders`);
        revalidatePath(`/t/${slug}/admin/inventory`);
      } catch {
        // Ignorado fuera de un request context de Next.js
      }
    }

    const accessToken = createOrderAccessToken(slug, txOutcome.orderId);
    return {
      success: true,
      idempotent: txOutcome.idempotent,
      orderId: txOutcome.orderId,
      orderNumber: txOutcome.orderNumber,
      totalPrimary: txOutcome.totalPrimary,
      accessToken,
    };
  } catch (error: unknown) {
    console.error('Error in createStorefrontOrder:', error);
    return {
      success: false,
      error: getSafeDomainOrGenericError(error, 'Error inesperado al procesar la orden. Intenta nuevamente.'),
    };
  }
}
