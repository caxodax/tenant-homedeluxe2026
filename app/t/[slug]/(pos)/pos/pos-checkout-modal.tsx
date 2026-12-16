'use client';

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { Banknote, CreditCard, Lock } from 'lucide-react';
import { ModalPortal } from '@/components/ui/modal-portal';
import type { AutoEmitDocMode } from '@/lib/fiscal/types';
import { getBnplLabel, getCurrencySymbol, getRateLabel } from '@/lib/utils';
import { PosCheckoutChangeCalc } from './pos-checkout-change-calc';
import type { PosCheckoutCreditSectionProps } from './pos-checkout-credit-section';
import {
  calculatePosTaxTotals,
  type AppliedDiscount,
  type PosCheckoutPayload,
  type PosPaymentMethod,
  type PosSettings,
  type TicketItem,
} from './pos-types';

const PosCheckoutCreditSection = dynamic<PosCheckoutCreditSectionProps>(
  () =>
    import('./pos-checkout-credit-section').then(
      (m) => m.PosCheckoutCreditSection
    ),
  { ssr: false }
);

interface PosCheckoutModalProps {
  isOpen: boolean;
  isProcessing: boolean;
  onClose: () => void;
  onConfirmSale: (payload: PosCheckoutPayload) => void;
  ticket: TicketItem[];
  settings: PosSettings;
  baseCurrency: string;
  currencySymbol: string;
  effectiveRate: number;
  posPaymentMethods: PosPaymentMethod[];
  defaultPaymentMethod: string;
  appliedDiscounts: AppliedDiscount[];
  posDeliveryRate: number;
  isCreditCxcActive: boolean;
  defaultPosDocType: AutoEmitDocMode;
  defaultCxcDocumentType: 'COMMERCIAL_NOTE' | 'FISCAL_INVOICE';
  customerName: string;
  customerPhone: string;
  onCustomerNameChange: (val: string) => void;
  onCustomerPhoneChange: (val: string) => void;
}

