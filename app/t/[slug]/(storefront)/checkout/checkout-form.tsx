'use client';

import { useState, useEffect, useRef, useTransition } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, ArrowRight, Check, ShoppingBag } from 'lucide-react';
import { useCart } from '@/lib/cart/cart-store';
import { useHasMounted } from '@/lib/cart/use-cart-hydrated';
import { createStorefrontOrder } from '@/app/actions/storefront/create-order';
import { generateIdempotencyKey } from '@/lib/idempotency';
import type { TenantPaymentMethod } from '@/lib/payment-methods';
import { isValidCedulaOrRif, isValidVenezuelanMobile } from '@/lib/plugins/local-venezuela';
import type { CheckoutStoreOption, DeliveryZoneItem } from './checkout-types';
import { CheckoutOrderSummary } from './checkout-order-summary';
import { getCurrencySymbol } from '@/lib/utils';

const CheckoutDeliveryStep = dynamic(
  () => import('./checkout-delivery-step').then((m) => m.CheckoutDeliveryStep),
  { ssr: false }
);
const CheckoutPaymentStep = dynamic(
  () => import('./checkout-payment-step').then((m) => m.CheckoutPaymentStep),
  { ssr: false }
);
const CheckoutZonesGuideModal = dynamic(
  () => import('./checkout-zones-guide-modal').then((m) => m.CheckoutZonesGuideModal),
  { ssr: false }
);

interface CheckoutFormProps {
  slug: string;
  storeName: string;
  pickupAddress: string;
  paymentMethods: TenantPaymentMethod[];
  deliveryZones?: DeliveryZoneItem[];
  stores?: CheckoutStoreOption[];
  isDeliveryFleetActive?: boolean;
  exchangeRate?: number | null;
  primaryCurrency?: string;
  secondaryCurrency?: string | null;
  isLocalVenezuela?: boolean;
  igtfEnabled?: boolean;
  taxEnabled?: boolean;
  taxRate?: number;
  pricesIncludeTax?: boolean;
  proofUploadToken?: string;
}

