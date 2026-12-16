import { queryOptionalWithSavepoint, withTenantDb } from '@/lib/db';
import { getCachedTenantShell } from '@/lib/tenant';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { TENANT_DEFAULTS } from '@/lib/tenant/defaults';
import { 
  CheckCircle2, Store, Phone, MapPin, 
  ArrowLeft, MessageSquare, ShieldCheck,
  Clock, CreditCard, ExternalLink, AlertTriangle,
  Bike, Navigation, Lock
} from 'lucide-react';
import { OrderItemsModal } from './OrderItemsModal';
import { signPrivateMediaUrl } from '@/lib/r2';
import { verifyOrderAccessToken } from '@/lib/auth/session';
import { requireTenantStaffApi, UUID_REGEX } from '@/lib/auth/tenant-guard';
import { CopyOrderButton } from './CopyOrderButton';
import { getCurrencySymbol } from '@/lib/utils';

export const dynamic = 'force-dynamic';

async function getOrderDetails(slug: string, orderId: string) {
  const shell = await getCachedTenantShell(slug);
  if (!shell) return null;

  const { db_schema_name, name } = shell.tenant;

  return withTenantDb(db_schema_name, null, async (client) => {
    const orderRes = await client.query(`
      SELECT o.id, o.order_number, o.customer_name, o.customer_phone, o.status, 
             o.delivery_type, o.delivery_address,
             o.shipping_primary,
             o.subtotal_primary, 
             o.total_primary, 
             o.total_secondary, o.exchange_rate_applied, o.notes, o.created_at,
             s.name AS store_name,
             s.address AS store_address,
             s.phone AS store_phone,
             s.whatsapp_number AS store_whatsapp,
             s.schedule AS store_schedule
      FROM orders o
      LEFT JOIN stores s ON s.id = o.store_id
      WHERE o.id = $1
    `, [orderId]);

    if (orderRes.rowCount === 0) return null;

    const itemsRes = await client.query(`
      SELECT product_name, quantity, 
             unit_price_primary, 
             total_price_primary,
             metadata
      FROM order_items
      WHERE order_id = $1
    `, [orderId]);

    const paymentRes = await client.query(`
      SELECT p.id, p.method, COALESCE(pm.name, p.method) AS method_name,
             p.amount, p.currency, p.reference_number, p.proof_image_url,
             p.status AS payment_status, p.rejection_reason
      FROM payments p
      LEFT JOIN payment_methods pm ON pm.code = p.method
      WHERE p.order_id = $1
      ORDER BY p.created_at DESC
      LIMIT 1
    `, [orderId]);

    const dispatchRes = await queryOptionalWithSavepoint<{
      id: string;
      status: string;
      driver_id: string | null;
      driver_name: string | null;
      driver_phone: string | null;
      vehicle_type: string | null;
      license_plate: string | null;
    }>(
      client,
      'sp_order_success_dispatch',
      `SELECT r.id, r.status, r.driver_id, d.full_name as driver_name, d.phone as driver_phone, d.vehicle_type, d.license_plate
       FROM df_dispatch_routes r
       LEFT JOIN df_drivers d ON d.id = r.driver_id
       WHERE r.order_id = $1
       ORDER BY r.created_at DESC
       LIMIT 1`,
      [orderId]
    );

    return {
      order: orderRes.rows[0],
      items: itemsRes.rows,
      payment: paymentRes.rows[0] || null,
      dispatch: dispatchRes?.rows?.[0] || null,
      settings: {
        business_name: shell.settings.business_name || name,
        whatsapp_number: shell.settings.whatsapp_number || TENANT_DEFAULTS.SUPPORT_WHATSAPP || null,
        address: shell.settings.address || 'Dirección del comercio',
        phone: shell.settings.phone || null,
        primary_currency: shell.settings.primary_currency || 'USD',
        secondary_currency: shell.settings.secondary_currency || null,
        exchange_rate: String(shell.settings.exchange_rate ?? '0'),
      },
    };
  });
}

