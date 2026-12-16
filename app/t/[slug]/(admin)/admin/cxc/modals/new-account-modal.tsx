'use client';

import { useId, useState } from 'react';
import {
  AlertCircle,
  Layers,
  X,
  Lock,
  CreditCard,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ModalPortal } from '@/components/ui/modal-portal';
import { getBnplLabel, getCurrencySymbol } from '@/lib/utils';
import {
  sanitizeDecimalInput,
  parseDecimalForDb,
  sanitizeIntegerInput,
  sanitizePhoneInput,
  sanitizeDocNumberInput,
} from '@/lib/utils/input-sanitizers';
import type { CxcPluginConfig, StaffSeller } from '../cxc-types';

export function NewAccountModal({
  slug,
  sellers,
  primaryCurrency = 'USD',
  secondaryCurrency = '',
  exchangeRate,
  isLocalVenezuela = false,
  pluginConfig,
  onClose,
  onSuccess,
}: {
  slug: string;
  sellers: StaffSeller[];
  primaryCurrency?: string;
  secondaryCurrency?: string;
  exchangeRate: number;
  isLocalVenezuela?: boolean;
  pluginConfig: CxcPluginConfig;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const uid = useId();
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const bnplLabel = getBnplLabel(isLocalVenezuela);
  const [accountType, setAccountType] = useState<'DIRECT_CREDIT' | 'LAYAWAY' | 'BNPL_FINANCING'>('LAYAWAY');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [docType, setDocType] = useState<'V' | 'J' | 'G' | 'E'>('V');
  const [docNumber, setDocNumber] = useState('');
  const [sellerId, setSellerId] = useState(sellers[0]?.id || '');
  const [totalAmount, setTotalAmount] = useState('');
  const [downPayment, setDownPayment] = useState('');
  const [termDays, setTermDays] = useState(String(pluginConfig.layaway_validity_days || 30));
  const [documentType, setDocumentType] = useState<'COMMERCIAL_NOTE' | 'FISCAL_INVOICE'>('COMMERCIAL_NOTE');
  const [externalReference] = useState('');
  const [notes] = useState('');
  const [downPaymentMethod, setDownPaymentMethod] = useState('DIVISAS');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const numTotal = parseDecimalForDb(totalAmount);
  const numDown = parseDecimalForDb(downPayment);
  const financed = Math.max(0, Number((numTotal - numDown).toFixed(2)));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (numTotal <= 0) {
      setError('El monto total debe ser mayor a 0');
      return;
    }
    if (numDown > numTotal) {
      setError('La inicial no puede ser mayor al monto total');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    const fullIdNumber = docNumber.trim()
      ? isLocalVenezuela
        ? `${docType}-${docNumber.trim()}`
        : docNumber.trim()
      : undefined;

    try {
      const res = await fetch(`/api/admin/${slug}/cxc/accounts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_name: customerName.trim(),
          customer_phone: customerPhone.trim(),
          customer_id_number: fullIdNumber,
          seller_id: sellerId || undefined,
          account_type: accountType,
          document_type: documentType,
          original_amount_usd: numTotal,
          down_payment_usd: numDown,
          term_days: Number(termDays) || 15,
          financing_provider: accountType === 'BNPL_FINANCING' ? (isLocalVenezuela ? 'Cashea' : 'BNPL') : undefined,
          external_reference: externalReference.trim() || undefined,
          notes: notes.trim() || undefined,
          down_payment_method: numDown > 0 ? downPaymentMethod : undefined,
          down_payment_currency: primaryCurrency,
          down_payment_exchange_rate: exchangeRate,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Error al crear la cuenta');
      }

      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error inesperado');
    } finally {
      setIsSubmitting(false);
    }
  };

  const isFormDirty = Boolean(
    customerName.trim() ||
      customerPhone.trim() ||
      docNumber.trim() ||
      totalAmount.trim() ||
      downPayment.trim() ||
      accountType !== 'LAYAWAY'
  );

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !isSubmitting && onClose()}
      closeOnBackdropClick={!isSubmitting}
      closeOnEscape={!isSubmitting}
      isDirty={isFormDirty && !isSubmitting}
    >
      <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl w-full max-w-lg overflow-y-auto max-h-[90dvh] shadow-2xl animate-in fade-in zoom-in-95 duration-150 my-0 sm:my-6">
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              Abrir Cuenta de Crédito / Apartado
            </h3>
            <p className="text-[11px] text-slate-500">
              Registra una operación comercial con plazos y condiciones auditadas.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de nueva cuenta"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-zinc-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4">
          {error && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs rounded-xl flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Selector de Modalidad */}
          <div>
            <span className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1.5 block">
              Modalidad de Cartera
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  setAccountType('LAYAWAY');
                  setTermDays(String(pluginConfig.layaway_validity_days || 30));
                }}
                className={`p-3 rounded-2xl border text-center transition-all ${
                  accountType === 'LAYAWAY'
                    ? 'border-purple-600 bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 font-bold shadow-xs'
                    : 'border-slate-200 dark:border-zinc-800 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Lock className="w-4 h-4 mx-auto mb-1 text-purple-600" />
                <span className="text-xs block">Apartado</span>
                <span className="text-[9px] text-slate-400">Con custodia</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setAccountType('BNPL_FINANCING');
                  setTermDays('42');
                  setDocumentType('FISCAL_INVOICE');
                }}
                className={`p-3 rounded-2xl border text-center transition-all ${
                  accountType === 'BNPL_FINANCING'
                    ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 font-bold shadow-xs'
                    : 'border-slate-200 dark:border-zinc-800 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Layers className="w-4 h-4 mx-auto mb-1 text-sky-600" />
                <span className="text-xs block">{bnplLabel}</span>
                <span className="text-[9px] text-slate-400">3 Cuotas</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setAccountType('DIRECT_CREDIT');
                  setTermDays(String(pluginConfig.standard_term_days || 15));
                }}
                className={`p-3 rounded-2xl border text-center transition-all ${
                  accountType === 'DIRECT_CREDIT'
                    ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-bold shadow-xs'
                    : 'border-slate-200 dark:border-zinc-800 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <CreditCard className="w-4 h-4 mx-auto mb-1 text-blue-600" />
                <span className="text-xs block">Crédito Directo</span>
                <span className="text-[9px] text-slate-400">Acuerdo tienda</span>
              </button>
            </div>
          </div>

          {/* Datos del Cliente */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="sm:col-span-2">
              <Label htmlFor={`${uid}-customerName`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                Nombre Completo o Razón Social del Cliente *
              </Label>
              <Input
                id={`${uid}-customerName`}
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Ej. María Gómez o Comercial El Roble C.A."
                className="min-h-11 sm:min-h-0 sm:h-10 sm:text-xs"
                required
              />
            </div>

            <div>
              <Label htmlFor={`${uid}-customerPhone`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                Teléfono / WhatsApp * (Solo dígitos)
              </Label>
              <Input
                id={`${uid}-customerPhone`}
                type="tel"
                inputMode="tel"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(sanitizePhoneInput(e.target.value))}
                placeholder={isLocalVenezuela ? '04121234567' : '5512345678'}
                className="min-h-11 sm:min-h-0 sm:h-10 sm:text-xs font-mono"
                required
              />
            </div>

            <div>
              <Label htmlFor={`${uid}-docNumber`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                {isLocalVenezuela ? 'Cédula / RIF (Opcional)' : 'Documento / ID (Opcional)'}
              </Label>
              <div className="flex gap-1.5">
                {isLocalVenezuela && (
                  <select
                    aria-label="Tipo de documento del cliente"
                    value={docType}
                    onChange={(e) => setDocType(e.target.value as 'V' | 'J' | 'G' | 'E')}
                    className="min-w-[4.5rem] w-16 min-h-11 sm:min-h-0 sm:h-10 px-2 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-base sm:text-xs font-bold font-mono"
                  >
                    <option value="V">V-</option>
                    <option value="J">J-</option>
                    <option value="G">G-</option>
                    <option value="E">E-</option>
                  </select>
                )}
                <Input
                  id={`${uid}-docNumber`}
                  type="text"
                  inputMode={isLocalVenezuela ? 'numeric' : 'text'}
                  value={docNumber}
                  onChange={(e) =>
                    setDocNumber(
                      isLocalVenezuela
                        ? sanitizeDocNumberInput(e.target.value)
                        : e.target.value.replace(/[^a-zA-Z0-9.-]/g, '').slice(0, 24)
                    )
                  }
                  placeholder={isLocalVenezuela ? '18291029' : 'ID / NIT / Tax ID'}
                  className="min-h-11 sm:min-h-0 sm:h-10 sm:text-xs font-mono min-w-0 flex-1"
                />
              </div>
            </div>
          </div>

          {/* Montos y Plazos */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <Label htmlFor={`${uid}-totalAmount`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                Monto Total ({primarySymbol} {primaryCurrency}) *
              </Label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono font-bold text-slate-400">
                  {primarySymbol}
                </span>
                <Input
                  id={`${uid}-totalAmount`}
                  type="text"
                  inputMode="decimal"
                  value={totalAmount}
                  onChange={(e) => setTotalAmount(sanitizeDecimalInput(e.target.value, 2))}
                  placeholder="0.00"
                  className="pl-8 min-h-11 sm:min-h-0 sm:h-10 font-black font-mono bg-white dark:bg-zinc-950"
                  required
                />
              </div>
            </div>

            <div>
              <Label htmlFor={`${uid}-downPayment`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                Inicial Recibida ({primarySymbol} {primaryCurrency})
              </Label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono font-bold text-emerald-500">
                  {primarySymbol}
                </span>
                <Input
                  id={`${uid}-downPayment`}
                  type="text"
                  inputMode="decimal"
                  value={downPayment}
                  onChange={(e) => setDownPayment(sanitizeDecimalInput(e.target.value, 2))}
                  placeholder="0.00"
                  className="pl-8 min-h-11 sm:min-h-0 sm:h-10 font-black font-mono text-emerald-600 bg-white dark:bg-zinc-950"
                />
              </div>
            </div>

            <div>
              <Label htmlFor={`${uid}-termDays`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                Plazo (Días)
              </Label>
              <Input
                id={`${uid}-termDays`}
                type="text"
                inputMode="numeric"
                value={termDays}
                onChange={(e) => setTermDays(sanitizeIntegerInput(e.target.value))}
                placeholder="15"
                className="min-h-11 sm:min-h-0 sm:h-10 sm:text-xs font-mono"
                required
              />
            </div>

            <div>
              <Label htmlFor={`${uid}-documentType`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                Tipo de Emisión
              </Label>
              <select
                id={`${uid}-documentType`}
                value={documentType}
                onChange={(e) => setDocumentType(e.target.value as 'COMMERCIAL_NOTE' | 'FISCAL_INVOICE')}
                className="w-full min-h-11 sm:min-h-0 sm:h-10 px-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-base sm:text-xs"
              >
                <option value="COMMERCIAL_NOTE">Nota Comercial (No Fiscal)</option>
                <option value="FISCAL_INVOICE">Factura Fiscal (con IVA)</option>
              </select>
            </div>
          </div>

          {numDown > 0 && (
            <div className="p-3 bg-emerald-50/60 dark:bg-emerald-950/30 rounded-2xl border border-emerald-200/60 space-y-2">
              <Label htmlFor={`${uid}-downPaymentMethod`} className="text-xs font-bold text-emerald-800 dark:text-emerald-300 block">
                Cobro de Inicial en Mostrador ({primarySymbol}{numDown.toFixed(2)})
              </Label>
              <select
                id={`${uid}-downPaymentMethod`}
                value={downPaymentMethod}
                onChange={(e) => setDownPaymentMethod(e.target.value)}
                className="w-full min-h-11 sm:min-h-0 sm:h-10 px-3 rounded-xl border border-emerald-300 bg-white dark:bg-zinc-950 text-base sm:text-xs font-semibold"
              >
                <option value="DIVISAS">Efectivo Divisas ({primarySymbol} {primaryCurrency})</option>
                <option value="ZELLE">Zelle ({primaryCurrency})</option>
                <option value="BINANCE">Binance USDT</option>
                {isLocalVenezuela && <option value="PAGO_MOVIL">Pago Móvil ({secondaryCurrency || 'VES'})</option>}
                <option value="PUNTO_VENTA">Punto de Venta</option>
              </select>
            </div>
          )}

          <div>
            <Label htmlFor={`${uid}-sellerId`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
              Vendedor / Asesor Comercial
            </Label>
            <select
              id={`${uid}-sellerId`}
              value={sellerId}
              onChange={(e) => setSellerId(e.target.value)}
              className="w-full min-h-11 sm:min-h-0 sm:h-10 px-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-base sm:text-xs font-semibold"
            >
              <option value="">-- Sin asesor asignado --</option>
              {sellers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name} ({s.role})
                </option>
              ))}
            </select>
          </div>

          <div className="bg-slate-50 dark:bg-zinc-950 p-3 rounded-2xl border text-xs flex justify-between font-mono">
            <span className="text-slate-500">Saldo a financiar/cobrar:</span>
            <span className="font-black text-slate-900 dark:text-white">{primarySymbol}{financed.toFixed(2)}</span>
          </div>

          <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              className="min-h-11 sm:min-h-0 sm:h-10 px-4 text-xs font-semibold"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting || numTotal <= 0}
              className="min-h-11 sm:min-h-0 sm:h-10 px-5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-xs"
            >
              {isSubmitting ? 'Registrando...' : 'Abrir Cuenta'}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