function formatPhoneMask(raw: string, isVe: boolean): string {
  if (isVe) {
    let digits = raw.replace(/\D/g, '');
    if (digits.startsWith('58') && digits.length > 10) {
      digits = `0${digits.slice(2)}`;
    }
    digits = digits.slice(0, 11);
    if (digits.length === 0) return '';
    if (digits.length <= 4) return `(${digits}`;
    if (digits.length <= 7) return `(${digits.slice(0, 4)}) ${digits.slice(4)}`;
    return `(${digits.slice(0, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  const hasPlus = raw.trim().startsWith('+');
  const digits = raw.replace(/\D/g, '').slice(0, 15);
  if (!digits) return hasPlus ? '+' : '';
  const grouped = digits.replace(/(\d{1,3})(\d{0,3})(\d{0,4})(\d{0,5})/, (_, a, b, c, d) =>
    [a, b, c, d].filter(Boolean).join(' ')
  );
  return hasPlus ? `+${grouped}` : grouped;
}

function formatFiscalIdMask(raw: string, idType: string): string {
  if (idType === 'P') {
    return raw.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 16);
  }
  const digits = raw.replace(/\D/g, '').slice(0, 10);
  if (!digits) return '';
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function CheckoutForm({
  slug,
  storeName,
  pickupAddress,
  paymentMethods,
  deliveryZones = [],
  stores = [],
  isDeliveryFleetActive = false,
  exchangeRate,
  primaryCurrency = 'USD',
  secondaryCurrency = null,
  isLocalVenezuela,
  igtfEnabled,
  taxEnabled = true,
  taxRate = 16,
  pricesIncludeTax = false,
  proofUploadToken,
}: CheckoutFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3 | 4>(1);
  const [maxReachedStep, setMaxReachedStep] = useState<1 | 2 | 3 | 4>(1);
  const stepperRef = useRef<HTMLDivElement>(null);
  const idempotencyKeyRef = useRef<string | null>(null);

  const hasMounted = useHasMounted();
  const items = useCart((state) => state.items);
  const totalPrice = useCart((state) => state.getTotalPrice());
  const clearCart = useCart((state) => state.clearCart);

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [idType, setIdType] = useState<'V' | 'E' | 'J' | 'G' | 'P'>('V');
  const [idNumber, setIdNumber] = useState('');
  const [customerIdNumber, setCustomerIdNumber] = useState('');

  const [deliveryType, setDeliveryType] = useState<'PICKUP' | 'DELIVERY'>('PICKUP');
  const [selectedStoreId, setSelectedStoreId] = useState<string>(() => stores[0]?.id || '');
  useEffect(() => {
    if (stores.length <= 1 || typeof window === 'undefined') return;
    let active = true;
    const saved = window.localStorage.getItem(`marketos_store_${slug}`);
    if (saved && stores.some((s) => s.id === saved)) {
      void Promise.resolve().then(() => {
        if (active) setSelectedStoreId(saved);
      });
    }
    return () => {
      active = false;
    };
  }, [slug, stores]);
  const activeStore = stores.find((s) => s.id === selectedStoreId) || stores[0];
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryReferencePoint, setDeliveryReferencePoint] = useState('');
  const [selectedZoneId, setSelectedZoneId] = useState<string>(deliveryZones[0]?.id || '');
  const [showZonesGuideModal, setShowZonesGuideModal] = useState(false);
  const [gpsConsent, setGpsConsent] = useState(false);
  const [detectedCoords, setDetectedCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [resolvedZone, setResolvedZone] = useState<DeliveryZoneItem | null>(null);
  const [cashTendered, setCashTendered] = useState<string>('');

  const [paymentMethod, setPaymentMethod] = useState<string>(
    paymentMethods[0]?.code || 'CASH_USD'
  );
  const [paymentReference, setPaymentReference] = useState('');
  const [bankSource, setBankSource] = useState('');
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [proofHash, setProofHash] = useState<string | null>(null);
  const [proofReceipt, setProofReceipt] = useState<string | null>(null);
  const [isUploadingProof, setIsUploadingProof] = useState(false);
  const [notes, setNotes] = useState('');

  const selectedMethodObj = paymentMethods.find((m) => m.code === paymentMethod) || paymentMethods[0];
  const isPagoMovil = selectedMethodObj?.code === 'PAGO_MOVIL';
  const showProofSection = Boolean(
    selectedMethodObj?.requires_reference || selectedMethodObj?.requires_proof || isPagoMovil
  );

  const effectiveZoneId = selectedZoneId || deliveryZones[0]?.id || '';
  const selectedZone = deliveryZones.find((z) => z.id === effectiveZoneId) || resolvedZone;
  const deliveryRate =
    deliveryType === 'DELIVERY' ? (selectedZone ? Number(selectedZone.rate_primary) : 0) : 0;

  const isTaxActive = Boolean(taxEnabled);
  const activeTaxRate = Number(taxRate || 16) / 100;
  const isTaxIncluded = Boolean(pricesIncludeTax);

  let exemptSubtotal = 0;
  let taxableSubtotal = 0;

  items.forEach((item) => {
    const lineTotal = item.price_usd * item.quantity;
    if (item.is_tax_exempt) {
      exemptSubtotal += lineTotal;
    } else {
      taxableSubtotal += lineTotal;
    }
  });

  const vatAmountPrimary =
    !isTaxActive || activeTaxRate === 0
      ? 0
      : isTaxIncluded
        ? Number((taxableSubtotal - taxableSubtotal / (1 + activeTaxRate)).toFixed(2))
        : Number((taxableSubtotal * activeTaxRate).toFixed(2));

  const isCashForeignCurrency = paymentMethod === 'CASH_USD' || paymentMethod === 'CASH_EUR';
  const isIgtfApplicable = Boolean(
    isTaxActive && isLocalVenezuela && igtfEnabled && isCashForeignCurrency
  );
  const baseForIgtf = isTaxIncluded ? totalPrice : totalPrice + vatAmountPrimary;
  const igtfAmountPrimary = isIgtfApplicable ? Number((baseForIgtf * 0.03).toFixed(2)) : 0;

  const finalTotalPrimary = !isTaxActive
    ? Number((totalPrice + deliveryRate).toFixed(2))
    : isTaxIncluded
      ? Number((totalPrice + deliveryRate + igtfAmountPrimary).toFixed(2))
      : Number((totalPrice + vatAmountPrimary + igtfAmountPrimary + deliveryRate).toFixed(2));
  const effectiveRate = Number(exchangeRate || 0);
  const hasSecondary = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency && effectiveRate > 0);
  const finalTotalSecondary =
    hasSecondary ? Number((finalTotalPrimary * effectiveRate).toFixed(2)) : null;

  const currencySymbol = getCurrencySymbol(primaryCurrency);

  if (!hasMounted) {
    return (
      <div className="max-w-md mx-auto py-16 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-zinc-800 flex items-center justify-center mx-auto text-slate-400 animate-pulse">
          <ShoppingBag className="w-6 h-6" />
        </div>
        <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">Verificando pedido...</p>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="max-w-md mx-auto py-16 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-zinc-800 flex items-center justify-center mx-auto text-slate-500">
          <ShoppingBag className="w-6 h-6" />
        </div>
        <h2 className="text-xl font-bold text-slate-950 dark:text-white">
          No tienes productos en tu carrito
        </h2>
        <p className="text-sm text-slate-700 dark:text-zinc-300">
          Agrega productos desde la vitrina antes de pasar por caja.
        </p>
        <Link
          href={`/t/${slug}`}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-lime-500 hover:bg-lime-600 text-black font-extrabold text-sm transition"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Volver al Catálogo</span>
        </Link>
      </div>
    );
  }

  const cleanIdNumber = idType === 'P' ? idNumber.trim() : idNumber.replace(/\D/g, '');
  const resolvedFiscalId = isLocalVenezuela
    ? cleanIdNumber
      ? `${idType}-${cleanIdNumber}`
      : customerIdNumber.trim()
    : customerIdNumber.trim();

  function validateStep(step: 1 | 2 | 3): string | null {
    if (step === 1) {
      if (!customerName.trim()) {
        return 'Por favor indica tu nombre completo.';
      }
      if (!customerPhone.trim()) {
        return 'Por favor indica tu número de teléfono / WhatsApp.';
      }
      if (isLocalVenezuela) {
        const cleanPhone = customerPhone.replace(/\D/g, '');
        if (cleanPhone.length >= 10 && !isValidVenezuelanMobile(customerPhone)) {
          return 'El teléfono debe tener formato venezolano válido (0414, 0424, 0412, etc.).';
        }
        if (resolvedFiscalId && idType !== 'P' && !isValidCedulaOrRif(resolvedFiscalId)) {
          return 'El documento de identidad debe tener entre 6 y 9 dígitos numéricos válidos.';
        }
      }
      return null;
    }

    if (step === 2) {
      if (deliveryType === 'DELIVERY' && !deliveryAddress.trim()) {
        return 'Por favor indica tu dirección de entrega exacta para el servicio de delivery.';
      }
      return null;
    }

    if (selectedMethodObj?.requires_reference && !paymentReference.trim()) {
      return `Debes ingresar el número de referencia para ${selectedMethodObj.name}.`;
    }
    if ((selectedMethodObj?.requires_proof || isPagoMovil) && !proofUrl) {
      return `Debes adjuntar la captura del comprobante para ${selectedMethodObj?.name || 'este pago'}.`;
    }
    return null;
  }

  function scrollToStepper() {
    if (typeof window === 'undefined') return;
    stepperRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function goToStep(target: 1 | 2 | 3 | 4) {
    setError(null);
    if (target < currentStep) {
      setCurrentStep(target);
      scrollToStepper();
      return;
    }
    for (let s = currentStep; s < target; s++) {
      const stepErr = validateStep(s as 1 | 2 | 3);
      if (stepErr) {
        setCurrentStep(s as 1 | 2 | 3);
        setError(stepErr);
        scrollToStepper();
        return;
      }
    }
    setCurrentStep(target);
    setMaxReachedStep((prev) => (target > prev ? target : prev));
    scrollToStepper();
  }

  function handleNextStep() {
    if (currentStep < 4) {
      goToStep((currentStep + 1) as 2 | 3 | 4);
    }
  }

  function handlePrevStep() {
    if (currentStep > 1) {
      setError(null);
      setCurrentStep((currentStep - 1) as 1 | 2 | 3);
      scrollToStepper();
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    for (const stepNum of [1, 2, 3] as const) {
      const stepErr = validateStep(stepNum);
      if (stepErr) {
        setCurrentStep(stepNum);
        setError(stepErr);
        scrollToStepper();
        return;
      }
    }

    startTransition(async () => {
      try {
        const idempotencyKey =
          idempotencyKeyRef.current ??
          (idempotencyKeyRef.current = generateIdempotencyKey());
        const res = await createStorefrontOrder({
          slug,
          customer_name: customerName,
          customer_phone: customerPhone,
          customer_id_number: resolvedFiscalId.toUpperCase() || 'N/A',
          payment_method: paymentMethod,
          payment_reference: paymentReference.trim() || undefined,
          bank_source: bankSource.trim() || undefined,
          proof_image_url: proofUrl || undefined,
          proof_file_hash: proofHash || undefined,
          proof_receipt: proofReceipt || undefined,
          notes: notes || undefined,
          idempotency_key: idempotencyKey,
          delivery_type: deliveryType,
          store_id: selectedStoreId || undefined,
          delivery_address:
            deliveryType === 'DELIVERY'
              ? deliveryAddress.trim()
              : activeStore?.address || pickupAddress,
          delivery_zone_id:
            deliveryType === 'DELIVERY' ? effectiveZoneId || undefined : undefined,
          delivery_reference_point:
            deliveryType === 'DELIVERY'
              ? deliveryReferencePoint.trim() || undefined
              : undefined,
          delivery_latitude: detectedCoords?.lat,
          delivery_longitude: detectedCoords?.lng,
          delivery_accuracy: 10,
          delivery_gps_consent: gpsConsent,
          cash_tendered_primary:
            isCashForeignCurrency && cashTendered ? parseFloat(cashTendered) : undefined,
          cash_change_primary:
            isCashForeignCurrency && cashTendered && parseFloat(cashTendered) > finalTotalPrimary
              ? Number((parseFloat(cashTendered) - finalTotalPrimary).toFixed(2))
              : undefined,
          items: items.map((i) => ({
            product_id: i.product_id,
            product_name: i.variant_name ? `${i.product_name} (${i.variant_name})` : i.product_name,
            quantity: i.quantity,
            unit_price_primary: i.price_usd,
            variant_id: i.variant_id,
            metadata: {
              variant_id: i.variant_id,
              variant_name: i.variant_name,
              modifiers: i.selected_modifiers,
              prep_notes: i.prep_notes,
            },
          })),
        });

        idempotencyKeyRef.current = null;
        if (res.success && res.orderId) {
          clearCart();
          const tokenQuery = res.accessToken ? `?t=${encodeURIComponent(res.accessToken)}` : '';
          router.push(`/t/${slug}/order-success/${res.orderId}${tokenQuery}`);
        } else {
          setError(res.error || 'Ocurrió un error al procesar tu pedido');
        }
      } catch {
        setError('Error de conexión al procesar tu pedido. Intenta nuevamente.');
      }
    });
  }

  const wizardSteps: Array<{ id: 1 | 2 | 3 | 4; label: string; mobileOnly?: boolean }> = [
    { id: 1, label: 'Contacto' },
    { id: 2, label: 'Entrega' },
    { id: 3, label: 'Pago' },
    { id: 4, label: 'Confirmar', mobileOnly: true },
  ];

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-6 pb-20">
      <div className="flex items-center gap-3 pb-4 border-b border-slate-200 dark:border-zinc-800">
        <Link
          href={`/t/${slug}/cart`}
          aria-label="Volver al carrito"
          className="min-w-11 min-h-11 w-11 h-11 sm:w-10 sm:h-10 sm:min-w-0 sm:min-h-0 rounded-xl bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 flex items-center justify-center text-slate-700 dark:text-zinc-300 hover:text-slate-950 dark:hover:text-white transition"
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-950 dark:text-white tracking-tight">
            Checkout de Pedido
          </h1>
          <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">
            {deliveryType === 'DELIVERY'
              ? 'Despacho a domicilio'
              : 'Retiro en tienda física (Pick-up)'}{' '}
            · {storeName}
          </p>
        </div>
      </div>

      <div
        ref={stepperRef}
        className="p-4 sm:p-5 rounded-3xl bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 shadow-xs"
      >
        <div className="flex items-center justify-between gap-1 sm:gap-2">
          {wizardSteps.map((step, idx) => {
            const isActive = currentStep === step.id;
            const isCompleted =
              step.id < currentStep ||
              (step.id <= maxReachedStep && step.id !== currentStep && step.id < 4);
            const isReachable = step.id <= maxReachedStep + 1;
            const connectorDone = step.id < currentStep || step.id < maxReachedStep;

            return (
              <div
                key={step.id}
                className={`flex items-center ${idx < wizardSteps.length - 1 ? 'flex-1' : ''} ${
                  step.mobileOnly ? 'lg:hidden' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => goToStep(step.id)}
                  disabled={!isReachable}
                  className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 px-1 group flex flex-col items-center gap-1.5 shrink-0 cursor-pointer disabled:cursor-not-allowed focus:outline-none"
                  aria-current={isActive ? 'step' : undefined}
                >
                  <span
                    className={`w-9 h-9 rounded-full font-extrabold text-xs flex items-center justify-center transition-all ${
                      isCompleted
                        ? 'bg-lime-500 text-black shadow-xs'
                        : isActive
                          ? 'bg-slate-950 dark:bg-lime-500 text-white dark:text-black ring-4 ring-lime-500/25 shadow-sm'
                          : isReachable
                            ? 'bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 border border-slate-300 dark:border-zinc-700 group-hover:border-lime-500'
                            : 'bg-slate-100 dark:bg-zinc-900 text-slate-400 dark:text-zinc-600 border border-slate-200 dark:border-zinc-800'
                    }`}
                  >
                    {isCompleted ? <Check className="w-4 h-4 stroke-[3]" /> : step.id}
                  </span>
                  <span
                    className={`text-[11px] font-bold tracking-tight transition-colors ${
                      isActive
                        ? 'text-slate-950 dark:text-white'
                        : isCompleted
                          ? 'text-lime-700 dark:text-lime-400'
                          : 'text-slate-500 dark:text-zinc-500'
                    }`}
                  >
                    {step.label}
                  </span>
                </button>

                {idx < wizardSteps.length - 1 && (
                  <div
                    className={`h-0.5 flex-1 mx-1.5 sm:mx-3 -mt-5 rounded-full transition-colors ${
                      wizardSteps[idx + 1]?.mobileOnly ? 'lg:hidden' : ''
                    } ${connectorDone ? 'bg-lime-500' : 'bg-slate-200 dark:bg-zinc-800'}`}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/30 text-red-800 dark:text-red-300 text-sm font-semibold flex items-center gap-2.5">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div
          className={`${currentStep === 4 ? 'hidden lg:block' : 'block'} lg:col-span-7 xl:col-span-8 space-y-6`}
        >
          {currentStep === 1 && (
            <div className="p-5 sm:p-6 rounded-3xl bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 space-y-6 shadow-sm animate-in fade-in slide-in-from-right-2 duration-150">
              <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100 dark:border-zinc-800/80">
                <span className="w-6 h-6 rounded-full bg-lime-500 text-black font-extrabold text-xs flex items-center justify-center">
                  1
                </span>
                <h2 className="text-base font-extrabold text-slate-950 dark:text-white">
                  Datos de Contacto
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-6">
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-800 dark:text-zinc-200">
                    Nombre y Apellido *
                  </label>
                  <input
                    type="text"
                    required
                    autoComplete="name"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Ej. María González"
                    className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-base sm:text-sm font-medium text-slate-950 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
                  />
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-800 dark:text-zinc-200">
                    Teléfono / WhatsApp *
                  </label>
                  <input
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    required
                    value={customerPhone}
                    onChange={(e) =>
                      setCustomerPhone(formatPhoneMask(e.target.value, Boolean(isLocalVenezuela)))
                    }
                    placeholder={isLocalVenezuela ? '(0414) 000-0000' : '(+__) ___ ___ ____'}
                    className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-base sm:text-sm font-mono font-medium text-slate-950 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
                  />
                </div>

                {isLocalVenezuela ? (
                  <div className="space-y-2 sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-800 dark:text-zinc-200">
                      Cédula / RIF (Opcional · Emisión Fiscal)
                    </label>
                    <div className="flex gap-2 w-full max-w-full">
                      <select
                        value={idType}
                        onChange={(e) => {
                          const nextType = e.target.value as 'V' | 'E' | 'J' | 'G' | 'P';
                          setIdType(nextType);
                          setIdNumber((prev) => formatFiscalIdMask(prev, nextType));
                        }}
                        className="w-36 sm:w-40 h-11 shrink-0 px-2.5 sm:px-3 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-base sm:text-xs font-bold text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
                      >
                        <option value="V">V - Natural</option>
                        <option value="E">E - Extranjero</option>
                        <option value="J">J - Jurídico</option>
                        <option value="G">G - Gobierno</option>
                        <option value="P">P - Pasaporte</option>
                      </select>
                      <input
                        type="text"
                        inputMode={idType === 'P' ? 'text' : 'numeric'}
                        value={idNumber}
                        onChange={(e) => setIdNumber(formatFiscalIdMask(e.target.value, idType))}
                        placeholder={
                          idType === 'J' ? '30.123.456-7' : idType === 'P' ? 'AB1234567' : '18.456.123'
                        }
                        className="flex-1 min-w-0 h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-base sm:text-sm font-mono font-bold text-slate-950 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2 sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-800 dark:text-zinc-200">
                      Documento de Identidad / NIF (Opcional)
                    </label>
                    <input
                      type="text"
                      value={customerIdNumber}
                      onChange={(e) => setCustomerIdNumber(e.target.value)}
                      placeholder="ID / Tax ID"
                      className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-base sm:text-sm font-medium text-slate-950 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
                    />
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end mt-8 pt-6 border-t border-slate-100 dark:border-zinc-800/80">
                <button
                  type="button"
                  onClick={handleNextStep}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-lime-500 hover:bg-lime-600 text-black font-extrabold text-sm shadow-xs transition cursor-pointer active:scale-[0.99]"
                >
                  <span>Siguiente: Entrega</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {currentStep === 2 && (
            <CheckoutDeliveryStep
              slug={slug}
              deliveryType={deliveryType}
              setDeliveryType={setDeliveryType}
              pickupAddress={pickupAddress}
              activeStore={activeStore}
              stores={stores}
              selectedStoreId={selectedStoreId}
              setSelectedStoreId={setSelectedStoreId}
              isDeliveryFleetActive={isDeliveryFleetActive}
              deliveryZones={deliveryZones}
              effectiveZoneId={effectiveZoneId}
              setSelectedZoneId={setSelectedZoneId}
              selectedZone={selectedZone}
              currencySymbol={currencySymbol}
              primaryCurrency={primaryCurrency}
              deliveryAddress={deliveryAddress}
              setDeliveryAddress={setDeliveryAddress}
              deliveryReferencePoint={deliveryReferencePoint}
              setDeliveryReferencePoint={setDeliveryReferencePoint}
              notes={notes}
              setNotes={setNotes}
              detectedCoords={detectedCoords}
              onLocationResolved={(coords, zone) => {
                setDetectedCoords(coords);
                setGpsConsent(true);
                if (zone) {
                  setResolvedZone(zone);
                  setSelectedZoneId(zone.id);
                }
              }}
              onOpenZonesGuide={() => setShowZonesGuideModal(true)}
              onPrevStep={handlePrevStep}
              onNextStep={handleNextStep}
            />
          )}

          {(currentStep === 3 || currentStep === 4) && (
            <CheckoutPaymentStep
              slug={slug}
              paymentMethods={paymentMethods}
              paymentMethod={paymentMethod}
              setPaymentMethod={setPaymentMethod}
              selectedMethodObj={selectedMethodObj}
              isPagoMovil={isPagoMovil}
              showProofSection={showProofSection}
              deliveryType={deliveryType}
              isCashForeignCurrency={isCashForeignCurrency}
              cashTendered={cashTendered}
              setCashTendered={setCashTendered}
              currencySymbol={currencySymbol}
              primaryCurrency={primaryCurrency}
              secondaryCurrency={secondaryCurrency}
              finalTotalPrimary={finalTotalPrimary}
              finalTotalSecondary={finalTotalSecondary}
              effectiveRate={effectiveRate}
              isLocalVenezuela={Boolean(isLocalVenezuela)}
              paymentReference={paymentReference}
              setPaymentReference={setPaymentReference}
              bankSource={bankSource}
              setBankSource={setBankSource}
              proofUrl={proofUrl}
              proofHash={proofHash}
              isUploadingProof={isUploadingProof}
              setIsUploadingProof={setIsUploadingProof}
              proofUploadToken={proofUploadToken}
              onProofUploaded={(url, hash, receipt) => {
                setProofUrl(url);
                setProofHash(hash);
                setProofReceipt(receipt);
              }}
              onError={setError}
              onPrevStep={handlePrevStep}
              onNextStep={handleNextStep}
            />
          )}
        </div>

        <CheckoutOrderSummary
          currentStep={currentStep}
          goToStep={goToStep}
          onNextStep={handleNextStep}
          onPrevStep={handlePrevStep}
          customerName={customerName}
          customerPhone={customerPhone}
          deliveryType={deliveryType}
          deliveryAddress={deliveryAddress}
          activeStore={activeStore}
          selectedMethodObj={selectedMethodObj}
          paymentMethod={paymentMethod}
          paymentReference={paymentReference}
          items={items}
          currencySymbol={currencySymbol}
          primaryCurrency={primaryCurrency}
          secondaryCurrency={secondaryCurrency}
          isLocalVenezuela={Boolean(isLocalVenezuela)}
          totalPrice={totalPrice}
          isTaxActive={isTaxActive}
          taxableSubtotal={taxableSubtotal}
          exemptSubtotal={exemptSubtotal}
          activeTaxRate={activeTaxRate}
          vatAmountPrimary={vatAmountPrimary}
          taxRate={taxRate}
          isTaxIncluded={isTaxIncluded}
          isIgtfApplicable={isIgtfApplicable}
          igtfAmountPrimary={igtfAmountPrimary}
          selectedZone={selectedZone}
          deliveryRate={deliveryRate}
          finalTotalPrimary={finalTotalPrimary}
          finalTotalSecondary={finalTotalSecondary}
          isPending={isPending}
          isUploadingProof={isUploadingProof}
        />
      </div>

      {showZonesGuideModal && (
        <CheckoutZonesGuideModal
          deliveryZones={deliveryZones}
          effectiveZoneId={effectiveZoneId}
          currencySymbol={currencySymbol}
          primaryCurrency={primaryCurrency}
          onSelectZone={setSelectedZoneId}
          onClose={() => setShowZonesGuideModal(false)}
        />
      )}
    </form>
  );
}
