'use client';

import { memo } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Search,
  ShoppingCart,
  Banknote,
  Lock,
  Unlock,
  FileText,
  MoreVertical,
} from 'lucide-react';
import { ConnectivityIndicator } from '../components/connectivity-indicator';
import { ThemeToggle } from '@/components/theme-toggle';
import { LogoutButton } from '@/components/auth/logout-button';
import { getBnplLabel, getCurrencySymbol, getRateLabel } from '@/lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type {
  ActiveShift,
  CompletedSale,
  PosPaymentMethod,
  PosSettings,
} from './pos-types';

interface PosHeaderProps {
  slug: string;
  settings: PosSettings;
  baseCurrency: string;
  currencySymbol: string;
  staff: { role: string; full_name: string } | null | undefined;
  activeShift: ActiveShift | null;
  isSalesTeamActive: boolean;
  showDrawerCashAlert: boolean;
  drawerCashPrimary: number;
  drawerAlertThreshold: number | null;
  onOpenPreorders: () => void;
  onOpenShiftModal: (mode: 'open' | 'close') => void;
  onOpenSafeDrop: () => void;
}

export const PosHeader = memo(function PosHeader({
  slug,
  settings,
  baseCurrency,
  currencySymbol,
  staff,
  activeShift,
  isSalesTeamActive,
  showDrawerCashAlert,
  drawerCashPrimary,
  drawerAlertThreshold,
  onOpenPreorders,
  onOpenShiftModal,
  onOpenSafeDrop,
}: PosHeaderProps) {
  return (
    <>
      <header
        className="min-h-[60px] sm:min-h-[72px] py-2 pt-[calc(0.5rem+env(safe-area-inset-top))] border-b border-stone-200/80 dark:border-zinc-800 px-3 sm:px-6 flex items-center justify-between gap-2 flex-nowrap bg-white/95 dark:bg-[#141416]/95 backdrop-blur-md sticky top-0 z-20 transition-colors print:hidden shadow-xs"
        style={settings.primary_color ? { borderTop: `4px solid ${settings.primary_color}` } : undefined}
      >
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          {staff?.role === 'CASHIER' ? (
            <div className="flex items-center gap-1.5 shrink-0">
              <Link
                href={`/t/${slug}/admin/orders`}
                title="Ver Pedidos"
                aria-label="Ver Pedidos"
                className="inline-flex items-center justify-center gap-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 px-0 sm:px-3 py-0 sm:py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200/80 dark:bg-zinc-800 dark:hover:bg-zinc-700 border border-stone-200 dark:border-zinc-700 text-stone-800 dark:text-zinc-200 text-xs font-bold transition shrink-0"
              >
                <ShoppingCart className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-sky-600 dark:text-sky-400" />
                <span className="hidden sm:inline">Pedidos</span>
              </Link>
              <Link
                href={`/t/${slug}/admin/customers`}
                title="Ver Clientes"
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200/80 dark:bg-zinc-800 dark:hover:bg-zinc-700 border border-stone-200 dark:border-zinc-700 text-stone-800 dark:text-zinc-200 text-xs font-bold transition shrink-0"
              >
                <Search className="w-3.5 h-3.5 text-stone-500" />
                <span>Clientes</span>
              </Link>
            </div>
          ) : (
            <Link
              href={`/t/${slug}/admin`}
              title="Volver al Panel Administrativo"
              aria-label="Volver al Panel Administrativo"
              className="inline-flex items-center justify-center gap-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 px-0 sm:px-3 py-0 sm:py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200/80 dark:bg-zinc-800 dark:hover:bg-zinc-700 border border-stone-200 dark:border-zinc-700 text-stone-800 dark:text-zinc-200 text-xs font-bold transition shrink-0"
            >
              <ArrowLeft className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              <span className="hidden sm:inline">Panel Admin</span>
            </Link>
          )}

          {isSalesTeamActive && (
            <button
              type="button"
              onClick={onOpenPreorders}
              title="Cargar Preorden o Cotización de Vendedor"
              className="hidden lg:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-50 hover:bg-purple-100 dark:bg-purple-950/40 dark:hover:bg-purple-900/60 border border-purple-200 dark:border-purple-800 text-purple-800 dark:text-purple-300 text-xs font-bold transition shrink-0 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
              <span>Cotizaciones</span>
            </button>
          )}

          {settings.logo_url ? (
            <div className="h-8 w-8 sm:h-10 sm:w-auto sm:max-w-[120px] flex items-center justify-center overflow-hidden shrink-0 rounded-lg">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={settings.logo_url}
                alt={settings.business_name}
                className="max-h-8 sm:max-h-10 max-w-full object-contain"
              />
            </div>
          ) : (
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200/60 flex items-center justify-center font-bold text-sm shrink-0">
              {settings.business_name?.charAt(0).toUpperCase() || 'M'}
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-sm sm:text-base font-extrabold text-stone-950 dark:text-white tracking-tight leading-tight truncate">
                {settings.business_name}
              </h1>
              <span className="hidden md:inline-flex items-center px-2 py-0.2 rounded text-[10px] font-bold font-mono tracking-wide bg-stone-100 dark:bg-zinc-800 border border-stone-200 dark:border-zinc-700 text-stone-700 dark:text-zinc-300 shrink-0">
                POS · {slug}
              </span>
            </div>
            <p className="hidden sm:block text-[11px] font-medium text-stone-500 dark:text-zinc-400 mt-0.5 truncate">
              Terminal <span className="font-mono font-bold text-stone-800 dark:text-zinc-200">POS-01</span> · Moneda{' '}
              <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                {baseCurrency} ({currencySymbol})
              </span>
            </p>
          </div>
        </div>

        {/* Acciones Móvil/Tablet en 1 fila + menú secundario */}
        <div className="flex lg:hidden items-center gap-1.5 shrink-0">
          {activeShift ? (
            <button
              type="button"
              onClick={() => onOpenShiftModal('close')}
              className="inline-flex items-center gap-1.5 min-h-11 px-2.5 sm:px-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold hover:bg-emerald-500/20 transition cursor-pointer whitespace-nowrap"
              title="Ver resumen y cerrar caja"
            >
              <Unlock className="w-3.5 h-3.5 shrink-0" />
              <span>Cerrar Caja</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onOpenShiftModal('open')}
              className="inline-flex items-center gap-1.5 min-h-11 px-2.5 sm:px-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs font-bold hover:bg-amber-500/20 transition cursor-pointer whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>Abrir Turno</span>
            </button>
          )}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Más opciones del POS"
                title="Más opciones del POS"
                className="min-w-11 min-h-11 w-11 h-11 rounded-xl bg-stone-100 hover:bg-stone-200/80 dark:bg-zinc-800 dark:hover:bg-zinc-700 border border-stone-200 dark:border-zinc-700 text-stone-800 dark:text-zinc-200 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <MoreVertical className="w-5 h-5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72 p-2.5 space-y-1.5">
              <div className="px-1.5 py-1 space-y-1.5">
                <ConnectivityIndicator />
                <p className="text-[11px] font-medium text-stone-500 dark:text-zinc-400">
                  Terminal <strong className="font-mono text-stone-800 dark:text-zinc-200">POS-01</strong> · Moneda{' '}
                  <strong className="font-mono text-emerald-700 dark:text-emerald-400">
                    {baseCurrency} ({currencySymbol})
                  </strong>
                </p>
                {staff && (
                  <p className="text-[11px] text-stone-600 dark:text-zinc-300 truncate">
                    <span className="font-mono font-bold uppercase text-[10px] text-stone-500 dark:text-zinc-400">
                      {staff.role}:{' '}
                    </span>
                    <span className="font-bold">{staff.full_name}</span>
                  </p>
                )}
              </div>

              <DropdownMenuSeparator />

              {staff?.role === 'CASHIER' && (
                <DropdownMenuItem asChild className="min-h-11 gap-2 font-bold">
                  <Link href={`/t/${slug}/admin/customers`}>
                    <Search className="w-4 h-4 text-stone-500" />
                    <span>Clientes</span>
                  </Link>
                </DropdownMenuItem>
              )}

              {isSalesTeamActive && (
                <DropdownMenuItem
                  onSelect={onOpenPreorders}
                  className="min-h-11 gap-2 font-bold text-purple-800 dark:text-purple-300"
                >
                  <FileText className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                  <span>Cotizaciones / Preórdenes</span>
                </DropdownMenuItem>
              )}

              {activeShift && (
                <DropdownMenuItem onSelect={onOpenSafeDrop} className="min-h-11 gap-2 font-bold">
                  <Banknote className="w-4 h-4" />
                  <span>Movimientos de Caja</span>
                </DropdownMenuItem>
              )}

              <div
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg"
                onClick={(e) => e.stopPropagation()}
              >
                <span className="text-xs font-bold text-stone-700 dark:text-zinc-200">Tema visual</span>
                <ThemeToggle className="w-11 h-11" />
              </div>

              <DropdownMenuSeparator />

              <LogoutButton
                slug={slug}
                className="w-full min-h-11 px-2.5 py-2 rounded-xl text-xs font-bold border border-rose-500/20 bg-rose-500/10 text-rose-700 dark:text-rose-400 hover:bg-rose-500/20 shadow-xs justify-start"
              />
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Acciones Desktop */}
        <div className="hidden lg:flex items-center gap-2.5 shrink-0">
          <ConnectivityIndicator />
          {activeShift ? (
            <>
              <button
                type="button"
                onClick={onOpenSafeDrop}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-700 text-slate-800 dark:text-zinc-200 text-xs font-bold hover:bg-slate-200 dark:hover:bg-zinc-700 transition cursor-pointer"
                title="Registrar ingreso, gasto menor o sangría a bóveda"
              >
                <Banknote className="w-3.5 h-3.5" />
                <span>Mov. Caja</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenShiftModal('close')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold hover:bg-emerald-500/20 transition cursor-pointer"
                title="Ver resumen y cerrar caja"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Turno Abierto · Cerrar Caja</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => onOpenShiftModal('open')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs font-bold hover:bg-amber-500/20 transition cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Abrir Turno</span>
            </button>
          )}

          {staff && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-stone-100 dark:bg-zinc-800/80 border border-stone-200 dark:border-zinc-700/80 text-xs">
              <span className="font-mono font-bold uppercase text-[10px] text-stone-500 dark:text-zinc-400">
                {staff.role}:
              </span>
              <span className="font-bold text-stone-900 dark:text-zinc-200 truncate max-w-[110px]">
                {staff.full_name}
              </span>
            </div>
          )}

          <LogoutButton
            slug={slug}
            className="w-auto px-2.5 py-1.5 rounded-xl text-xs font-bold border border-rose-500/20 bg-rose-500/10 text-rose-700 dark:text-rose-400 hover:bg-rose-500/20 shadow-xs"
          />

          <div className="h-5 w-px bg-stone-200 dark:bg-zinc-800" />
          <ThemeToggle />
        </div>
      </header>

      {showDrawerCashAlert && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-3 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200">
            <span className="font-semibold">
              Efectivo en gaveta ({drawerCashPrimary.toFixed(2)} {baseCurrency}) superó el techo de seguridad (
              {drawerAlertThreshold?.toFixed(2)} {baseCurrency}).
            </span>
            <button
              type="button"
              onClick={onOpenSafeDrop}
              className="px-3 py-1 rounded-xl bg-amber-600 text-white font-bold hover:bg-amber-700 transition cursor-pointer"
            >
              Hacer Sangría a Bóveda
            </button>
          </div>
        </div>
      )}
    </>
  );
});

