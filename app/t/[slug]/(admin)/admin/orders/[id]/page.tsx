'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { ResponsiveDataView } from '@/components/ui/responsive-data-view';
import { formatAdminEnum, INVENTORY_MOVEMENT_LABELS } from '@/lib/admin/enum-labels';
import {
  ArrowLeft,
  ShieldCheck,
  MessageSquare,
  Package,
  History,
  Boxes,
  ExternalLink,
  AlertTriangle,
  RefreshCw,
  Printer,
  FileText,
  Truck,
  Bike,
  PackageCheck,
  MoreVertical,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { getCurrencySymbol } from '@/lib/utils';
import {
  AUDIT_ACTION_LABELS,
  formatAuditPayload,
  formatDateTime,
  ORDER_STATUS_META,
  type AuditLogRow,
  type DispatchInfo,
  type InventoryMovementRow,
  type OrderDetail,
  type OrderDetailPayload,
  type OrderItemRow,
  type PaymentRow,
  type TenantOrderSettings,
  type TenantPaymentMethod,
} from './order-detail-types';

const WaybillIssueModal = dynamic(
  () => import('@/components/fiscal/waybill-issue-modal').then((m) => m.WaybillIssueModal),
  { ssr: false }
);
const OrderControlSidebar = dynamic(
  () => import('./order-control-sidebar').then((m) => m.OrderControlSidebar),
  { ssr: false }
);
const OrderPaymentsCard = dynamic(
  () => import('./order-payments-card').then((m) => m.OrderPaymentsCard),
  { ssr: false }
);
const OrderProofLightboxModal = dynamic(
  () => import('./order-proof-lightbox-modal').then((m) => m.OrderProofLightboxModal),
  { ssr: false }
);
const OrderThermalTicketModal = dynamic(
  () => import('./order-thermal-ticket-modal').then((m) => m.OrderThermalTicketModal),
  { ssr: false }
);

export default function AdminOrderDetailPage() {
  const { slug, id } = useParams<{ slug: string; id: string }>();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mutating, setMutating] = useState(false);

  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [items, setItems] = useState<OrderItemRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [movements, setMovements] = useState<InventoryMovementRow[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<TenantPaymentMethod[]>([]);
  const [tenantSettings, setTenantSettings] = useState<TenantOrderSettings | null>(null);
  const [dispatch, setDispatch] = useState<DispatchInfo | null>(null);

  const [activeTab, setActiveTab] = useState<'operation' | 'audit'>('operation');
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [showTicketModal, setShowTicketModal] = useState(false);
  const [showWaybillModal, setShowWaybillModal] = useState(false);

  const applyPayload = useCallback((data: OrderDetailPayload) => {
    setOrder(data.order);
    if (data.settings !== undefined) {
      setTenantSettings(data.settings);
    }
    setItems(data.items || []);
    setPayments(data.payments || []);
    setAuditLogs(data.audit_logs || []);
    setMovements(data.inventory_movements || []);
    setDispatch(data.dispatch ?? null);
  }, []);

  const loadOrder = useCallback(async () => {
    if (!slug || !id) return;
    setLoading(true);
    setLoadError(null);
    try {
      const [detailRes, pmRes] = await Promise.all([
        fetch(`/api/admin/${slug}/orders/${id}`, { cache: 'no-store' }),
        fetch(`/api/admin/${slug}/payment-methods`, { cache: 'no-store' }),
      ]);
      const detailData = await detailRes.json().catch(() => ({}));
      if (!detailRes.ok) throw new Error(detailData.error || 'Pedido no encontrado');
      applyPayload(detailData);

      if (pmRes.ok) {
        const pmData = await pmRes.json().catch(() => ({}));
        setPaymentMethods(pmData.methods || []);
      } else {
        toast.error('No se pudieron cargar los métodos de pago');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error cargando detalle del pedido';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [slug, id, applyPayload]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadOrder();
  }, [loadOrder]);

  const sendPatch = async (payload: Record<string, unknown>, successMsg: string) => {
    setMutating(true);
    try {
      const res = await fetch(`/api/admin/${slug}/orders/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo actualizar el pedido');
      applyPayload(data);
      toast.success(successMsg);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al guardar cambio');
      return false;
    } finally {
      setMutating(false);
    }
  };

  if (loading) {
    return (
      <div className="py-16 text-center text-sm font-semibold text-slate-700 dark:text-zinc-300">
        Cargando detalle y auditoría del pedido...
      </div>
    );
  }

  if (!order) {
    return (
      <div className="p-8 rounded-2xl bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 text-center space-y-4">
        <AlertTriangle className="w-8 h-8 mx-auto text-amber-500" />
        <div className="space-y-1">
          <p className="text-base font-bold text-slate-950 dark:text-white">
            {loadError ? 'Error al cargar el pedido' : 'Pedido no encontrado'}
          </p>
          {loadError && (
            <p className="text-xs text-slate-500 dark:text-zinc-400">{loadError}</p>
          )}
        </div>
        <div className="flex flex-col-reverse sm:flex-row justify-center gap-2">
          <Link
            href={`/t/${slug}/admin/orders`}
            className="min-h-11 sm:min-h-9 px-4 rounded-xl border border-slate-200 dark:border-zinc-700 inline-flex items-center justify-center gap-1.5 text-sm font-bold text-[var(--tenant-primary)] hover:underline"
          >
            <ArrowLeft className="w-4 h-4" />
            Volver al listado de pedidos
          </Link>
          <Button
            type="button"
            onClick={() => void loadOrder()}
            className="min-h-11 sm:min-h-9 gap-1.5 font-bold"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Reintentar
          </Button>
        </div>
      </div>
    );
  }

  const orderStatusMeta = ORDER_STATUS_META[order.status] || {
    label: order.status,
    className: 'bg-slate-200 text-slate-900 border-slate-300',
  };
  const primaryCurrency = tenantSettings?.primary_currency || 'USD';
  const secondaryCurrency = tenantSettings?.secondary_currency || '';
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const secondarySymbol = secondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';
  const showSecondaryCurrency = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency);
  const primaryPayment = payments[0] || null;
  const hasPendingPayment =
    payments.some((p) => p.status === 'PENDING') ||
    order.status === 'PENDING_PAYMENT_VERIFICATION';
  const cleanPhone = (order.customer_phone || '').replace(/[^0-9]/g, '');
  const waHref = cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(
        `Hola ${order.customer_name}, te escribimos sobre tu pedido ${order.order_number} (${primarySymbol}${parseFloat(order.total_primary || order.total_usd).toFixed(2)} ${primaryCurrency}).`
      )}`
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 print:hidden">
        <div className="space-y-1.5">
          <Link
            href={`/t/${slug}/admin/orders`}
            className="hidden md:inline-flex items-center gap-1.5 text-sm font-semibold text-slate-700 dark:text-zinc-300 hover:text-[var(--tenant-primary)] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Volver a Pedidos
          </Link>

          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl sm:text-3xl font-black font-mono text-slate-950 dark:text-white tracking-tight">
              {order.order_number}
            </h1>
            <span
              className={`text-xs font-bold px-3 py-1 rounded-full border ${orderStatusMeta.className}`}
            >
              {orderStatusMeta.label}
            </span>
            {order.is_offline_sale && (
              <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 border border-indigo-500/30">
                POS Offline ({order.offline_ticket_ref || 'Sync'})
              </span>
            )}
          </div>

          <p className="text-xs sm:text-sm text-slate-700 dark:text-zinc-300">
            Registrado el {formatDateTime(order.created_at)} · Sede:{' '}
            <strong className="text-slate-950 dark:text-white">
              {order.store_name || 'Sede Principal'}
            </strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={loadOrder}
            disabled={mutating || loading}
            className="min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-xl inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-zinc-200 cursor-pointer"
            title="Refrescar pedido"
            aria-label="Refrescar pedido"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Actualizar</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowTicketModal(true)}
            className="min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-xl inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-zinc-200 hover:text-[var(--tenant-primary)] cursor-pointer"
            title="Ticket POS / PDF (80mm)"
            aria-label="Ticket POS / PDF (80mm)"
          >
            <Printer className="w-4 h-4" />
            <span>Ticket</span>
          </Button>

          {waHref && (
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-11 sm:min-h-9 px-3 rounded-xl inline-flex items-center justify-center gap-1.5 text-xs font-bold border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600 hover:text-white transition cursor-pointer"
              title="Escribir por WhatsApp al Cliente"
              aria-label="Escribir por WhatsApp al Cliente"
            >
              <MessageSquare className="w-4 h-4" />
              <span>WhatsApp</span>
            </a>
          )}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-w-11 min-h-11 sm:min-h-0 sm:h-9 px-2.5 rounded-xl inline-flex items-center gap-1 text-xs font-bold text-slate-700 dark:text-zinc-200 cursor-pointer"
                aria-label="Más acciones del pedido"
              >
                <MoreVertical className="w-4 h-4" />
                <span className="hidden sm:inline">Más</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem asChild>
                <Link href={`/t/${slug}/admin/billing`} className="flex items-center gap-2 min-h-11 sm:min-h-9">
                  <FileText className="w-4 h-4" />
                  <span>Facturación / Notas</span>
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setShowWaybillModal(true)} className="flex items-center gap-2 min-h-11 sm:min-h-9">
                <Truck className="w-4 h-4" />
                <span>Emitir Guía de Despacho</span>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={`/t/${slug}/order-success/${order.id}`} target="_blank" className="flex items-center gap-2 min-h-11 sm:min-h-9">
                  <ExternalLink className="w-4 h-4" />
                  <span>Ver Recibo Web</span>
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="flex items-center gap-2 border-b border-slate-200/80 dark:border-zinc-800 pb-3 print:hidden">
        <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => setActiveTab('operation')}
            className={`min-h-11 sm:min-h-0 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-bold transition-all cursor-pointer ${
              activeTab === 'operation'
                ? 'bg-white dark:bg-zinc-800 text-[var(--tenant-primary)] shadow-xs border border-slate-200/60 dark:border-zinc-700/60'
                : 'text-slate-600 dark:text-zinc-400 hover:text-slate-950 dark:hover:text-white'
            }`}
          >
            <PackageCheck className="w-4 h-4" />
            <span>Operación & Despacho</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('audit')}
            className={`min-h-11 sm:min-h-0 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-bold transition-all cursor-pointer ${
              activeTab === 'audit'
                ? 'bg-white dark:bg-zinc-800 text-[var(--tenant-primary)] shadow-xs border border-slate-200/60 dark:border-zinc-700/60'
                : 'text-slate-600 dark:text-zinc-400 hover:text-slate-950 dark:hover:text-white'
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            <span>Auditoría & Kárdex</span>
            {(auditLogs.length > 0 || movements.length > 0) && (
              <span
                className={`text-[11px] px-1.5 py-0.2 rounded-full font-mono font-black ${
                  activeTab === 'audit'
                    ? 'bg-[var(--tenant-primary)] text-[var(--tenant-contrast)]'
                    : 'bg-slate-200/70 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300'
                }`}
              >
                {auditLogs.length + movements.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {activeTab === 'operation' && (
        <div className="flex flex-col lg:grid lg:grid-cols-3 lg:items-start gap-6">
          <OrderControlSidebar
            slug={slug}
            id={id}
            order={order}
            items={items}
            payments={payments}
            dispatch={dispatch}
            orderStatusMeta={orderStatusMeta}
            primaryCurrency={primaryCurrency}
            secondaryCurrency={secondaryCurrency}
            cleanPhone={cleanPhone}
            waHref={waHref}
            mutating={mutating}
            sendPatch={sendPatch}
            onPayloadApplied={applyPayload}
            className={`${hasPendingPayment ? 'order-2' : 'order-1'} lg:order-none lg:col-start-3 lg:row-start-1 lg:row-span-2`}
          />

          <div
            className={`${
              hasPendingPayment ? 'order-3' : 'order-2'
            } lg:order-none lg:col-span-2 lg:col-start-1 lg:row-start-1 bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-4 shadow-sm`}
          >
            <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-slate-950 dark:text-white flex items-center gap-2">
                  <Package className="w-4 h-4 text-[var(--tenant-primary)]" />
                  Productos del Pedido ({items.length})
                </h2>
                <span className="text-xs font-mono font-bold text-slate-600 dark:text-zinc-400">
                  Moneda base ({primaryCurrency})
                </span>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-zinc-800 border-y border-slate-200 dark:border-zinc-800">
                {items.map((item) => {
                  const rate = parseFloat(order.exchange_rate_applied || '0');
                  const unitPriceUsd = parseFloat(item.unit_price_usd);
                  const totalPriceUsd = parseFloat(item.total_price_usd);
                  const unitPriceBs = rate > 0 ? unitPriceUsd * rate : 0;
                  const totalPriceBs = rate > 0 ? totalPriceUsd * rate : 0;

                  return (
                    <div key={item.id} className="py-3.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {item.image_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.image_url}
                            alt={item.product_name}
                            className="w-11 h-11 rounded-xl object-cover border border-slate-200 dark:border-zinc-800 shrink-0"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 flex items-center justify-center shrink-0">
                            <Package className="w-5 h-5 text-slate-400" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-950 dark:text-white break-words">
                            {item.product_name}
                          </p>
                          {item.metadata?.modifiers && item.metadata.modifiers.length > 0 && (
                            <div className="mt-2 space-y-1">
                              {item.metadata.modifiers.map((mod, mIdx) => {
                                const modName =
                                  mod.name ||
                                  mod.option_name ||
                                  (typeof mod === 'string' ? mod : '');
                                const modPrice = typeof mod.price === 'number' ? mod.price : 0;
                                return (
                                  <div
                                    key={mIdx}
                                    className="flex items-center justify-between text-xs font-semibold text-amber-950 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/80 rounded-lg px-2.5 py-1"
                                  >
                                    <span>+ {modName}</span>
                                    {modPrice > 0 && (
                                      <span className="font-mono font-bold text-amber-800 dark:text-amber-300 ml-2 shrink-0">
                                        +{primarySymbol}{modPrice.toFixed(2)}
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          <p className="text-xs font-mono text-slate-600 dark:text-zinc-400 mt-1">
                            {item.sku ? `SKU: ${item.sku} · ` : ''}
                            {item.quantity} × {primarySymbol}{unitPriceUsd.toFixed(2)} {primaryCurrency}
                            {showSecondaryCurrency && rate > 0 && (
                              <span className="text-slate-700 dark:text-zinc-300 font-semibold ml-1.5">
                                ({secondarySymbol}{' '}
                                {unitPriceBs.toLocaleString('es-ES', {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}
                                )
                              </span>
                            )}
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono font-black text-sm text-slate-950 dark:text-white">
                          {primarySymbol}{totalPriceUsd.toFixed(2)}
                        </div>
                        {showSecondaryCurrency && rate > 0 && (
                          <div className="text-xs font-mono font-bold text-slate-700 dark:text-zinc-300">
                            {secondarySymbol}{' '}
                            {totalPriceBs.toLocaleString('es-ES', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-1.5 text-sm pt-1">
                <div className="flex justify-between text-slate-700 dark:text-zinc-300">
                  <span>Subtotal</span>
                  <span className="font-mono font-semibold">
                    {primarySymbol}{parseFloat(order.subtotal_primary || order.subtotal_usd || '0').toFixed(2)}
                  </span>
                </div>
                {parseFloat(order.discount_primary || order.discount_usd || '0') > 0 && (
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                    <span>Descuento</span>
                    <span className="font-mono font-semibold">
                      -{primarySymbol}{parseFloat(order.discount_primary || order.discount_usd).toFixed(2)}
                    </span>
                  </div>
                )}
                {parseFloat(order.tax_primary || order.tax_usd || '0') > 0 && (
                  <div className="flex justify-between text-slate-700 dark:text-zinc-300">
                    <span>Impuesto</span>
                    <span className="font-mono font-semibold">
                      {primarySymbol}{parseFloat(order.tax_primary || order.tax_usd).toFixed(2)}
                    </span>
                  </div>
                )}
                {parseFloat(order.shipping_usd || order.shipping_primary || '0') > 0 && (
                  <div className="flex justify-between text-slate-700 dark:text-zinc-300">
                    <span className="flex items-center gap-1.5 font-medium">
                      <Bike className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      Flete de Entrega (Delivery)
                    </span>
                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                      +{primarySymbol}{parseFloat(order.shipping_usd || order.shipping_primary || '0').toFixed(2)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between items-baseline pt-2 border-t border-slate-200 dark:border-zinc-800">
                  <span className="text-base font-black text-slate-950 dark:text-white">
                    Total Pedido
                  </span>
                  <div className="text-right">
                    <span className="text-xl font-black font-mono text-[var(--tenant-primary)]">
                      {primarySymbol}{parseFloat(order.total_primary || order.total_usd).toFixed(2)} {primaryCurrency}
                    </span>
                    {showSecondaryCurrency && order.total_secondary && parseFloat(order.total_secondary) > 0 && (
                      <p className="text-xs font-mono font-bold text-slate-600 dark:text-zinc-400 mt-0.5">
                        {secondarySymbol}{' '}
                        {parseFloat(order.total_secondary).toLocaleString('es-ES', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                        {parseFloat(order.exchange_rate_applied || '0') > 0 && (
                          <span className="text-[11px] font-normal text-slate-500">
                            {' '}
                            (Tasa: {parseFloat(order.exchange_rate_applied || '0').toFixed(2)})
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <OrderPaymentsCard
              slug={slug}
              order={order}
              payments={payments}
              paymentMethods={paymentMethods}
              primaryCurrency={primaryCurrency}
              secondaryCurrency={secondaryCurrency}
              mutating={mutating}
              sendPatch={sendPatch}
              onPreviewImage={setPreviewImageUrl}
              className={`${hasPendingPayment ? 'order-1' : 'order-3'} lg:order-none lg:col-span-2 lg:col-start-1 lg:row-start-2`}
            />
          </div>
      )}

      {activeTab === 'audit' && (
        <div className="space-y-6">
          <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-zinc-900 text-white rounded-2xl p-5 border border-zinc-800 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-[var(--tenant-primary)]" />
                  <h2 className="text-base sm:text-lg font-black tracking-tight">
                    Historial de Auditoría e Inventario
                  </h2>
                </div>
                <p className="text-xs sm:text-sm text-zinc-300">
                  Registro cronológico de cambios, comprobantes verificados y movimientos de stock.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs font-mono font-bold px-3 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  Auditoría Verificada
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-zinc-800 text-xs">
              <div className="bg-zinc-900/80 rounded-xl p-3 border border-zinc-800">
                <span className="text-zinc-400 block mb-0.5 font-medium">Eventos de Auditoría</span>
                <span className="font-mono font-black text-lg text-white">{auditLogs.length}</span>
              </div>
              <div className="bg-zinc-900/80 rounded-xl p-3 border border-zinc-800">
                <span className="text-zinc-400 block mb-0.5 font-medium">Movimientos de Stock</span>
                <span className="font-mono font-black text-lg text-white">{movements.length}</span>
              </div>
              <div className="bg-zinc-900/80 rounded-xl p-3 border border-zinc-800">
                <span className="text-zinc-400 block mb-0.5 font-medium">Verificación de Comprobante</span>
                <span className="font-mono font-bold text-xs text-emerald-400 truncate block mt-1">
                  {primaryPayment?.proof_file_hash ? 'Comprobante Verificado ✓' : 'Sin Comprobante'}
                </span>
              </div>
              <div className="bg-zinc-900/80 rounded-xl p-3 border border-zinc-800">
                <span className="text-zinc-400 block mb-0.5 font-medium">Última Modificación</span>
                <span className="font-mono text-xs text-zinc-300 truncate block mt-1">
                  {formatDateTime(order.updated_at || order.created_at)}
                </span>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-4 shadow-sm">
            <h2 className="text-base font-extrabold text-slate-950 dark:text-white flex items-center gap-2">
              <History className="w-4 h-4 text-[var(--tenant-primary)]" />
              Auditoría Inmutable del Pedido ({auditLogs.length})
            </h2>

            {auditLogs.length === 0 ? (
              <p className="text-sm text-slate-600 dark:text-zinc-400">
                Sin eventos de auditoría registrados para este pedido todavía.
              </p>
            ) : (
              <div className="space-y-3">
                {auditLogs.map((log) => {
                  const newItems = formatAuditPayload(log.new_data);
                  const oldItems = formatAuditPayload(log.old_data);
                  return (
                    <div
                      key={log.id}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/40 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-slate-900 text-white dark:bg-zinc-800 dark:text-zinc-100">
                            {AUDIT_ACTION_LABELS[log.action] || log.action}
                          </span>
                          <span className="text-xs font-semibold text-slate-800 dark:text-zinc-200">
                            {log.actor_name || 'Sistema / Cliente'}
                            {log.actor_role ? ` (${log.actor_role})` : ''}
                          </span>
                        </div>
                        <span className="text-xs font-mono text-slate-600 dark:text-zinc-400">
                          {formatDateTime(log.created_at)}
                        </span>
                      </div>

                      {oldItems.length > 0 && (
                        <div className="text-xs text-slate-600 dark:text-zinc-400 font-mono">
                          Anterior: {oldItems.join(' · ')}
                        </div>
                      )}
                      {newItems.length > 0 && (
                        <div className="text-xs text-slate-900 dark:text-zinc-200 font-mono font-medium">
                          Nuevo: {newItems.join(' · ')}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-4 shadow-sm">
            <h2 className="text-base font-extrabold text-slate-950 dark:text-white flex items-center gap-2">
              <Boxes className="w-4 h-4 text-[var(--tenant-primary)]" />
              Trazabilidad de Inventario ({movements.length})
            </h2>

            <ResponsiveDataView
              items={movements}
              getKey={(mv) => mv.id}
              emptyState={
                <p className="text-sm text-slate-600 dark:text-zinc-400">
                  No hay movimientos de inventario asociados al correlativo {order.order_number}.
                </p>
              }
              renderDesktop={() => (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-zinc-800">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100 dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 font-bold uppercase border-b border-slate-200 dark:border-zinc-800">
                        <th className="py-2.5 px-3">Producto</th>
                        <th className="py-2.5 px-3">Tipo</th>
                        <th className="py-2.5 px-3 text-right">Cambio</th>
                        <th className="py-2.5 px-3 text-right">Stock Ant → Nuevo</th>
                        <th className="py-2.5 px-3">Fecha</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
                      {movements.map((mv) => (
                        <tr key={mv.id} className="text-slate-900 dark:text-zinc-200">
                          <td className="py-2.5 px-3 font-semibold">
                            {mv.product_name || mv.product_id}
                          </td>
                          <td className="py-2.5 px-3 font-medium">
                            {formatAdminEnum(INVENTORY_MOVEMENT_LABELS, mv.movement_type)}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono font-bold ${
                              mv.quantity_change < 0
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {mv.quantity_change > 0 ? `+${mv.quantity_change}` : mv.quantity_change}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono">
                            {mv.previous_quantity} → <strong>{mv.new_quantity}</strong>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-zinc-400">
                            {formatDateTime(mv.created_at)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              renderMobileCard={(mv) => (
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 space-y-1.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-bold text-slate-950 dark:text-white leading-snug">
                      {mv.product_name || mv.product_id}
                    </span>
                    <span
                      className={`font-mono font-black shrink-0 ${
                        mv.quantity_change < 0
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {mv.quantity_change > 0 ? `+${mv.quantity_change}` : mv.quantity_change}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-zinc-400">
                    <span className="font-semibold text-slate-700 dark:text-zinc-300">
                      {formatAdminEnum(INVENTORY_MOVEMENT_LABELS, mv.movement_type)}
                    </span>
                    <span className="font-mono">
                      Stock: {mv.previous_quantity} → <strong>{mv.new_quantity}</strong>
                    </span>
                  </div>
                  <p className="text-[10px] font-mono text-slate-500 dark:text-zinc-400">
                    {formatDateTime(mv.created_at)}
                  </p>
                </div>
              )}
            />
          </div>
        </div>
      )}

      {previewImageUrl && (
        <OrderProofLightboxModal
          imageUrl={previewImageUrl}
          orderNumber={order.order_number}
          onClose={() => setPreviewImageUrl(null)}
        />
      )}

      {showTicketModal && (
        <OrderThermalTicketModal
          order={order}
          items={items}
          payments={payments}
          tenantSettings={tenantSettings}
          onClose={() => setShowTicketModal(false)}
        />
      )}

      {showWaybillModal && order && (
        <WaybillIssueModal
          slug={slug}
          orderId={order.id}
          defaultRecipientName={order.customer_name}
          defaultDestinationAddress={order.delivery_address || ''}
          defaultDriverName={dispatch?.driver_name || ''}
          defaultDriverPlate={dispatch?.driver_plate || ''}
          defaultDriverPhone={dispatch?.driver_phone || ''}
          onClose={() => setShowWaybillModal(false)}
          onIssued={() => {
            setShowWaybillModal(false);
            loadOrder();
          }}
        />
      )}
    </div>
  );
}