export default async function OrderSuccessPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; orderId: string }>;
  searchParams?: Promise<{ t?: string }>;
}) {
  const { slug, orderId } = await params;
  if (!UUID_REGEX.test(orderId)) notFound();

  const sp = searchParams ? await searchParams : {};
  const hasValidToken = verifyOrderAccessToken(sp.t, slug, orderId);
  let isStaff = false;
  if (!hasValidToken) {
    try {
      await requireTenantStaffApi(slug);
      isStaff = true;
    } catch {
      isStaff = false;
    }
  }

  if (!hasValidToken && !isStaff) {
    return (
      <div className="max-w-lg mx-auto px-4 sm:px-6 py-12">
        <div className="p-8 rounded-3xl bg-white dark:bg-[#121214] border border-slate-200/80 dark:border-zinc-800 text-center space-y-4 shadow-sm">
          <div className="w-14 h-14 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
            <Lock className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-black text-slate-950 dark:text-white">
            Enlace de pedido protegido
          </h1>
          <p className="text-sm text-slate-600 dark:text-zinc-400">
            Por tu privacidad, este enlace temporal expiró o requiere verificación. Consulta el estado y comprobante de tu pedido desde la vitrina usando tu número de orden y los últimos 4 dígitos de tu teléfono.
          </p>
          <div className="pt-2">
            <Link
              href={`/t/${slug}`}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs transition"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Ir a la Vitrina y Rastrear Pedido</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const data = await getOrderDetails(slug, orderId);

  if (!data) notFound();

  const { order, items, payment, dispatch, settings } = data;
  const signedProofUrl = payment?.proof_image_url
    ? signPrivateMediaUrl(payment.proof_image_url, {
        expectedSlug: slug,
        allowedFolders: ['proofs', 'payment-proofs'],
      })
    : null;
  const primaryCurrency: string = settings.primary_currency || 'USD';
  const secondaryCurrency: string | null =
    settings.secondary_currency && settings.secondary_currency !== primaryCurrency
      ? settings.secondary_currency
      : null;
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const secondaryLabel = secondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';

  const totalPrimary = parseFloat(order.total_primary || '0');
  const subtotalPrimary = parseFloat(order.subtotal_primary || '0');
  const rawRate = parseFloat(order.exchange_rate_applied || '0');
  const storeRate = parseFloat(settings.exchange_rate || '0');
  const rate = rawRate > 1.01 ? rawRate : (storeRate > 1.01 ? storeRate : 0);
  const secondaryTotal =
    secondaryCurrency && order.total_secondary && parseFloat(order.total_secondary) > 0
      ? parseFloat(order.total_secondary)
      : secondaryCurrency && rate > 0
        ? totalPrimary * rate
        : null;

  const isDelivery = order.delivery_type === 'DELIVERY';
  const shippingPrimary = parseFloat(order.shipping_primary || '0');
  const refMatch = (order.notes || '').match(/\[Ref:\s*([^\]]+)\]/i);
  const deliveryReferencePoint = refMatch ? refMatch[1] : null;

  const isEnRoute = order.status === 'EN_ROUTE' || dispatch?.status === 'EN_ROUTE';
  const isDelivered = order.status === 'DELIVERED' || dispatch?.status === 'COMPLETED';

  const isPaymentRejected = payment?.payment_status === 'REJECTED';
  const isPaymentVerified = payment?.payment_status === 'VERIFIED';

  // Mensaje preformateado para WhatsApp dinámico (prioriza sede del pedido sobre settings globales)
  const effectiveWhatsapp = order.store_whatsapp || settings.whatsapp_number || '';
  const effectiveStoreAddress = order.store_address || settings.address;
  const effectiveStorePhone = order.store_phone || settings.phone;
  const storeScheduleSummary = (() => {
    if (!order.store_schedule) return null;
    if (typeof order.store_schedule === 'string') return order.store_schedule;
    if (typeof order.store_schedule === 'object') {
      const entries = Object.entries(order.store_schedule as Record<string, unknown>)
        .filter(([, v]) => Boolean(v))
        .map(([k, v]) => `${k}: ${String(v)}`);
      return entries.length > 0 ? entries.join(' · ') : null;
    }
    return null;
  })();
  const cleanPhone = effectiveWhatsapp.replace(/[^0-9]/g, '');
  const paymentSummaryLine = payment
    ? `\nMétodo de pago: *${payment.method_name}*${payment.reference_number ? ` (Ref: ${payment.reference_number})` : ''}`
    : '';

  const modalityLine = isDelivery
    ? `Modalidad: *🛵 Despacho a Domicilio (Delivery)*\nDirección de Entrega: *${order.delivery_address || 'Dirección indicada'}*${deliveryReferencePoint ? `\nPunto de Ref: ${deliveryReferencePoint}` : ''}${shippingPrimary > 0 ? `\nFlete Delivery: ${primarySymbol}${shippingPrimary.toFixed(2)} ${primaryCurrency}` : ''}`
    : `Modalidad: *🏪 Retiro en Mostrador (Pick-up)*`;

  const waClosingLine = isDelivery
    ? `¿Me confirman la recepción de la comanda para el despacho a domicilio? ¡Muchas gracias!`
    : `¿Me confirman cuando esté listo para retirar en mostrador? ¡Muchas gracias!`;

  const waMessage = encodeURIComponent(
    `¡Hola ${settings.business_name}! Acabo de generar el pedido *${order.order_number}* en su vitrina digital por un monto de *${primarySymbol}${totalPrimary.toFixed(2)} ${primaryCurrency}*.\n\nCliente: *${order.customer_name}*\nTeléfono: *${order.customer_phone}*\n${modalityLine}.${paymentSummaryLine}\n\n${waClosingLine}`
  );
  const waUrl = cleanPhone ? `https://wa.me/${cleanPhone}?text=${waMessage}` : null;

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      {/* Tarjeta de Confirmación de Éxito */}
      <div className="p-8 rounded-3xl bg-white dark:bg-[#121214] border border-slate-200/80 dark:border-zinc-800 text-center space-y-4 shadow-sm">
        <div
          className={`w-16 h-16 rounded-full border flex items-center justify-center mx-auto ${
            isPaymentRejected
              ? 'bg-red-500/10 border-red-500/20 text-red-600 dark:text-red-400'
              : isDelivered
                ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                : isEnRoute
                  ? 'bg-blue-500/10 border-blue-500/20 text-blue-600 dark:text-blue-400'
                  : order.status === 'PENDING_PAYMENT_VERIFICATION'
                    ? 'bg-amber-500/10 border-amber-500/20 text-amber-600 dark:text-amber-400'
                    : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400'
          }`}
        >
          {isPaymentRejected ? (
            <AlertTriangle className="w-9 h-9 stroke-[2.2]" />
          ) : isDelivered ? (
            <CheckCircle2 className="w-10 h-10 stroke-[2.5]" />
          ) : isEnRoute ? (
            <Bike className="w-9 h-9 stroke-[2.2] animate-bounce" />
          ) : order.status === 'PENDING_PAYMENT_VERIFICATION' ? (
            <Clock className="w-9 h-9 stroke-[2.2]" />
          ) : (
            <CheckCircle2 className="w-10 h-10 stroke-[2.5]" />
          )}
        </div>

        <div>
          {isPaymentRejected ? (
            <span className="text-xs font-mono font-bold uppercase px-3 py-1 rounded-full bg-red-500/10 text-red-700 dark:text-red-400 border border-red-500/20">
              Pago Rechazado
            </span>
          ) : isDelivered ? (
            <span className="text-xs font-mono font-bold uppercase px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
              Pedido Entregado
            </span>
          ) : isEnRoute ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-mono font-bold uppercase px-3 py-1 rounded-full bg-blue-500/10 text-blue-700 dark:text-blue-400 border border-blue-500/20 mx-auto">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-500"></span>
              </span>
              En Camino (Delivery)
            </span>
          ) : order.status === 'PENDING_PAYMENT_VERIFICATION' ? (
            <span className="text-xs font-mono font-bold uppercase px-3 py-1 rounded-full bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-500/30">
              En Verificación de Pago
            </span>
          ) : (
            <span className="text-xs font-mono font-bold uppercase px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
              Pedido Registrado
            </span>
          )}
          <h1 className="text-2xl sm:text-3xl font-black text-slate-950 dark:text-white tracking-tight mt-2.5">
            {isDelivered
              ? '¡Pedido Entregado con Éxito!'
              : isEnRoute
                ? '🛵 ¡Tu pedido va en camino!'
                : order.status === 'PENDING_PAYMENT_VERIFICATION'
                  ? '¡Pedido recibido, validando tu pago!'
                  : '¡Gracias por tu compra!'}
          </h1>
          <p className="text-sm text-slate-700 dark:text-zinc-300 mt-1.5">
            {isEnRoute ? (
              <>El repartidor está en ruta hacia tu dirección con tu pedido de <strong className="text-slate-950 dark:text-white">{settings.business_name}</strong>.</>
            ) : (
              <>Tu orden ha sido registrada exitosamente en <strong className="text-slate-950 dark:text-white">{settings.business_name}</strong>.</>
            )}
          </p>
        </div>

        {/* Resumen del Correlativo y Detalle Bimonetario */}
        <div className="p-5 rounded-2xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-200/80 dark:border-zinc-800 text-left space-y-4">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="text-xs uppercase tracking-wider text-slate-600 dark:text-zinc-400 font-bold">Número de Orden</span>
                <CopyOrderButton orderNumber={order.order_number} />
              </div>
              <p className="text-xl sm:text-2xl font-black font-mono text-[var(--tenant-primary)] tracking-wide">
                {order.order_number}
              </p>
            </div>
            <div className="sm:text-right">
              <p className="text-xs uppercase tracking-wider text-slate-600 dark:text-zinc-400 font-bold">Monto Total</p>
              <p className="text-xl sm:text-2xl font-black font-mono text-slate-950 dark:text-white">
                {primarySymbol}{totalPrimary.toFixed(2)} {primaryCurrency}
              </p>
              {secondaryTotal && secondaryLabel && (
                <p className="text-xs font-mono font-bold text-slate-600 dark:text-zinc-400">
                  {secondaryLabel} {secondaryTotal.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  {rate > 0 && <span className="text-[10px] text-slate-500 font-normal"> (Tasa: {rate.toFixed(2)})</span>}
                </p>
              )}
            </div>
          </div>

          {/* Desglose resumido de envío si aplica */}
          {isDelivery && shippingPrimary > 0 && (
            <div className="flex items-center justify-between pt-2 border-t border-slate-200/60 dark:border-zinc-800 text-xs">
              <span className="text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
                <Bike className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                Incluye flete de delivery a domicilio:
              </span>
              <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                +{primarySymbol}{shippingPrimary.toFixed(2)} {primaryCurrency}
              </span>
            </div>
          )}

          {/* Modal Elegante para Ver Productos */}
          <OrderItemsModal
            orderNumber={order.order_number}
            items={items}
            totalPrimary={totalPrimary}
            subtotalPrimary={subtotalPrimary}
            shippingPrimary={shippingPrimary}
            deliveryType={order.delivery_type}
            totalSecondary={secondaryTotal}
            exchangeRate={rate}
            primaryCurrency={primaryCurrency}
            secondaryCurrency={secondaryCurrency}
          />
        </div>

        {/* Estado de Pago y Comprobante */}
        {payment && (
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-200/80 dark:border-zinc-800 text-left space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-[var(--tenant-primary)]" />
                <span className="text-sm font-bold text-slate-950 dark:text-white">
                  {payment.method_name}
                </span>
              </div>
              {isPaymentVerified ? (
                <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30">
                  Verificado
                </span>
              ) : isPaymentRejected ? (
                <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-red-500/15 text-red-800 dark:text-red-300 border border-red-500/30">
                  Rechazado
                </span>
              ) : (
                <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                  En verificación
                </span>
              )}
            </div>

            {payment.reference_number && (
              <p className="text-xs text-slate-700 dark:text-zinc-300 font-mono">
                Referencia reportada: <strong>{payment.reference_number}</strong>
              </p>
            )}

            {signedProofUrl && (
              <div className="pt-2 border-t border-slate-200/60 dark:border-zinc-800/80">
                <a
                  href={signedProofUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs text-[var(--tenant-primary)] hover:underline font-semibold"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Ver Comprobante Adjunto</span>
                </a>
              </div>
            )}
          </div>
        )}

        {/* CTA Enviar Comprobante / Notificación por WhatsApp */}
        {waUrl && (
          <div className="pt-2">
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full inline-flex items-center justify-center gap-2.5 px-6 py-4 rounded-2xl bg-emerald-500 hover:bg-emerald-600 active:scale-[0.99] text-white font-extrabold text-sm sm:text-base shadow-sm transition-all"
            >
              <MessageSquare className="w-5 h-5 fill-current" />
              <span>Enviar Comprobante por WhatsApp al Comercio</span>
            </a>
            <p className="text-[11px] text-slate-400 dark:text-zinc-500 mt-2">
              Notifica al personal de la tienda para que prioricen el despacho o empaque de tus productos.
            </p>
          </div>
        )}
      </div>

      {/* Tarjeta Dinámica: Delivery vs Punto de Retiro */}
      {isDelivery ? (
        <div className={`p-6 rounded-3xl bg-white dark:bg-[#121214] border ${isEnRoute ? 'border-blue-500/40 ring-1 ring-blue-500/20 shadow-sm' : 'border-emerald-500/30 dark:border-emerald-500/20 shadow-xs'} space-y-4`}>
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-900 dark:text-white flex items-center gap-2">
              <Bike className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              Despacho a Domicilio (Delivery)
            </h2>
            {isDelivered ? (
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                ✅ Entregado
              </span>
            ) : isEnRoute ? (
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 flex items-center gap-1.5">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-500"></span>
                </span>
                🚀 En camino hacia tu dirección
              </span>
            ) : (
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                ⏳ En preparación / Por despachar
              </span>
            )}
          </div>

          {/* Si hay repartidor asignado, mostramos su ficha con llamada/WhatsApp */}
          {dispatch?.driver_name && (
            <div className="p-3.5 rounded-2xl bg-blue-50/60 dark:bg-blue-950/20 border border-blue-200/60 dark:border-blue-900/40 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-blue-500 text-white flex items-center justify-center font-bold text-sm shadow-xs">
                  🛵
                </div>
                <div>
                  <div className="text-[11px] text-blue-800 dark:text-blue-400 font-bold uppercase tracking-wider">
                    Repartidor Asignado
                  </div>
                  <div className="text-sm font-black text-slate-900 dark:text-white">
                    {dispatch.driver_name}
                  </div>
                  {(dispatch.vehicle_type || dispatch.license_plate) && (
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                      {dispatch.vehicle_type} {dispatch.license_plate ? `(${dispatch.license_plate})` : ''}
                    </div>
                  )}
                </div>
              </div>
              {dispatch.driver_phone && (
                <a
                  href={`tel:${dispatch.driver_phone}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-xs font-bold text-slate-800 dark:text-zinc-200 hover:bg-slate-50 shadow-xs"
                >
                  <Phone className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Llamar</span>
                </a>
              )}
            </div>
          )}

          <div className="space-y-3 text-xs">
            <div className="flex items-start gap-2.5 text-slate-800 dark:text-zinc-200">
              <MapPin className="w-4 h-4 shrink-0 text-blue-600 dark:text-blue-400 mt-0.5" />
              <div>
                <strong className="block text-zinc-900 dark:text-white text-sm mb-0.5">
                  Dirección de Entrega:
                </strong>
                <p className="text-slate-600 dark:text-zinc-300 text-sm font-medium">
                  {order.delivery_address || 'Dirección acordada con el cliente'}
                </p>
              </div>
            </div>

            {deliveryReferencePoint && (
              <div className="flex items-start gap-2.5 text-slate-600 dark:text-zinc-400 pl-6">
                <Navigation className="w-3.5 h-3.5 shrink-0 text-slate-400 mt-0.5" />
                <span><strong>Punto de Referencia:</strong> {deliveryReferencePoint}</span>
              </div>
            )}

            <div className="flex items-center gap-2 text-slate-600 dark:text-zinc-400 font-medium pt-2 border-t border-slate-100 dark:border-zinc-800/80">
              <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>
                {isEnRoute
                  ? `El repartidor se dirige a tu ubicación y te contactará al ${order.customer_phone}.`
                  : `El repartidor asignado te contactará al ${order.customer_phone} al momento de llegar.`}
              </span>
            </div>
          </div>
        </div>
      ) : (
        <div className="p-6 rounded-3xl bg-white dark:bg-[#121214] border border-slate-200/80 dark:border-zinc-800 space-y-4 shadow-xs">
          <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-900 dark:text-white flex items-center gap-2">
            <Store className="w-4 h-4 text-lime-600 dark:text-lime-400" />
            Punto de Retiro{order.store_name ? ` — ${order.store_name}` : ' en Tienda'}
          </h2>

          <div className="space-y-2 text-xs">
            <div className="flex items-start gap-2 text-slate-600 dark:text-zinc-300">
              <MapPin className="w-4 h-4 shrink-0 text-lime-600 dark:text-lime-400 mt-0.5" />
              <span><strong>Dirección:</strong> {effectiveStoreAddress}</span>
            </div>
            {effectiveStorePhone && (
              <div className="flex items-center gap-2 text-slate-600 dark:text-zinc-300">
                <Phone className="w-4 h-4 text-slate-400" />
                <span><strong>Teléfono:</strong> {effectiveStorePhone}</span>
              </div>
            )}
            {storeScheduleSummary && (
              <div className="flex items-start gap-2 text-slate-600 dark:text-zinc-300">
                <Clock className="w-4 h-4 shrink-0 text-slate-400 mt-0.5" />
                <span><strong>Horario:</strong> {storeScheduleSummary}</span>
              </div>
            )}
            <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-medium">
              <ShieldCheck className="w-4 h-4" />
              <span>Indica tu número de orden <strong>{order.order_number}</strong> o tu nombre al llegar al mostrador.</span>
            </div>
          </div>
        </div>
      )}

      {/* Navegación final */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
        <Link
          href={`/t/${slug}`}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-300 font-bold text-xs transition"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Volver a la Vitrina Digital</span>
        </Link>
      </div>
    </div>
  );
}