export function PosPrintableReceiptBody({
  completedSale,
  settings,
  posPaymentMethods,
  effectiveRate,
}: {
  completedSale: CompletedSale;
  settings: PosSettings;
  posPaymentMethods: PosPaymentMethod[];
  effectiveRate: number;
}) {
  const priCur = settings.primary_currency || 'USD';
  const priSym = getCurrencySymbol(priCur);
  const secCur =
    settings.secondary_currency && settings.secondary_currency !== priCur
      ? settings.secondary_currency
      : null;
  const secSym = secCur ? getCurrencySymbol(secCur) : '';
  const isVe = Boolean(settings.is_local_venezuela);
  return (
    <>
      <div className="text-center pb-2 border-b border-black">
        {settings.logo_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={settings.logo_url}
            alt={settings.business_name}
            className="w-12 h-12 object-contain mx-auto mb-1"
          />
        )}
        <h2 className="text-sm font-bold uppercase">{settings.business_name}</h2>
        <p className="text-[10px]">Punto de Venta Mostrador (POS-01)</p>
        <p className="text-[10px] mt-0.5">{completedSale.timestamp}</p>
      </div>
      <div className="py-2 border-b border-dashed border-black text-[10px] space-y-0.5">
        <p>
          <strong>Ticket:</strong> {completedSale.ticketRef}
        </p>
        <p>
          <strong>Cliente:</strong> {completedSale.customerName}
        </p>
        {completedSale.deliveryType === 'DINE_IN' && (
          <p>
            <strong>MESA / SALÓN:</strong> {completedSale.tableLabel || 'GENERAL'}
          </p>
        )}
        <p>
          <strong>Pago:</strong>{' '}
          {posPaymentMethods.find((m) => m.code === completedSale.paymentMethod)?.name ||
            completedSale.paymentMethod}
        </p>
      </div>
      <div className="py-2 border-b border-black space-y-1.5">
        {completedSale.items.map((it, idx) => (
          <div key={idx} className="flex justify-between items-start gap-3 text-[11px] leading-snug">
            <span className="flex-1 break-words whitespace-normal font-medium">
              {it.quantity}x {it.name}
            </span>
            <span className="shrink-0 font-bold tabular-nums">{priSym}{it.subtotal.toFixed(2)}</span>
          </div>
        ))}
      </div>
      <div className="pt-2 text-right">
        {completedSale.deliveryType === 'DELIVERY' && (
          <div className="flex justify-between text-[11px] font-bold py-0.5 border-t border-dashed border-black">
            <span>FLETE ({completedSale.deliveryZoneName || 'DELIVERY'}):</span>
            <span>+{priSym}{Number(completedSale.deliveryRate || 0).toFixed(2)}</span>
          </div>
        )}
        <p className="text-sm font-black">TOTAL {priCur}: {priSym}{completedSale.totalUsd.toFixed(2)}</p>
        {secCur && completedSale.totalSecondary != null && completedSale.totalSecondary > 0 && (
          <p className="text-xs font-bold font-mono">
            TOTAL {secCur}: {secSym}{' '}
            {completedSale.totalSecondary.toLocaleString('es-ES', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </p>
        )}
        {secCur && effectiveRate > 0 && (
          <p className="text-[9px] text-zinc-600 font-mono">
            {getRateLabel(isVe)}: {secSym} {effectiveRate.toFixed(2)} / {priCur}
          </p>
        )}
        {completedSale.cxcInfo && (
          <div className="py-1.5 border-t border-dashed border-black text-[10px] space-y-0.5 text-left">
            <p>
              <strong>MODALIDAD:</strong>{' '}
              {completedSale.cxcInfo.accountType === 'LAYAWAY'
                ? 'SISTEMA DE APARTADO'
                : completedSale.cxcInfo.accountType === 'BNPL_FINANCING'
                  ? `${getBnplLabel(isVe).toUpperCase()} (3 CUOTAS)`
                  : 'CRÉDITO DIRECTO'}
            </p>
            <p>
              <strong>INICIAL COBRADA EN CAJA:</strong> {priSym}
              {completedSale.cxcInfo.downPaymentUsd.toFixed(2)}
            </p>
            <p>
              <strong>SALDO PENDIENTE:</strong> {priSym}{completedSale.cxcInfo.balanceUsd.toFixed(2)}
            </p>
            <p>
              <strong>PLAZO ACORDADO:</strong> {completedSale.cxcInfo.termDays} DÍAS
            </p>
            {completedSale.cxcInfo.externalRef && (
              <p>
                <strong>REF. OPERACIÓN:</strong> {completedSale.cxcInfo.externalRef}
              </p>
            )}
            {completedSale.cxcInfo.accountType === 'LAYAWAY' && (
              <p className="text-[9px] pt-1 italic">
                * Mercancía en custodia física en tienda hasta su liquidación total.
              </p>
            )}
            {completedSale.cxcInfo.accountType === 'DIRECT_CREDIT' && (
              <div className="pt-2 text-center text-[9px]">
                <p>Firma de Conformidad del Cliente:</p>
                <p className="mt-4">_____________________________</p>
                <p>{completedSale.customerName}</p>
              </div>
            )}
          </div>
        )}
      </div>
      <div className="text-center pt-4 text-[9px] text-zinc-600">
        <p>¡Gracias por su compra en {settings.business_name}!</p>
<<<<<<< ours
        <p>MarketOS v4.0 · Offline-First Retail Core</p>
=======
        <p>Foxmart · Punto de Venta</p>
>>>>>>> theirs
      </div>
    </>
  );
}
