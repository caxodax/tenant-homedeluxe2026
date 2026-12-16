'use client';

import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  FileCheck2,
  Loader2,
  UploadCloud,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type { TenantPaymentMethod } from '@/lib/payment-methods';
import { PagoMovilCard } from '@/components/storefront/pago-movil-card';
import { BankTransferCard } from '@/components/storefront/bank-transfer-card';
import { toWebpFile, uploadTenantMedia } from '@/lib/media-client';
import { VENEZUELAN_BANKS } from '@/lib/plugins/local-venezuela';
import { getCurrencySymbol, getRateLabel } from '@/lib/utils';

async function computeSha256Hex(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function formatReferenceMask(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9-]/g, '').toUpperCase().slice(0, 24);
}

interface CheckoutPaymentStepProps {
  slug: string;
  paymentMethods: TenantPaymentMethod[];
  paymentMethod: string;
  setPaymentMethod: (code: string) => void;
  selectedMethodObj?: TenantPaymentMethod;
  isPagoMovil: boolean;
  showProofSection: boolean;
  deliveryType: 'PICKUP' | 'DELIVERY';
  isCashForeignCurrency: boolean;
  cashTendered: string;
  setCashTendered: (v: string) => void;
  currencySymbol: string;
  primaryCurrency: string;
  secondaryCurrency?: string | null;
  finalTotalPrimary: number;
  finalTotalSecondary: number | null;
  effectiveRate: number;
  isLocalVenezuela: boolean;
  paymentReference: string;
  setPaymentReference: (v: string) => void;
  bankSource: string;
  setBankSource: (v: string) => void;
  proofUrl: string | null;
  proofHash: string | null;
  isUploadingProof: boolean;
  setIsUploadingProof: (v: boolean) => void;
  proofUploadToken?: string;
  onProofUploaded: (url: string | null, hash: string | null, receipt: string | null) => void;
  onError: (msg: string | null) => void;
  onPrevStep: () => void;
  onNextStep: () => void;
}

