'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import {
  CheckCircle2,
  User,
  Phone,
  MapPin,
  MessageSquare,
  Bike,
  UserCheck,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DELIVERY_TYPE_LABELS,
  DISPATCH_STATUS_LABELS,
  formatAdminEnum,
} from '@/lib/admin/enum-labels';
import { cn, getCurrencySymbol } from '@/lib/utils';
import {
  STATUS_OPTIONS,
  type DispatchInfo,
  type DriverOption,
  type OrderDetail,
  type OrderDetailPayload,
  type OrderItemRow,
  type PaymentRow,
} from './order-detail-types';

interface OrderControlSidebarProps {
  slug: string;
  id: string;
  order: OrderDetail;
  items: OrderItemRow[];
  payments: PaymentRow[];
  dispatch: DispatchInfo | null;
  orderStatusMeta: { label: string; className: string };
  primaryCurrency?: string;
  secondaryCurrency?: string;
  cleanPhone: string;
  waHref: string | null;
  mutating: boolean;
  sendPatch: (payload: Record<string, unknown>, successMsg: string) => Promise<boolean>;
  onPayloadApplied: (data: OrderDetailPayload) => void;
  className?: string;
}

export function OrderControlSidebar({
  slug,
  id,
  order,
  items,
  payments,
  dispatch,
  orderStatusMeta,
  primaryCurrency = 'USD',
  secondaryCurrency = '',
  cleanPhone,
  waHref,
  mutating,
  sendPatch,
  onPayloadApplied,
  className,
}: OrderControlSidebarProps) {
  const uid = useId();
  const [statusOverride, setStatusOverride] = useState<{ base: string; value: string } | null>(null);
  const selectedStatus =
    statusOverride && statusOverride.base === order.status ? statusOverride.value : order.status;
  const [statusNote, setStatusNote] = useState('');
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [driversError, setDriversError] = useState<string | null>(null);
  const [driverIdOverride, setDriverIdOverride] = useState<string | null>(null);
  const selectedDriverId = driverIdOverride ?? dispatch?.driver_id ?? '';
  const [assigningDriver, setAssigningDriver] = useState(false);

  const loadDrivers = useCallback(async () => {
    if (!slug || order.delivery_type !== 'DELIVERY') return;
    setDriversError(null);
    try {
      const res = await fetch(`/api/tenant/${slug}/delivery/drivers`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !Array.isArray(data.drivers)) {
        throw new Error(data.error || 'No se pudieron cargar los repartidores');
      }
      setDrivers(data.drivers.filter((d: DriverOption) => d.is_active));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al cargar repartidores';
      setDriversError(msg);
      toast.error(msg);
    }
  }, [slug, order.delivery_type]);

  useEffect(() => {
    if (!slug || order.delivery_type !== 'DELIVERY') return;
    const timer = window.setTimeout(() => {
      void loadDrivers();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [slug, order.delivery_type, loadDrivers]);

  const handleUpdateStatus = async () => {
    if (!selectedStatus) return;
    const ok = await sendPatch(
      {
        action: 'UPDATE_STATUS',
        status: selectedStatus,
        note: statusNote.trim() || undefined,
      },
      'Estado del pedido actualizado'
    );
    if (ok) setStatusNote('');
  };

  const handleAssignDriver = async () => {
    if (!selectedDriverId) {
      toast.error('Selecciona un repartidor');
      return;
    }
    setAssigningDriver(true);
    try {
      const res = await fetch(`/api/admin/${slug}/orders/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ASSIGN_DRIVER',
          driver_id: selectedDriverId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Error al asignar repartidor');
      }
      toast.success('Repartidor asignado con éxito');
      setDriverIdOverride(null);
      onPayloadApplied(data);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Error al asignar repartidor');
    } finally {
      setAssigningDriver(false);
    }
  };

  const driver =
    drivers.find((d) => d.id === selectedDriverId) ||
    (dispatch?.driver_phone
      ? { phone: dispatch.driver_phone, full_name: dispatch.driver_name }
      : null);

  let driverWaHref: string | null = null;
  if (driver?.phone) {
    const cleanDriverPhone = driver.phone.replace(/\D/g, '');
    const cleanCustomerPhone = order.customer_phone.replace(/\D/g, '');
    const primarySymbol = getCurrencySymbol(primaryCurrency);
    const secondarySymbol = secondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';
    const showSecondary = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency);
    const isPaid = order.status === 'DELIVERED' || payments.some((p) => p.status === 'VERIFIED');
    const paymentNotice = isPaid
      ? '✅ PAGADO - NO COBRAR AL CLIENTE'
      : `💵 COBRAR AL CLIENTE: ${primarySymbol}${parseFloat(order.total_primary || order.total_usd).toFixed(2)} ${primaryCurrency}${
          showSecondary && order.total_secondary && parseFloat(order.total_secondary) > 0
            ? ` (${secondarySymbol} ${parseFloat(order.total_secondary).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`
            : ''
        }`;
    const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      order.delivery_address || ''
    )}`;
    const itemsSummary = items
      .map((item) => {
        let line = `• ${item.quantity}x ${item.product_name}`;
        if (item.metadata?.modifiers && item.metadata.modifiers.length > 0) {
          const mods = item.metadata.modifiers
            .map((m) => m.name || m.option_name || (typeof m === 'string' ? m : ''))
            .filter(Boolean)
            .join(', ');
          if (mods) line += `\n   └ Adicionales: + ${mods}`;
        }
        return line;
      })
      .join('\n');
    const message = [
      `🛵 *NUEVA ASIGNACIÓN DE DESPACHO* 🛵`,
      `━━━━━━━━━━━━━━━━━━━━`,
      `*Orden:* #${order.order_number}`,
      `*Cliente:* ${order.customer_name}`,
      `*Teléfono:* ${order.customer_phone} (https://wa.me/${cleanCustomerPhone})`,
      `*Dirección:* ${order.delivery_address || 'Sin dirección especificada'}`,
      `*Ubicación Maps:* ${mapsUrl}`,
      `*Estado de Cobro:* ${paymentNotice}`,
      `━━━━━━━━━━━━━━━━━━━━`,
      `*Paquete a Entregar:*`,
      itemsSummary,
      `━━━━━━━━━━━━━━━━━━━━`,
      `_Comercio: ${order.store_name || slug}_`,
    ].join('\n');
    driverWaHref = `https://wa.me/${cleanDriverPhone}?text=${encodeURIComponent(message)}`;
  }

  return (
    <div className={cn('order-1 lg:order-2 lg:col-span-1 space-y-6 print:hidden', className)}>
      <div className="bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-5 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-extrabold text-slate-950 dark:text-white flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[var(--tenant-primary)]" />
            Control de Orden & Estado
          </h2>
          <span
            className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${orderStatusMeta.className}`}
          >
            {orderStatusMeta.label}
          </span>
        </div>

        <div className="space-y-3.5">
          <div>
            <label htmlFor={`${uid}-status`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 block mb-1">
              Estado del Pedido
            </label>
            <select
              id={`${uid}-status`}
              value={selectedStatus}
              onChange={(e) => setStatusOverride({ base: order.status, value: e.target.value })}
              className="w-full min-h-11 sm:min-h-0 sm:h-10 rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 px-3 text-base sm:text-sm font-semibold text-slate-950 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-[var(--tenant-primary)]/20"
            >
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor={`${uid}-statusNote`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 block mb-1">
              Nota de auditoría (opcional)
            </label>
            <Input
              id={`${uid}-statusNote`}
              value={statusNote}
              onChange={(e) => setStatusNote(e.target.value)}
              placeholder="Ej: Empacado en bolsa #2"
              className="bg-slate-50 dark:bg-zinc-900 rounded-xl min-h-11 sm:min-h-0 sm:h-9"
            />
          </div>

          <Button
            onClick={handleUpdateStatus}
            disabled={mutating || selectedStatus === order.status}
            style={
              selectedStatus !== order.status
                ? {
                    backgroundColor: 'var(--tenant-primary)',
                    color: 'var(--tenant-primary-fg)',
                  }
                : undefined
            }
            className={`w-full font-bold min-h-11 sm:min-h-0 sm:h-10 rounded-xl text-xs transition-all ${
              selectedStatus === order.status
                ? 'bg-slate-100 dark:bg-zinc-800 text-slate-400 dark:text-zinc-500 border border-slate-200 dark:border-zinc-700 cursor-not-allowed'
                : 'shadow-xs cursor-pointer'
            }`}
          >
            {mutating
              ? 'Guardando...'
              : selectedStatus === order.status
                ? 'Estado Actual (Sin cambios)'
                : 'Guardar Cambio de Estado'}
          </Button>
        </div>

        {order.delivery_type === 'DELIVERY' && (
          <div className="pt-4 border-t border-slate-200/80 dark:border-zinc-800 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 dark:text-zinc-200 flex items-center gap-1.5">
                <Bike className="w-4 h-4 text-[var(--tenant-primary)]" />
                <span>Despacho & Repartidor</span>
              </h3>
              {dispatch?.status && (
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[var(--tenant-primary)]/10 text-[var(--tenant-primary)] border border-[var(--tenant-primary)]/20">
                  {formatAdminEnum(DISPATCH_STATUS_LABELS, dispatch.status)}
                </span>
              )}
            </div>

            {dispatch?.driver_name && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900/70 border border-slate-200/80 dark:border-zinc-800 text-xs space-y-1">
                <p className="font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-[var(--tenant-primary)]" />
                  Repartidor Activo: <strong>{dispatch.driver_name}</strong>
                </p>
                <p className="text-slate-600 dark:text-zinc-400 font-mono">
                  {dispatch.driver_phone} {dispatch.driver_vehicle ? `· ${dispatch.driver_vehicle}` : ''}{' '}
                  {dispatch.driver_plate ? `(${dispatch.driver_plate})` : ''}
                </p>
              </div>
            )}

            <div className="space-y-2">
              <label htmlFor={`${uid}-driver`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 block">
                Seleccionar Repartidor de la Flota
              </label>
              {driversError && (
                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 flex items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-300">
                  <span>{driversError}</span>
                  <button
                    type="button"
                    onClick={() => void loadDrivers()}
                    className="min-h-11 sm:min-h-0 px-2 font-bold inline-flex items-center gap-1 underline shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" /> Reintentar
                  </button>
                </div>
              )}
              <div className="space-y-2">
                <select
                  id={`${uid}-driver`}
                  value={selectedDriverId}
                  onChange={(e) => setDriverIdOverride(e.target.value)}
                  className="w-full min-h-11 sm:min-h-0 sm:h-10 rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 px-3 text-base sm:text-xs font-semibold text-slate-950 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-[var(--tenant-primary)]/20 truncate"
                >
                  <option value="">-- Seleccionar de la flota ({drivers.length} activos) --</option>
                  {drivers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.full_name} ({d.vehicle_type || 'Moto'} - {d.phone})
                    </option>
                  ))}
                </select>

                <Button
                  type="button"
                  disabled={assigningDriver || !selectedDriverId}
                  onClick={handleAssignDriver}
                  style={{
                    backgroundColor: 'var(--tenant-primary)',
                    color: 'var(--tenant-primary-fg)',
                  }}
                  className="w-full min-h-11 sm:min-h-0 sm:h-9 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50 transition-all"
                >
                  <UserCheck className="w-4 h-4" />
                  <span>
                    {assigningDriver
                      ? 'Asignando chofer...'
                      : dispatch?.driver_id
                        ? 'Cambiar Repartidor'
                        : 'Asignar Repartidor'}
                  </span>
                </Button>
              </div>
            </div>

            {driverWaHref && (
              <a
                href={driverWaHref}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-11 sm:min-h-0 sm:h-9 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] text-white font-bold text-xs flex items-center justify-center gap-2 transition-colors shadow-xs"
              >
                <MessageSquare className="w-4 h-4" />
                Enviar Comanda por WhatsApp al Chofer
              </a>
            )}
          </div>
        )}
      </div>

      <div className="bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-4 shadow-sm">
        <h2 className="text-base font-extrabold text-slate-950 dark:text-white flex items-center gap-2">
          <User className="w-4 h-4 text-[var(--tenant-primary)]" />
          Cliente y Entrega
        </h2>

        <div className="space-y-3 text-sm">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
              Cliente
            </p>
            <p className="font-bold text-slate-950 dark:text-white mt-0.5">{order.customer_name}</p>
          </div>

          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
              Teléfono / Contacto
            </p>
            <div className="flex items-center justify-between gap-2 mt-0.5">
              <a
                href={`tel:${cleanPhone}`}
                className="font-mono font-semibold text-slate-900 dark:text-zinc-200 flex items-center gap-1.5 hover:text-[var(--tenant-primary)] transition-colors"
              >
                <Phone className="w-3.5 h-3.5 text-slate-500" />
                {order.customer_phone}
              </a>
              {waHref && (
                <a
                  href={waHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-bold text-[#25D366] hover:underline"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Chat
                </a>
              )}
            </div>
          </div>

          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
              Modalidad
            </p>
            <p className="font-semibold text-slate-900 dark:text-zinc-200 flex items-center gap-1.5 mt-0.5">
              <MapPin className="w-3.5 h-3.5 text-slate-500" />
              {formatAdminEnum(DELIVERY_TYPE_LABELS, order.delivery_type)}
            </p>
          </div>

          {order.delivery_address && (
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
                Dirección de Entrega
              </p>
              <p className="text-slate-800 dark:text-zinc-300 mt-0.5 text-xs">
                {order.delivery_address}
              </p>
            </div>
          )}

          {order.notes && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400 mb-0.5">
                Notas del pedido
              </p>
              <p className="text-xs text-slate-800 dark:text-zinc-200 whitespace-pre-wrap">
                {order.notes}
              </p>
            </div>
          )}
        </div>

        {waHref && (
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-11 sm:min-h-0 sm:h-10 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] text-white font-bold text-xs flex items-center justify-center gap-2 transition-colors shadow-xs"
            >
            <MessageSquare className="w-4 h-4" />
            Escribir por WhatsApp al Cliente
          </a>
        )}
      </div>
    </div>
  );
}
