'use client';

import { CreditCard, Hash, Layers, Lock } from 'lucide-react';
import {
  sanitizeDecimalInput,
  sanitizeDocNumberInput,
  sanitizePhoneInput,
} from '@/lib/utils/input-sanitizers';
import { getBnplLabel, getCurrencySymbol } from '@/lib/utils';
import type { PosSettings } from './pos-types';

export interface PosCheckoutCreditSectionProps {
  totalUsd: number;
  effectiveRate: number;
  baseCurrency: string;
  currencySymbol: string;
  settings: PosSettings;
  cxcAccountType: 'LAYAWAY' | 'BNPL_FINANCING' | 'DIRECT_CREDIT';
  setCxcAccountType: (next: 'LAYAWAY' | 'BNPL_FINANCING' | 'DIRECT_CREDIT') => void;
  cxcDownPaymentUsd: string;
  setCxcDownPaymentUsd: (next: string) => void;
  cxcDownPaymentMethod: string;
  setCxcDownPaymentMethod: (next: string) => void;
  cxcTermDays: string;
  setCxcTermDays: (next: string) => void;
  cxcExternalRef: string;
  setCxcExternalRef: (next: string) => void;
  cxcDocType: 'V' | 'J' | 'G' | 'E' | '';
  setCxcDocType: (next: 'V' | 'J' | 'G' | 'E' | '') => void;
  cxcDocNumber: string;
  setCxcDocNumber: (next: string) => void;
  cxcDocumentType: 'COMMERCIAL_NOTE' | 'FISCAL_INVOICE';
  setCxcDocumentType: (next: 'COMMERCIAL_NOTE' | 'FISCAL_INVOICE') => void;
  cxcNotes: string;
  setCxcNotes: (next: string) => void;
  paymentRef: string;
  setPaymentRef: (next: string) => void;
  customerName: string;
  customerPhone: string;
  onCustomerNameChange: (val: string) => void;
  onCustomerPhoneChange: (val: string) => void;
}