export function PosCheckoutModal({
  isOpen,
  isProcessing,
  onClose,
  onConfirmSale,
  ticket,
  settings,
  baseCurrency,
  currencySymbol,
  effectiveRate,
  posPaymentMethods,
  defaultPaymentMethod,
  appliedDiscounts,
  posDeliveryRate,
  isCreditCxcActive,
  defaultPosDocType,
  defaultCxcDocumentType,
  customerName,
  customerPhone,
  onCustomerNameChange,
  onCustomerPhoneChange,
}: PosCheckoutModalProps) {
  const [saleCategory, setSaleCategory] = useState<'IMMEDIATE' | 'CREDIT_CARTERA'>('IMMEDIATE');
  const [paymentMethod, setPaymentMethod] = useState<string>(defaultPaymentMethod);
  const [paymentRef, setPaymentRef] = useState('');
  const [tenderCurrency, setTenderCurrency] = useState<'BASE' | 'VES'>('BASE');
  const [tenderAmount, setTenderAmount] = useState('');
  const [posDocType, setPosDocType] = useState<AutoEmitDocMode>(defaultPosDocType);
  const [posTaxIdType, setPosTaxIdType] = useState(settings.is_local_venezuela ? 'V' : 'TAX');
  const [posTaxIdNumber, setPosTaxIdNumber] = useState('');
  const [cxcAccountType, setCxcAccountType] = useState<'LAYAWAY' | 'BNPL_FINANCING' | 'DIRECT_CREDIT'>('LAYAWAY');
  const [cxcDocumentType, setCxcDocumentType] = useState<'COMMERCIAL_NOTE' | 'FISCAL_INVOICE'>(
    defaultCxcDocumentType
  );

  const initialTax = useMemo(
    () =>
      calculatePosTaxTotals({
        ticket,
        settings,
        paymentMethod: defaultPaymentMethod,
        posDeliveryRate,
        appliedDiscounts,
        saleCategory: 'IMMEDIATE',
        cxcDocumentType: defaultCxcDocumentType,
        posDocType: defaultPosDocType,
      }),
    [
      ticket,
      settings,
      defaultPaymentMethod,
      posDeliveryRate,
      appliedDiscounts,
      defaultCxcDocumentType,
      defaultPosDocType,
    ]
  );

  const [cxcDownPaymentUsd, setCxcDownPaymentUsd] = useState<string>(() =>
    initialTax.finalTotal > 0 ? (initialTax.finalTotal * 0.4).toFixed(2) : ''
  );
  const [cxcDownPaymentMethod, setCxcDownPaymentMethod] = useState<string>('CASH_USD');
  const [cxcTermDays, setCxcTermDays] = useState<string>('30');
  const [cxcExternalRef, setCxcExternalRef] = useState<string>('');
  const [cxcDocType, setCxcDocType] = useState<'V' | 'J' | 'G' | 'E' | ''>(
    settings.is_local_venezuela ? 'V' : ''
  );
  const [cxcDocNumber, setCxcDocNumber] = useState<string>('');
  const [cxcNotes, setCxcNotes] = useState<string>('');

  const modalTax = useMemo(
    () =>
      calculatePosTaxTotals({
        ticket,
        settings,
        paymentMethod,
        posDeliveryRate,
        appliedDiscounts,
        saleCategory,
        cxcDocumentType,
        posDocType,
      }),
    [
      ticket,
      settings,
      paymentMethod,
      posDeliveryRate,
      appliedDiscounts,
      saleCategory,
      cxcDocumentType,
      posDocType,
    ]
  );

  const totalUsd = modalTax.finalTotal;
  const isLocalVe = Boolean(settings.is_local_venezuela);
  const secCur =
    settings.secondary_currency && settings.secondary_currency !== baseCurrency
      ? settings.secondary_currency
      : null;
  const secSym = secCur ? getCurrencySymbol(secCur) : '';
  const hasSecondary = Boolean(secCur && effectiveRate > 0);

  function handleConfirm() {
    onConfirmSale({
      saleCategory,
      paymentMethod,
      paymentRef,
      posDocType,
      posTaxIdType,
      posTaxIdNumber,
      cxcAccountType,
      cxcDocumentType,
      cxcDownPaymentUsd,
      cxcDownPaymentMethod,
      cxcTermDays,
      cxcExternalRef,
      cxcDocType,
      cxcDocNumber,
      cxcNotes,
      customerName,
      customerPhone,
      taxCalculations: modalTax,
    });
  }

  return (
    <ModalPortal
      isOpen={isOpen}
      onClose={() => !isProcessing && onClose()}
      closeOnBackdropClick={!isProcessing}
      closeOnEscape={!isProcessing}
      dialogClassName="print:hidden"
    >
      <div className="relative w-full max-w-lg max-h-[92dvh] flex flex-col bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 rounded-3xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        <div className="p-4 sm:p-5 flex items-center justify-between border-b border-slate-100 dark:border-zinc-800 shrink-0 bg-white dark:bg-[#121214]">
          <div className="flex items-center gap-3">
            {settings.logo_url ? (
              <div className="w-9 h-9 rounded-xl bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 flex items-center justify-center overflow-hidden shrink-0 shadow-xs">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={settings.logo_url}
                  alt={settings.business_name}
                  className="w-full h-full object-contain p-0.5"
                />
              </div>
            ) : (
              <div className="w-9 h-9 rounded-xl bg-lime-500/10 border border-lime-500/30 flex items-center justify-center text-lime-700 dark:text-lime-400 font-extrabold text-xs shrink-0">
                {settings.business_name?.charAt(0).toUpperCase() || 'POS'}
              </div>
            )}
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white leading-tight">
                Cobro en Mostrador · {settings.business_name}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400 font-mono">
                Terminal POS-01 · Operación Offline-First ({baseCurrency})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de cobro"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center justify-center text-sm font-bold cursor-pointer transition-colors"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-4">
          <div className="p-4 rounded-2xl bg-lime-500/10 border border-lime-500/20 text-center">
            <p className="text-xs font-bold uppercase tracking-wider text-lime-800 dark:text-lime-400">
              Monto Total a Recibir
            </p>
            <div className="flex items-baseline justify-center gap-2 mt-1 flex-wrap">
              <span className="text-3xl font-black font-mono text-lime-800 dark:text-lime-300">
                {currencySymbol}
                {totalUsd.toFixed(2)}
              </span>
              {hasSecondary && (
                <span className="text-lg font-bold font-mono text-emerald-700 dark:text-emerald-400">
                  / {secSym}{' '}
                  {(totalUsd * effectiveRate).toLocaleString('es-ES', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </span>
              )}
            </div>
            {hasSecondary && (
              <p className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 mt-1">
                {getRateLabel(isLocalVe)}: {secSym} {effectiveRate.toFixed(2)} / {baseCurrency}
              </p>
            )}
          </div>

          {isCreditCxcActive && (
            <div className="flex items-center p-1 bg-slate-100 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl">
              <button
                type="button"
                onClick={() => setSaleCategory('IMMEDIATE')}
                className={`flex-1 min-h-11 sm:min-h-0 py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                  saleCategory === 'IMMEDIATE'
                    ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Banknote className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>Contado (Inmediato)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSaleCategory('CREDIT_CARTERA');
                  if (customerName === 'Cliente Mostrador') onCustomerNameChange('');
                }}
                className={`flex-1 min-h-11 sm:min-h-0 py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                  saleCategory === 'CREDIT_CARTERA'
                    ? 'bg-white dark:bg-zinc-800 text-purple-700 dark:text-purple-300 shadow-xs font-black'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Lock className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                <span>Apartado / Crédito</span>
              </button>
            </div>
          )}

          {saleCategory === 'IMMEDIATE' ? (
            <>
              <PosCheckoutChangeCalc
                tenderCurrency={tenderCurrency}
                setTenderCurrency={setTenderCurrency}
                tenderAmount={tenderAmount}
                setTenderAmount={setTenderAmount}
                totalUsd={totalUsd}
                effectiveRate={effectiveRate}
                baseCurrency={baseCurrency}
                currencySymbol={currencySymbol}
                secondaryCurrency={secCur}
              />

              <div className="space-y-2.5 p-3 rounded-2xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-800 dark:text-zinc-200">
                    Comprobante ERP
                  </label>
                  <span className="text-[10px] font-semibold text-slate-500 dark:text-zinc-400">
                    {posDocType === 'DELIVERY_NOTE'
                      ? 'Sin IVA (0%)'
                      : posDocType === 'INVOICE'
                        ? 'Aplica IVA configurado'
                        : 'Solo ticket POS'}
                  </span>
                </div>
                {settings.billing_policy?.pos_allow_cashier_switch !== false ? (
                  <div
                    className={`grid grid-cols-1 gap-1.5 ${
                      settings.billing_policy?.pos_default_document === 'NONE'
                        ? 'sm:grid-cols-3'
                        : 'sm:grid-cols-2'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setPosDocType('DELIVERY_NOTE')}
                      className={`min-h-11 sm:min-h-0 py-2 px-2.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                        posDocType === 'DELIVERY_NOTE'
                          ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                          : 'bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300'
                      }`}
                    >
                      Nota de Entrega (0%)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPosDocType('INVOICE')}
                      className={`min-h-11 sm:min-h-0 py-2 px-2.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                        posDocType === 'INVOICE'
                          ? 'bg-blue-600 border-blue-600 text-white shadow-xs'
                          : 'bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300'
                      }`}
                    >
                      Factura Fiscal
                    </button>
                    {settings.billing_policy?.pos_default_document === 'NONE' && (
                      <button
                        type="button"
                        onClick={() => setPosDocType('NONE')}
                        className={`min-h-11 sm:min-h-0 py-2 px-2.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                          posDocType === 'NONE'
                            ? 'bg-slate-800 border-slate-800 text-white shadow-xs'
                            : 'bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300'
                        }`}
                      >
                        Solo Ticket
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs font-bold text-slate-700 dark:text-zinc-200">
                    {posDocType === 'DELIVERY_NOTE'
                      ? 'Nota de Entrega (Sin IVA) · Configurado'
                      : posDocType === 'INVOICE'
                        ? 'Factura Fiscal · Configurado'
                        : 'Solo Ticket POS · Configurado'}
                  </div>
                )}

                <div className="space-y-1.5 pt-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    Nombre / Razón Social
                  </label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => onCustomerNameChange(e.target.value)}
                    className="w-full px-3.5 py-2 bg-white dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl text-base sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
                    placeholder="Cliente Mostrador"
                  />
                </div>

                {posDocType === 'INVOICE' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {isLocalVe && (
                      <select
                        value={posTaxIdType}
                        onChange={(e) => setPosTaxIdType(e.target.value)}
                        aria-label="Tipo documento fiscal"
                        className="min-h-11 sm:min-h-0 sm:h-9 px-2 bg-white dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl text-base sm:text-xs font-bold text-slate-900 dark:text-white"
                      >
                        <option value="V">V</option>
                        <option value="J">J</option>
                        <option value="E">E</option>
                        <option value="G">G</option>
                        <option value="TAX">TAX</option>
                      </select>
                    )}
                    <input
                      type="text"
                      value={posTaxIdNumber}
                      onChange={(e) => setPosTaxIdNumber(e.target.value)}
                      placeholder={isLocalVe ? 'Cédula / RIF (opcional)' : 'Documento / Tax ID (opcional)'}
                      className={`${isLocalVe ? 'sm:col-span-2' : 'sm:col-span-3'} min-h-11 sm:min-h-0 sm:h-9 px-3 bg-white dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl text-base sm:text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20`}
                    />
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-800 dark:text-zinc-200">
                  Método de Pago
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {posPaymentMethods.map((pm) => {
                    const selected = paymentMethod === pm.code;
                    const isCash = pm.code.includes('CASH');
                    return (
                      <button
                        key={pm.code}
                        type="button"
                        onClick={() => setPaymentMethod(pm.code)}
                        className={`min-h-11 p-3 rounded-xl border flex flex-col items-center text-center gap-1.5 text-xs font-bold transition-all cursor-pointer ${
                          selected
                            ? 'bg-lime-500/15 border-lime-500 text-lime-700 dark:text-lime-400 ring-1 ring-lime-500/30'
                            : 'border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900'
                        }`}
                      >
                        {isCash ? (
                          <Banknote className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <CreditCard className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                        )}
                        <span className="line-clamp-1">{pm.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {paymentMethod === 'PAGO_MOVIL' &&
                (() => {
                  const currentPm = posPaymentMethods.find((m) => m.code === 'PAGO_MOVIL');
                  const pmData = currentPm?.pago_movil;
                  const details = currentPm?.details || [];
                  const bankVal =
                    pmData?.bank_name ||
                    details.find((d) => d.label.toLowerCase().includes('banco'))?.value;
                  const phoneVal =
                    pmData?.phone ||
                    details.find((d) => d.label.toLowerCase().includes('tel'))?.value;
                  const docVal =
                    pmData?.id_doc ||
                    details.find(
                      (d) =>
                        d.label.toLowerCase().includes('cedula') ||
                        d.label.toLowerCase().includes('rif')
                    )?.value;
                  const nameVal =
                    pmData?.beneficiary ||
                    details.find((d) => d.label.toLowerCase().includes('titular'))?.value ||
                    settings.business_name;
                  const totalVes = effectiveRate > 0 ? Number((totalUsd * effectiveRate).toFixed(2)) : 0;

                  return (
                    <div className="p-3.5 rounded-xl bg-lime-500/10 border border-lime-500/30 text-xs space-y-2 animate-in fade-in duration-150">
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-[11px] uppercase tracking-wider text-lime-800 dark:text-lime-300">
                          Datos del Comercio para Pago Móvil
                        </span>
                        {totalVes > 0 && (
                          <span className="font-mono font-black text-xs text-lime-900 dark:text-lime-200">
                            Bs.{' '}
                            {totalVes.toLocaleString('es-ES', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                        <div>
                          <span className="text-slate-500 dark:text-zinc-400 block text-[10px]">Banco:</span>
                          <span className="font-bold text-slate-900 dark:text-white truncate block">
                            {bankVal || 'No configurado'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-zinc-400 block text-[10px]">Teléfono:</span>
                          <span className="font-mono font-bold text-slate-900 dark:text-white block">
                            {phoneVal || 'No configurado'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-zinc-400 block text-[10px]">
                            Cédula / RIF:
                          </span>
                          <span className="font-mono font-bold text-slate-900 dark:text-white block">
                            {docVal || 'No configurado'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-zinc-400 block text-[10px]">Titular:</span>
                          <span className="font-medium text-slate-900 dark:text-white truncate block">
                            {nameVal}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })()}

              {!paymentMethod.includes('CASH') && (
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-800 dark:text-zinc-200">
                    Número de Referencia / Aprobación (Opcional)
                  </label>
                  <input
                    type="text"
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    placeholder="Ej: APROB-8492 o 123456"
                    className="w-full px-3.5 py-2 bg-slate-50 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 rounded-xl text-base sm:text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
                  />
                </div>
              )}
            </>
          ) : (
            <PosCheckoutCreditSection
              totalUsd={totalUsd}
              effectiveRate={effectiveRate}
              baseCurrency={baseCurrency}
              currencySymbol={currencySymbol}
              settings={settings}
              cxcAccountType={cxcAccountType}
              setCxcAccountType={setCxcAccountType}
              cxcDownPaymentUsd={cxcDownPaymentUsd}
              setCxcDownPaymentUsd={setCxcDownPaymentUsd}
              cxcDownPaymentMethod={cxcDownPaymentMethod}
              setCxcDownPaymentMethod={setCxcDownPaymentMethod}
              cxcTermDays={cxcTermDays}
              setCxcTermDays={setCxcTermDays}
              cxcExternalRef={cxcExternalRef}
              setCxcExternalRef={setCxcExternalRef}
              cxcDocType={cxcDocType}
              setCxcDocType={setCxcDocType}
              cxcDocNumber={cxcDocNumber}
              setCxcDocNumber={setCxcDocNumber}
              cxcDocumentType={cxcDocumentType}
              setCxcDocumentType={setCxcDocumentType}
              cxcNotes={cxcNotes}
              setCxcNotes={setCxcNotes}
              paymentRef={paymentRef}
              setPaymentRef={setPaymentRef}
              customerName={customerName}
              customerPhone={customerPhone}
              onCustomerNameChange={onCustomerNameChange}
              onCustomerPhoneChange={onCustomerPhoneChange}
            />
          )}
        </div>

        <div className="p-4 border-t border-slate-100 dark:border-zinc-800 bg-white/95 dark:bg-[#121214]/95 backdrop-blur-xs flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 min-h-11 py-3 px-4 rounded-xl border border-slate-200 dark:border-zinc-800 text-xs font-bold text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800 transition cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isProcessing}
            className={`flex-1 min-h-11 py-3 px-4 rounded-xl font-extrabold text-xs shadow-sm transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
              saleCategory === 'CREDIT_CARTERA'
                ? 'bg-purple-600 hover:bg-purple-700 text-white'
                : 'bg-lime-500 hover:bg-lime-600 text-black'
            }`}
          >
            {isProcessing
              ? 'Procesando...'
              : saleCategory === 'CREDIT_CARTERA'
                ? `Confirmar ${
                    cxcAccountType === 'LAYAWAY'
                      ? 'Apartado'
                      : cxcAccountType === 'BNPL_FINANCING'
                        ? getBnplLabel(isLocalVe)
                        : 'Crédito'
                  } (Inicial: ${currencySymbol}${Math.min(totalUsd, Math.max(0, parseFloat(cxcDownPaymentUsd) || 0)).toFixed(2)})`
                : `Confirmar y Cobrar (${currencySymbol}${totalUsd.toFixed(2)})`}
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}