export function CheckoutPaymentStep({
  slug,
  paymentMethods,
  paymentMethod,
  setPaymentMethod,
  selectedMethodObj,
  isPagoMovil,
  showProofSection,
  deliveryType,
  isCashForeignCurrency,
  cashTendered,
  setCashTendered,
  currencySymbol,
  primaryCurrency,
  secondaryCurrency = null,
  finalTotalPrimary,
  finalTotalSecondary,
  effectiveRate,
  isLocalVenezuela,
  paymentReference,
  setPaymentReference,
  bankSource,
  setBankSource,
  proofUrl,
  proofHash,
  isUploadingProof,
  setIsUploadingProof,
  proofUploadToken,
  onProofUploaded,
  onError,
  onPrevStep,
  onNextStep,
}: CheckoutPaymentStepProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  async function handleCopyValue(key: string, val: string) {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleProofUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      onError('El comprobante debe ser una imagen (PNG, JPG o WebP).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      onError('El comprobante supera el límite máximo de 5 MB.');
      return;
    }

    try {
      onError(null);
      setIsUploadingProof(true);

      const optimizedFile = await toWebpFile(file, 1200, 0.82);
      const sha256 = await computeSha256Hex(optimizedFile);

      const uploadRes = await uploadTenantMedia(
        optimizedFile,
        slug,
        'proofs',
        900,
        0.82,
        true,
        proofUploadToken
      );
      onProofUploaded(uploadRes.url, uploadRes.file_hash || sha256, uploadRes.proof_receipt || null);
      toast.success('Comprobante optimizado y adjuntado', {
        description: `Tamaño reducido de ${(file.size / 1024).toFixed(0)} KB a ${(optimizedFile.size / 1024).toFixed(0)} KB`,
      });
    } catch (err: unknown) {
      console.error('Error subiendo comprobante:', err);
      onError(err instanceof Error ? err.message : 'Error al subir la captura del comprobante.');
    } finally {
      setIsUploadingProof(false);
    }
  }

  const isSecondaryCustomMethod = Boolean(
    selectedMethodObj &&
      secondaryCurrency &&
      selectedMethodObj.currency?.toUpperCase() === secondaryCurrency.toUpperCase() &&
      selectedMethodObj.currency?.toUpperCase() !== primaryCurrency.toUpperCase() &&
      finalTotalSecondary
  );

  return (
    <div className="p-6 rounded-3xl bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 space-y-4 shadow-sm animate-in fade-in slide-in-from-right-2 duration-150">
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-zinc-800/80">
        <span className="w-6 h-6 rounded-full bg-lime-500 text-black font-extrabold text-xs flex items-center justify-center">
          3
        </span>
        <h2 className="text-base font-extrabold text-slate-950 dark:text-white">Método de Pago</h2>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {paymentMethods.map((pm) => {
          const isSelected = paymentMethod === pm.code;
          const isCash = pm.code.includes('CASH');
          const isTransfer = pm.requires_proof || pm.requires_reference;

          return (
            <button
              key={pm.code}
              type="button"
              onClick={() => setPaymentMethod(pm.code)}
              className={`p-4 rounded-2xl border text-left flex flex-col justify-between gap-2.5 transition-all cursor-pointer ${
                isSelected
                  ? 'border-lime-500 bg-lime-500/10 ring-1 ring-lime-500/30 shadow-xs'
                  : 'border-slate-300 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-900'
              }`}
            >
              <div className="flex items-center justify-between w-full">
                {isCash ? (
                  <Banknote className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
                ) : isTransfer ? (
                  <Building2 className="w-6 h-6 text-lime-600 dark:text-lime-400" />
                ) : (
                  <CreditCard className="w-6 h-6 text-blue-600 dark:text-blue-400" />
                )}
                <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded tenant-secondary-badge border">
                  {pm.currency}
                </span>
              </div>
              <div>
                <p className="text-sm font-extrabold text-slate-950 dark:text-white">{pm.name}</p>
                <p className="text-xs text-slate-700 dark:text-zinc-400 mt-0.5 line-clamp-2">
                  {pm.instructions ||
                    (pm.requires_proof ? 'Requiere comprobante y referencia' : 'Pago directo')}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {deliveryType === 'DELIVERY' && isCashForeignCurrency && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border-2 border-amber-500/30 space-y-2.5 animate-in fade-in duration-200">
          <div className="flex items-center gap-2">
            <Banknote className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="text-xs font-black uppercase tracking-wider text-amber-900 dark:text-amber-200">
              ¿Con cuánto vas a pagar? (Llevamos tu vuelto exacto)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-black font-mono text-slate-700 dark:text-zinc-300">
              {currencySymbol}
            </span>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min={finalTotalPrimary}
              value={cashTendered}
              onChange={(e) => setCashTendered(e.target.value)}
              placeholder={`Ej. ${(Math.ceil(finalTotalPrimary / 10) * 10 || 20).toFixed(2)}`}
              className="w-full min-h-11 sm:min-h-0 px-3.5 py-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-amber-300 dark:border-amber-700/60 text-base sm:text-sm font-mono font-black text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>
          {Number(cashTendered) > finalTotalPrimary ? (
            <p className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-400">
              ✓ Vuelto calculado para el chofer: {currencySymbol}
              {(Number(cashTendered) - finalTotalPrimary).toFixed(2)} {primaryCurrency}
            </p>
          ) : (
            <p className="text-[11px] text-slate-600 dark:text-zinc-400">
              Indica el billete con el que pagarás para que el repartidor lleve el cambio exacto.
            </p>
          )}
        </div>
      )}

      {isPagoMovil && selectedMethodObj ? (
        <PagoMovilCard
          data={selectedMethodObj.pago_movil}
          details={selectedMethodObj.details}
          amountBs={finalTotalSecondary || undefined}
          exchangeRate={effectiveRate}
        />
      ) : selectedMethodObj?.code === 'BANK_TRANSFER' ? (
        <BankTransferCard
          data={selectedMethodObj.bank_transfer}
          details={selectedMethodObj.details}
          currency={selectedMethodObj.currency}
          primaryCurrency={primaryCurrency}
          secondaryCurrency={secondaryCurrency}
          amountBs={finalTotalSecondary}
          amountUsd={finalTotalPrimary}
          exchangeRate={effectiveRate}
          instructions={selectedMethodObj.instructions}
        />
      ) : selectedMethodObj &&
        (selectedMethodObj.details.length > 0 || selectedMethodObj.instructions) ? (
        <div className="p-4 rounded-2xl tenant-secondary-surface border-l-4 border-lime-500 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-lime-400" />
              Datos para pagar con {selectedMethodObj.name}
            </p>
            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-white/10 border border-white/20">
              {selectedMethodObj.currency}
            </span>
          </div>

          {isSecondaryCustomMethod && finalTotalSecondary && (
            <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-between gap-3">
              <div>
                <span className="text-[10px] uppercase font-black text-amber-300 block">
                  {selectedMethodObj.currency === 'VES'
                    ? `Monto a transferir en Bolívares (${getRateLabel(isLocalVenezuela)})`
                    : `Monto a transferir en ${selectedMethodObj.currency} (${getRateLabel(isLocalVenezuela)})`}
                </span>
                <span className="text-lg font-black font-mono text-white">
                  {getCurrencySymbol(selectedMethodObj.currency)}{' '}
                  {finalTotalSecondary.toLocaleString('es-ES', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleCopyValue('monto-sec', finalTotalSecondary.toFixed(2))}
                className="min-h-11 sm:min-h-0 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold transition cursor-pointer flex items-center gap-1"
              >
                {copiedKey === 'monto-sec' ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>¡Copiado!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copiar {getCurrencySymbol(selectedMethodObj.currency)}</span>
                  </>
                )}
              </button>
            </div>
          )}

          {!isSecondaryCustomMethod && (
            <div className="p-3 rounded-xl bg-white/10 border border-white/20 flex items-center justify-between gap-3">
              <div>
                <span className="text-[10px] uppercase font-black opacity-80 block">
                  Monto a transferir ({primaryCurrency})
                </span>
                <span className="text-lg font-black font-mono text-white">
                  {currencySymbol}
                  {finalTotalPrimary.toFixed(2)} {primaryCurrency}
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleCopyValue('monto-pri', finalTotalPrimary.toFixed(2))}
                className="min-h-11 sm:min-h-0 px-3 py-1.5 rounded-lg bg-white/20 hover:bg-white/30 text-white text-xs font-extrabold transition cursor-pointer flex items-center gap-1"
              >
                {copiedKey === 'monto-pri' ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>¡Copiado!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copiar {currencySymbol}</span>
                  </>
                )}
              </button>
            </div>
          )}

          {selectedMethodObj.details.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {selectedMethodObj.details.map((d, idx) => (
                <div
                  key={idx}
                  className="p-2.5 rounded-xl bg-white/10 border border-white/15 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase opacity-80">{d.label}</p>
                    <p className="text-sm font-mono font-bold truncate">{d.value}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyValue(`${idx}-${d.label}`, d.value)}
                    className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 inline-flex items-center justify-center p-1.5 rounded-lg bg-white/10 hover:bg-white/20 transition cursor-pointer shrink-0"
                    title="Copiar dato"
                    aria-label={`Copiar ${d.label}`}
                  >
                    {copiedKey === `${idx}-${d.label}` ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              ))}
            </div>
          )}

          {selectedMethodObj.instructions && (
            <p className="text-xs opacity-90 leading-relaxed border-t border-white/10 pt-2 font-medium">
              {selectedMethodObj.instructions}
            </p>
          )}
        </div>
      ) : null}

      {showProofSection && (
        <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-6">
            {selectedMethodObj?.requires_reference && (
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-800 dark:text-zinc-200">
                  Número de Referencia Bancaria *
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(formatReferenceMask(e.target.value))}
                  placeholder="00123456"
                  className="w-full h-11 px-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-base sm:text-sm font-mono font-bold tracking-wider text-slate-950 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
                />
              </div>
            )}

            {isLocalVenezuela &&
              selectedMethodObj?.requires_reference &&
              (isPagoMovil ||
                selectedMethodObj.currency === 'VES' ||
                selectedMethodObj.currency === 'LOCAL') && (
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-800 dark:text-zinc-200">
                    Banco Emisor
                  </label>
                  <select
                    value={bankSource}
                    onChange={(e) => setBankSource(e.target.value)}
                    className="w-full h-11 px-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-base sm:text-sm font-medium text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
                  >
                    <option value="">Selecciona tu banco...</option>
                    {VENEZUELAN_BANKS.map((b) => (
                      <option key={b.code} value={b.name}>
                        {b.code} - {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
          </div>

          {(selectedMethodObj?.requires_proof || isPagoMovil) && (
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-800 dark:text-zinc-200 flex items-center justify-between">
                <span>Captura de Pantalla del Comprobante *</span>
                <span className="text-[10px] text-slate-700 dark:text-zinc-300 font-mono">
                  PNG, JPG hasta 5MB
                </span>
              </label>

              {proofUrl ? (
                <div className="p-3 rounded-2xl bg-white dark:bg-zinc-900 border border-emerald-500/40 flex items-center justify-between gap-2 w-full max-w-full overflow-hidden">
                  <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                    <div className="w-9 h-9 rounded-xl bg-emerald-500/15 flex items-center justify-center text-emerald-600 shrink-0">
                      <FileCheck2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-950 dark:text-white truncate">
                        Comprobante optimizado (WebP)
                      </p>
                      {proofHash && (
                        <p className="text-[10px] font-mono text-slate-600 dark:text-zinc-400 truncate max-w-[150px] sm:max-w-xs">
                          SHA: {proofHash.slice(0, 16)}...
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onProofUploaded(null, null, null)}
                    className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 inline-flex items-center justify-center p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 cursor-pointer"
                    title="Eliminar comprobante"
                    aria-label="Eliminar comprobante"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <label className="border-2 border-dashed border-slate-300 dark:border-zinc-800 hover:border-lime-500 rounded-2xl p-5 flex flex-col items-center justify-center gap-2 cursor-pointer transition bg-white dark:bg-zinc-900/50">
                  {isUploadingProof ? (
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-zinc-300">
                      <Loader2 className="w-5 h-5 animate-spin text-lime-500" />
                      <span>Procesando imagen y cifrado...</span>
                    </div>
                  ) : (
                    <>
                      <UploadCloud className="w-7 h-7 text-slate-600 dark:text-zinc-300" />
                      <span className="text-xs font-bold text-slate-800 dark:text-zinc-200">
                        Toca para subir captura o foto del comprobante
                      </span>
                    </>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    disabled={isUploadingProof}
                    onChange={handleProofUpload}
                    className="hidden"
                  />
                </label>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-between gap-3 mt-8 pt-6 border-t border-slate-100 dark:border-zinc-800/80">
        <button
          type="button"
          onClick={onPrevStep}
          className="min-h-11 inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 font-bold text-sm transition cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Anterior</span>
        </button>
        <button
          type="button"
          onClick={onNextStep}
          disabled={isUploadingProof}
          className="lg:hidden min-h-11 flex-1 inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-lime-500 hover:bg-lime-600 disabled:opacity-50 text-black font-extrabold text-sm shadow-xs transition cursor-pointer active:scale-[0.99]"
        >
          <span>Revisar y Confirmar</span>
          <ArrowRight className="w-4 h-4" />
        </button>
        <span className="hidden lg:inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="w-4 h-4" />
          <span>Listo para confirmar en el resumen →</span>
        </span>
      </div>
    </div>
  );
}