export function PosCheckoutCreditSection({
  totalUsd,
  effectiveRate,
  baseCurrency,
  currencySymbol,
  settings,
  cxcAccountType,
  setCxcAccountType,
  cxcDownPaymentUsd,
  setCxcDownPaymentUsd,
  cxcDownPaymentMethod,
  setCxcDownPaymentMethod,
  cxcTermDays,
  setCxcTermDays,
  cxcExternalRef,
  setCxcExternalRef,
  cxcDocType,
  setCxcDocType,
  cxcDocNumber,
  setCxcDocNumber,
  cxcDocumentType,
  setCxcDocumentType,
  cxcNotes,
  setCxcNotes,
  paymentRef,
  setPaymentRef,
  customerName,
  customerPhone,
  onCustomerNameChange,
  onCustomerPhoneChange,
}: PosCheckoutCreditSectionProps) {
  const isLocalVe = Boolean(settings.is_local_venezuela);
  const secCur =
    settings.secondary_currency && settings.secondary_currency !== baseCurrency
      ? settings.secondary_currency
      : null;
  const secSym = secCur ? getCurrencySymbol(secCur) : '';
  const hasSecondary = Boolean(secCur && effectiveRate > 0);
  const downNum = Math.min(totalUsd, Math.max(0, parseFloat(cxcDownPaymentUsd) || 0));
  const balanceNum = Math.max(0, totalUsd - downNum);
  const downSec = hasSecondary ? downNum * effectiveRate : 0;
  const balanceSec = hasSecondary ? balanceNum * effectiveRate : 0;

  return (
    <div className="space-y-4 animate-in fade-in duration-150">
      <div>
        <label className="text-xs font-bold text-slate-800 dark:text-zinc-200 mb-1.5 block">
          Modalidad de Cartera
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => {
              setCxcAccountType('LAYAWAY');
              setCxcTermDays('30');
              setCxcDownPaymentUsd((totalUsd * 0.3).toFixed(2));
            }}
            className={`min-h-11 p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
              cxcAccountType === 'LAYAWAY'
                ? 'border-purple-500 bg-purple-500/15 text-purple-800 dark:text-purple-300 font-bold ring-1 ring-purple-500/30'
                : 'border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-900'
            }`}
          >
            <Lock className="w-4 h-4 mx-auto mb-1 text-purple-600 dark:text-purple-400" />
            <span className="text-xs block leading-tight">Apartado</span>
            <span className="text-[9px] text-slate-400 block mt-0.5">Custodia</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setCxcAccountType('BNPL_FINANCING');
              setCxcTermDays('30');
              setCxcDownPaymentUsd((totalUsd * 0.4).toFixed(2));
              setCxcDocumentType('FISCAL_INVOICE');
            }}
            className={`min-h-11 p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
              cxcAccountType === 'BNPL_FINANCING'
                ? 'border-sky-500 bg-sky-500/15 text-sky-800 dark:text-sky-300 font-bold ring-1 ring-sky-500/30'
                : 'border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-900'
            }`}
          >
            <Layers className="w-4 h-4 mx-auto mb-1 text-sky-600 dark:text-sky-400" />
            <span className="text-xs block leading-tight">{getBnplLabel(isLocalVe)}</span>
            <span className="text-[9px] text-slate-400 block mt-0.5">3 cuotas</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setCxcAccountType('DIRECT_CREDIT');
              setCxcTermDays('15');
              setCxcDownPaymentUsd('');
            }}
            className={`min-h-11 p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
              cxcAccountType === 'DIRECT_CREDIT'
                ? 'border-blue-500 bg-blue-500/15 text-blue-800 dark:text-blue-300 font-bold ring-1 ring-blue-500/30'
                : 'border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-900'
            }`}
          >
            <CreditCard className="w-4 h-4 mx-auto mb-1 text-blue-600 dark:text-blue-400" />
            <span className="text-xs block leading-tight">Crédito</span>
            <span className="text-[9px] text-slate-400 block mt-0.5">Directo</span>
          </button>
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-bold text-slate-800 dark:text-zinc-200">
            Inicial a Cobrar en Caja ({baseCurrency})
          </label>
          <div className="flex items-center gap-1 text-[10px] font-bold">
            <button
              type="button"
              onClick={() => setCxcDownPaymentUsd((totalUsd * 0.3).toFixed(2))}
              className="min-h-11 sm:min-h-0 px-2.5 sm:px-2 py-1 sm:py-0.5 rounded-md bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-300 cursor-pointer"
            >
              30%
            </button>
            <button
              type="button"
              onClick={() => setCxcDownPaymentUsd((totalUsd * 0.4).toFixed(2))}
              className="min-h-11 sm:min-h-0 px-2.5 sm:px-2 py-1 sm:py-0.5 rounded-md bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-300 cursor-pointer"
            >
              40%
            </button>
            <button
              type="button"
              onClick={() => setCxcDownPaymentUsd((totalUsd * 0.5).toFixed(2))}
              className="min-h-11 sm:min-h-0 px-2.5 sm:px-2 py-1 sm:py-0.5 rounded-md bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-300 cursor-pointer"
            >
              50%
            </button>
            <button
              type="button"
              onClick={() => setCxcDownPaymentUsd('0')}
              className="min-h-11 sm:min-h-0 px-2.5 sm:px-2 py-1 sm:py-0.5 rounded-md bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-500 cursor-pointer"
            >
              {currencySymbol}0
            </button>
          </div>
        </div>

        <div className="relative">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono font-bold text-emerald-600 dark:text-emerald-400">
            {currencySymbol}
          </span>
          <input
            aria-label={`Inicial en caja (${baseCurrency})`}
            type="text"
            inputMode="decimal"
            value={cxcDownPaymentUsd}
            onChange={(e) => setCxcDownPaymentUsd(sanitizeDecimalInput(e.target.value))}
            placeholder="0.00"
            className="w-full pl-8 pr-3.5 py-2.5 bg-white dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl text-base sm:text-sm font-mono font-black text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-3 bg-slate-50 dark:bg-zinc-900/80 rounded-2xl border border-slate-200/80 dark:border-zinc-800 text-xs">
          <div>
            <span className="text-[10px] uppercase font-bold text-slate-400 block">
              Entrada en Caja Hoy
            </span>
            <span className="text-base font-black font-mono text-emerald-600 dark:text-emerald-400">
              {currencySymbol}
              {downNum.toFixed(2)}
            </span>
            {downSec > 0 && (
              <span className="text-[10px] font-mono text-slate-400 block">
                ≈ {secSym}{' '}
                {downSec.toLocaleString('es-ES', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
            )}
          </div>
          <div className="text-right">
            <span className="text-[10px] uppercase font-bold text-slate-400 block">
              Saldo a Cartera / CxC
            </span>
            <span className="text-base font-black font-mono text-purple-600 dark:text-purple-400">
              {currencySymbol}
              {balanceNum.toFixed(2)}
            </span>
            {balanceSec > 0 && (
              <span className="text-[10px] font-mono text-slate-400 block">
                ≈ {secSym}{' '}
                {balanceSec.toLocaleString('es-ES', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
            )}
          </div>
        </div>

        {downNum > 0 && (
          <div className="space-y-1.5 p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20">
            <label className="text-[11px] font-bold text-emerald-900 dark:text-emerald-300 block">
              Método de Cobro de la Inicial ({currencySymbol}
              {downNum.toFixed(2)})
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                aria-label="Método de cobro de la inicial"
                value={cxcDownPaymentMethod}
                onChange={(e) => setCxcDownPaymentMethod(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-zinc-950 text-base sm:text-xs font-bold font-mono"
              >
                <option value="CASH_USD">💵 Efectivo ({baseCurrency})</option>
                {isLocalVe && <option value="PAGO_MOVIL">📲 Pago Móvil (Bs)</option>}
                <option value="CARD">💳 Punto / Tarjeta</option>
                <option value="ZELLE">Zelle ({baseCurrency})</option>
                <option value="BINANCE">Binance USDT</option>
              </select>
              <input
                aria-label="Referencia de cobro inicial"
                type="text"
                value={paymentRef}
                onChange={(e) => setPaymentRef(e.target.value)}
                placeholder="Ref. inicial (opcional)"
                className="w-full px-3 py-2 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-zinc-950 text-base sm:text-xs font-mono"
              />
            </div>
          </div>
        )}
      </div>

      {cxcAccountType === 'BNPL_FINANCING' && (
        <div className="p-3 bg-sky-500/10 border border-sky-500/20 rounded-2xl space-y-2 text-xs">
          <div className="flex items-center gap-1.5 text-sky-800 dark:text-sky-300 font-bold">
            <Layers className="w-4 h-4 shrink-0" />
            <span>Venta {getBnplLabel(isLocalVe)} (Financiamiento 3 Cuotas)</span>
          </div>
          <div>
            <label className="text-[11px] font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
              Código de Aprobación {getBnplLabel(isLocalVe)} * (OTP / Solicitud)
            </label>
            <div className="relative">
              <Hash className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-sky-500" />
              <input
                type="text"
                value={cxcExternalRef}
                onChange={(e) => setCxcExternalRef(e.target.value)}
                placeholder={isLocalVe ? 'Ej. CSH-88492' : 'Ej. REF-88492'}
                className="w-full pl-9 pr-3 py-2 bg-white dark:bg-zinc-950 border border-sky-300 dark:border-sky-800 rounded-xl text-base sm:text-xs font-mono font-bold"
                required
              />
            </div>
          </div>
        </div>
      )}

      {cxcAccountType === 'LAYAWAY' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          <div>
            <label className="text-[11px] font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
              Vigencia de Custodia
            </label>
            <select
              aria-label="Vigencia de custodia del apartado"
              value={cxcTermDays}
              onChange={(e) => setCxcTermDays(e.target.value)}
              className="w-full px-3 py-2 bg-white dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl text-base sm:text-xs font-semibold"
            >
              <option value="15">15 días de apartado</option>
              <option value="30">30 días de apartado</option>
              <option value="45">45 días de apartado</option>
              <option value="60">60 días de apartado</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
              Ubicación en Almacén
            </label>
            <input
              type="text"
              value={cxcNotes}
              onChange={(e) => setCxcNotes(e.target.value)}
              placeholder="Ej: Estante A-04"
              className="w-full px-3 py-2 bg-white dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl text-base sm:text-xs"
            />
          </div>
        </div>
      )}

      {cxcAccountType === 'DIRECT_CREDIT' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          <div>
            <label className="text-[11px] font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
              Plazo de Crédito
            </label>
            <select
              aria-label="Plazo de crédito directo"
              value={cxcTermDays}
              onChange={(e) => setCxcTermDays(e.target.value)}
              className="w-full px-3 py-2 bg-white dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl text-base sm:text-xs font-semibold"
            >
              <option value="7">7 días (Semanal)</option>
              <option value="15">15 días (Quincenal)</option>
              <option value="30">30 días (Mensual)</option>
              <option value="45">45 días</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
              Tipo de Emisión
            </label>
            <select
              aria-label="Tipo de emisión para crédito"
              value={cxcDocumentType}
              onChange={(e) =>
                setCxcDocumentType(e.target.value as 'COMMERCIAL_NOTE' | 'FISCAL_INVOICE')
              }
              disabled={settings.billing_policy?.pos_allow_cashier_switch === false}
              className="w-full px-3 py-2 bg-white dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl text-base sm:text-xs font-semibold disabled:opacity-60"
            >
              <option value="COMMERCIAL_NOTE">Nota de Entrega (Sin IVA)</option>
              <option value="FISCAL_INVOICE">Factura Fiscal</option>
            </select>
          </div>
        </div>
      )}

      <div className="space-y-2.5 pt-1 border-t border-slate-100 dark:border-zinc-800">
        <div className="space-y-1">
          <label className="text-xs font-bold text-slate-800 dark:text-zinc-200">
            Nombre Completo o Razón Social *
          </label>
          <input
            type="text"
            value={customerName}
            onChange={(e) => onCustomerNameChange(e.target.value)}
            placeholder="Ej. María Gómez o Comercial El Roble"
            className="w-full px-3.5 py-2 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl text-base sm:text-xs text-slate-900 dark:text-white font-medium focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
            required
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label className="text-xs font-bold text-slate-800 dark:text-zinc-200 mb-1 block">
              Teléfono / WhatsApp * (Solo dígitos)
            </label>
            <input
              type="tel"
              inputMode="numeric"
              value={customerPhone}
              onChange={(e) => onCustomerPhoneChange(sanitizePhoneInput(e.target.value))}
              placeholder={isLocalVe ? '04121234567' : '5512345678'}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl text-base sm:text-xs font-mono text-slate-900 dark:text-white"
              required
            />
          </div>

          <div>
            <label className="text-xs font-bold text-slate-800 dark:text-zinc-200 mb-1 block">
              {isLocalVe ? 'Cédula / RIF (Opcional)' : 'Documento / ID (Opcional)'}
            </label>
            <div className="flex gap-1.5">
              {isLocalVe && (
                <select
                  aria-label="Prefijo de documento"
                  value={cxcDocType}
                  onChange={(e) => setCxcDocType(e.target.value as 'V' | 'J' | 'G' | 'E')}
                  className="w-14 px-1.5 py-2 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-base sm:text-xs font-mono font-bold"
                >
                  <option value="V">V-</option>
                  <option value="J">J-</option>
                  <option value="G">G-</option>
                  <option value="E">E-</option>
                </select>
              )}
              <input
                aria-label="Número de documento de identidad"
                type="text"
                inputMode={isLocalVe ? 'numeric' : 'text'}
                value={cxcDocNumber}
                onChange={(e) =>
                  setCxcDocNumber(
                    isLocalVe
                      ? sanitizeDocNumberInput(e.target.value)
                      : e.target.value.replace(/[^a-zA-Z0-9.-]/g, '').slice(0, 24)
                  )
                }
                placeholder={isLocalVe ? '18291029' : 'ID / NIT / Tax ID'}
                className="flex-1 min-w-0 px-2.5 py-2 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl text-base sm:text-xs font-mono"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
