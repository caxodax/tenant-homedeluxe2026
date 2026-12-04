'use client';

import { useState, useEffect, useRef, useTransition } from 'react';
import { useCart } from '@/lib/cart/cart-store';
import { useHasMounted } from '@/lib/cart/use-cart-hydrated';
import { createStorefrontOrder } from '@/app/actions/storefront/create-order';
import { useRouter } from 'next/navigation';
import { 
  Store, Banknote, CreditCard, ShieldCheck, 
  ArrowLeft, ArrowRight, CheckCircle2, AlertCircle, ShoppingBag,
  UploadCloud, Loader2, X, Copy, Check, Building2, FileCheck2,
  Bike, MapPin, Navigation, Compass, RefreshCw, HelpCircle
} from 'lucide-react';
import { toast } from 'sonner';
import Link from 'next/link';
import type { TenantPaymentMethod } from '@/lib/payment-methods';
import { PagoMovilCard } from '@/components/storefront/pago-movil-card';
import { BankTransferCard } from '@/components/storefront/bank-transfer-card';
import { uploadTenantMedia, toWebpFile } from '@/lib/media-client';
import {
  VENEZUELAN_BANKS,
  isValidCedulaOrRif,
  isValidVenezuelanMobile,
  formatBs,
} from '@/lib/plugins/local-venezuela';

interface DeliveryZoneItem {
  id: string;
  name: string;
  description: string | null;
  center_lat: number | null;
  center_lng: number | null;
  radius_km: number;
  rate_primary: number;
  estimated_time: string;
}

interface CheckoutFormProps {
  slug: string;
  storeName: string;
  pickupAddress: string;
  paymentMethods: TenantPaymentMethod[];
  deliveryZones?: DeliveryZoneItem[];
  stores?: Array<{ id: string; name: string; address: string; is_default: boolean }>;
  isDeliveryFleetActive?: boolean;
  exchangeRate?: number | null;
  primaryCurrency?: string;
  isLocalVenezuela?: boolean;
  igtfEnabled?: boolean;
  taxEnabled?: boolean;
  taxRate?: number;
  pricesIncludeTax?: boolean;
}

async function computeSha256Hex(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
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

function formatReferenceMask(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9-]/g, '').toUpperCase().slice(0, 24);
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
  isLocalVenezuela,
  igtfEnabled,
  taxEnabled = true,
  taxRate = 16,
  pricesIncludeTax = false,
}: CheckoutFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3 | 4>(1);
  const [maxReachedStep, setMaxReachedStep] = useState<1 | 2 | 3 | 4>(1);
  const stepperRef = useRef<HTMLDivElement>(null);

  const hasMounted = useHasMounted();
  const items = useCart((state) => state.items);
  const totalPrice = useCart((state) => state.getTotalPrice());
  const clearCart = useCart((state) => state.clearCart);

  // Datos del Cliente
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [idType, setIdType] = useState<'V' | 'E' | 'J' | 'G' | 'P'>('V');
  const [idNumber, setIdNumber] = useState('');
  const [customerIdNumber, setCustomerIdNumber] = useState('');

  // Modo de entrega (Pick-up o Delivery)
  const [deliveryType, setDeliveryType] = useState<'PICKUP' | 'DELIVERY'>('PICKUP');
  const [selectedStoreId, setSelectedStoreId] = useState<string>(() => stores[0]?.id || '');
  useEffect(() => {
    if (stores.length <= 1 || typeof window === 'undefined') return;
    const saved = window.localStorage.getItem(`marketos_store_${slug}`);
    if (saved && stores.some((s) => s.id === saved)) setSelectedStoreId(saved);
  }, [slug, stores]);
  const activeStore = stores.find((s) => s.id === selectedStoreId) || stores[0];
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryReferencePoint, setDeliveryReferencePoint] = useState('');
  const [selectedZoneId, setSelectedZoneId] = useState<string>(deliveryZones[0]?.id || '');
  const [showZonesGuideModal, setShowZonesGuideModal] = useState(false);
  const [gpsConsent, setGpsConsent] = useState(false);
  const [isDetectingGps, setIsDetectingGps] = useState(false);
  const [detectedCoords, setDetectedCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [resolvedZone, setResolvedZone] = useState<DeliveryZoneItem | null>(null);
  const [cashTendered, setCashTendered] = useState<string>('');

  // Método de Pago
  const [paymentMethod, setPaymentMethod] = useState<string>(
    paymentMethods[0]?.code || 'CASH_USD'
  );
  const [paymentReference, setPaymentReference] = useState('');
  const [bankSource, setBankSource] = useState('');
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [proofHash, setProofHash] = useState<string | null>(null);
  const [isUploadingProof, setIsUploadingProof] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [notes, setNotes] = useState('');

  const selectedMethodObj = paymentMethods.find((m) => m.code === paymentMethod) || paymentMethods[0];
  const isPagoMovil = selectedMethodObj?.code === 'PAGO_MOVIL';
  const showProofSection = Boolean(
    selectedMethodObj?.requires_reference || selectedMethodObj?.requires_proof || isPagoMovil
  );

  // Zona seleccionada y tarifa de delivery
  useEffect(() => {
    if (!selectedZoneId && deliveryZones.length > 0) {
      setSelectedZoneId(deliveryZones[0].id);
    }
  }, [deliveryZones, selectedZoneId]);

  const selectedZone = deliveryZones.find((z) => z.id === selectedZoneId) || resolvedZone;
  const deliveryRate = deliveryType === 'DELIVERY' ? (selectedZone ? Number(selectedZone.rate_primary) : 0) : 0;

  // Cálculos de impuestos Core (IVA/Sales Tax) e IGTF 3% (Plugin VE)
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

  const vatAmountPrimary = !isTaxActive || activeTaxRate === 0
    ? 0
    : isTaxIncluded
      ? Number((taxableSubtotal - taxableSubtotal / (1 + activeTaxRate)).toFixed(2))
      : Number((taxableSubtotal * activeTaxRate).toFixed(2));

  const isCashForeignCurrency = paymentMethod === 'CASH_USD' || paymentMethod === 'CASH_EUR';
  const isIgtfApplicable = Boolean(isTaxActive && isLocalVenezuela && igtfEnabled && isCashForeignCurrency);
  const baseForIgtf = isTaxIncluded ? totalPrice : totalPrice + vatAmountPrimary;
  const igtfAmountPrimary = isIgtfApplicable ? Number((baseForIgtf * 0.03).toFixed(2)) : 0;

  const finalTotalPrimary = !isTaxActive
    ? Number((totalPrice + deliveryRate).toFixed(2))
    : isTaxIncluded
      ? Number((totalPrice + deliveryRate + igtfAmountPrimary).toFixed(2))
      : Number((totalPrice + vatAmountPrimary + igtfAmountPrimary + deliveryRate).toFixed(2));
  const effectiveRate = Number(exchangeRate || 0);
  const finalTotalSecondary = effectiveRate > 0 ? Number((finalTotalPrimary * effectiveRate).toFixed(2)) : null;

  const currencySymbol = primaryCurrency === 'EUR' ? '€' : '$';

  // Detección automática por GPS
  const handleDetectLocation = () => {
    if (!navigator.geolocation) {
      toast.error('Tu navegador no soporta geolocalización');
      return;
    }
    setIsDetectingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setDetectedCoords({ lat, lng });
        setGpsConsent(true);
        try {
          const res = await fetch(`/api/tenant/${slug}/delivery/resolve-zone?lat=${lat}&lng=${lng}`);
          const data = await res.json();
          if (data.success && data.found && data.zone) {
            setResolvedZone(data.zone);
            setSelectedZoneId(data.zone.id);
            toast.success(`Zona detectada: ${data.zone.name}`, {
              description: `Distancia: ${data.zone.distance_km || 0} km · Tarifa: ${currencySymbol}${Number(data.zone.rate_primary).toFixed(2)}`,
            });
          } else {
            toast.warning('Ubicación fuera de las zonas registradas', {
              description: 'Puedes seleccionar manualmente tu zona de entrega abajo.',
            });
          }
        } catch {
          toast.error('No se pudo resolver la zona por GPS automáticamente');
        } finally {
          setIsDetectingGps(false);
        }
      },
      (err) => {
        setIsDetectingGps(false);
        console.warn('Geolocation error:', err.message);
        toast.info('No pudimos acceder a tu GPS. Por favor selecciona tu zona manualmente.');
      },
      { timeout: 10000, enableHighAccuracy: true }
    );
  };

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
      setError('El comprobante debe ser una imagen (PNG, JPG o WebP).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('El comprobante supera el límite máximo de 5 MB.');
      return;
    }

    try {
      setError(null);
      setIsUploadingProof(true);

      // Optimización Ponytail Ultra: compresión y conversión automática a WebP
      const optimizedFile = await toWebpFile(file, 1200, 0.82);
      const sha256 = await computeSha256Hex(optimizedFile);
      setProofHash(sha256);

      const uploadRes = await uploadTenantMedia(optimizedFile, slug, 'proofs');
      setProofUrl(uploadRes.url);
      toast.success('Comprobante optimizado y adjuntado', {
        description: `Tamaño reducido de ${(file.size / 1024).toFixed(0)} KB a ${(optimizedFile.size / 1024).toFixed(0)} KB`,
      });
    } catch (err: unknown) {
      console.error('Error subiendo comprobante:', err);
      setError(err instanceof Error ? err.message : 'Error al subir la captura del comprobante.');
    } finally {
      setIsUploadingProof(false);
    }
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
        notes: notes || undefined,
        delivery_type: deliveryType,
        store_id: selectedStoreId || undefined,
        delivery_address: deliveryType === 'DELIVERY' ? deliveryAddress.trim() : (activeStore?.address || pickupAddress),
        delivery_zone_id: deliveryType === 'DELIVERY' ? (selectedZoneId || undefined) : undefined,
        delivery_reference_point: deliveryType === 'DELIVERY' ? (deliveryReferencePoint.trim() || undefined) : undefined,
        delivery_latitude: detectedCoords?.lat,
        delivery_longitude: detectedCoords?.lng,
        delivery_accuracy: 10,
        delivery_gps_consent: gpsConsent,
        cash_tendered_primary: isCashForeignCurrency && cashTendered ? parseFloat(cashTendered) : undefined,
        cash_change_primary: isCashForeignCurrency && cashTendered && parseFloat(cashTendered) > finalTotalPrimary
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

      if (res.success && res.orderId) {
        clearCart();
        router.push(`/t/${slug}/order-success/${res.orderId}`);
      } else {
        setError(res.error || 'Ocurrió un error al procesar tu pedido');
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
          className="w-10 h-10 rounded-xl bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 flex items-center justify-center text-slate-700 dark:text-zinc-300 hover:text-slate-950 dark:hover:text-white transition"
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-950 dark:text-white tracking-tight">
            Checkout de Pedido
          </h1>
          <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">
            {deliveryType === 'DELIVERY' ? 'Despacho a domicilio' : 'Retiro en tienda física (Pick-up)'} · {storeName}
          </p>
        </div>
      </div>

      {/* Indicador de Progreso por Pasos (3 pasos en Desktop + Resumen lateral / 4 pasos en Móvil) */}
      <div
        ref={stepperRef}
        className="p-4 sm:p-5 rounded-3xl bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 shadow-xs"
      >
        <div className="flex items-center justify-between gap-1 sm:gap-2">
          {wizardSteps.map((step, idx) => {
            const isActive = currentStep === step.id;
            const isCompleted = step.id < currentStep || (step.id <= maxReachedStep && step.id !== currentStep && step.id < 4);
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
                  className="group flex flex-col items-center gap-1.5 shrink-0 cursor-pointer disabled:cursor-not-allowed focus:outline-none"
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
        {/* Formulario por Pasos (7-8 cols en desktop; oculto en paso 4 móvil) */}
        <div className={`${currentStep === 4 ? 'hidden lg:block' : 'block'} lg:col-span-7 xl:col-span-8 space-y-6`}>
          {/* SECCIÓN 1: DATOS DEL COMPRADOR */}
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
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-sm font-medium text-slate-950 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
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
                  onChange={(e) => setCustomerPhone(formatPhoneMask(e.target.value, Boolean(isLocalVenezuela)))}
                  placeholder={isLocalVenezuela ? '(0414) 000-0000' : '(+__) ___ ___ ____'}
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-sm font-mono font-medium text-slate-950 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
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
                      className="w-28 sm:w-36 h-11 shrink-0 px-2 sm:px-3 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-xs font-bold text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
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
                      placeholder={idType === 'J' ? '30.123.456-7' : idType === 'P' ? 'AB1234567' : '18.456.123'}
                      className="flex-1 min-w-0 h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-sm font-mono font-bold text-slate-950 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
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
                    className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-sm font-medium text-slate-950 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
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

          {/* SECCIÓN 2: TIPO DE ENTREGA (PICK-UP vs DELIVERY) */}
          {currentStep === 2 && (
          <div className="p-6 rounded-3xl bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 space-y-4 shadow-sm animate-in fade-in slide-in-from-right-2 duration-150">
            <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-zinc-800/80">
              <span className="w-6 h-6 rounded-full bg-lime-500 text-black font-extrabold text-xs flex items-center justify-center">
                2
              </span>
              <h2 className="text-base font-extrabold text-slate-950 dark:text-white">
                Método de Entrega
              </h2>
            </div>

            {/* Selector Pick-up vs Delivery */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setDeliveryType('PICKUP')}
                className={`p-4 rounded-2xl border text-left flex flex-col justify-between gap-2.5 transition-all cursor-pointer ${
                  deliveryType === 'PICKUP'
                    ? 'border-lime-500 bg-lime-500/10 ring-1 ring-lime-500/30 shadow-xs'
                    : 'border-slate-300 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-900'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <Store className="w-6 h-6 text-lime-600 dark:text-lime-400" />
                  <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
                    Gratis
                  </span>
                </div>
                <div>
                  <p className="text-sm font-extrabold text-slate-950 dark:text-white">Retiro en Mostrador (Pick-up)</p>
                  <p className="text-xs text-slate-700 dark:text-zinc-400 mt-0.5">
                    {activeStore?.address || pickupAddress}
                  </p>
                </div>
              </button>

              {isDeliveryFleetActive && (
                <button
                  type="button"
                  onClick={() => setDeliveryType('DELIVERY')}
                  className={`p-4 rounded-2xl border text-left flex flex-col justify-between gap-2.5 transition-all cursor-pointer ${
                    deliveryType === 'DELIVERY'
                      ? 'border-lime-500 bg-lime-500/10 ring-1 ring-lime-500/30 shadow-xs'
                      : 'border-slate-300 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-900'
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <Bike className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
                    <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-lime-500/15 text-lime-700 dark:text-lime-400 border border-lime-500/30">
                      Flota Propia
                    </span>
                  </div>
                  <div>
                    <p className="text-sm font-extrabold text-slate-950 dark:text-white">Delivery a Domicilio</p>
                    <p className="text-xs text-slate-700 dark:text-zinc-400 mt-0.5">
                      {selectedZone ? `${selectedZone.name} · ${currencySymbol}${Number(selectedZone.rate_primary).toFixed(2)}` : 'Tarifa calculada según zona'}
                    </p>
                  </div>
                </button>
              )}
            </div>

            {/* Selector de Sucursal para Pick-up (Solo Multisede) */}
            {deliveryType === 'PICKUP' && stores.length > 1 && (
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 space-y-2 animate-in fade-in duration-200">
                <label className="text-xs font-bold text-slate-800 dark:text-zinc-200 block">
                  Selecciona la sucursal para retirar tu pedido:
                </label>
                <select
                  value={selectedStoreId}
                  onChange={(e) => setSelectedStoreId(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 text-sm font-semibold text-slate-900 dark:text-zinc-100 focus:outline-none"
                >
                  {stores.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.name} — {st.address}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Campos condicionales para Delivery */}
            {deliveryType === 'DELIVERY' && (
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 space-y-4 animate-in fade-in duration-200">
                {/* Botón de Geolocalización GPS */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700">
                  <div className="flex items-center gap-2">
                    <Navigation className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="text-xs font-bold text-slate-800 dark:text-zinc-200">
                      {detectedCoords ? 'Ubicación GPS fijada satelitalmente' : 'Detectar zona exacta automáticamente'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleDetectLocation}
                    disabled={isDetectingGps}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/25 font-bold text-xs transition cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    {isDetectingGps ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Detectando...</span>
                      </>
                    ) : (
                      <>
                        <Compass className="w-3.5 h-3.5" />
                        <span>Usar mi GPS</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Selector de Zona Manual con Cobertura y Guía de Sectores */}
                {deliveryZones.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <label className="text-xs font-bold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                        <span>Zona de Entrega / Municipio *</span>
                        {selectedZone && (
                          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                            Tarifa: {currencySymbol}{Number(selectedZone.rate_primary).toFixed(2)}
                          </span>
                        )}
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowZonesGuideModal(true)}
                        className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 hover:underline inline-flex items-center gap-1 transition cursor-pointer"
                      >
                        <HelpCircle className="w-3.5 h-3.5" />
                        <span>¿Qué zona cubre mi dirección?</span>
                      </button>
                    </div>

                    <div className="relative">
                      <select
                        value={selectedZoneId}
                        onChange={(e) => setSelectedZoneId(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-xs font-semibold text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500 shadow-xs"
                      >
                        {deliveryZones.map((zone) => (
                          <option key={zone.id} value={zone.id}>
                            {zone.name} — {currencySymbol}{Number(zone.rate_primary).toFixed(2)} {primaryCurrency} {zone.estimated_time ? `(${zone.estimated_time})` : ''} {zone.description ? `· Cubre: ${zone.description}` : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Tarjeta Visual de Cobertura Activa (Inmediatamente visible) */}
                    {selectedZone && (
                      <div className="p-3 sm:p-3.5 rounded-xl bg-gradient-to-br from-emerald-50/80 via-white to-slate-50 dark:from-emerald-950/25 dark:via-zinc-900/60 dark:to-zinc-900/40 border border-emerald-200/90 dark:border-emerald-800/50 shadow-xs transition-all animate-in fade-in duration-200">
                        <div className="flex items-start gap-2.5">
                          <div className="w-7 h-7 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 mt-0.5">
                            <MapPin className="w-4 h-4" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-1 mb-1.5">
                              <span className="text-xs font-extrabold text-slate-900 dark:text-zinc-100 flex items-center gap-1.5">
                                <span>Cobertura: {selectedZone.name}</span>
                              </span>
                              <div className="flex items-center gap-2 text-[10px] font-mono text-emerald-700 dark:text-emerald-400 font-semibold">
                                {selectedZone.estimated_time && (
                                  <span>⏱️ {selectedZone.estimated_time}</span>
                                )}
                                {selectedZone.radius_km > 0 && (
                                  <span>📍 Radio: {Number(selectedZone.radius_km).toFixed(1)} km</span>
                                )}
                              </div>
                            </div>

                            {selectedZone.description ? (
                              <div className="text-xs text-slate-700 dark:text-zinc-300 font-medium leading-relaxed bg-white/80 dark:bg-zinc-800/60 p-2.5 rounded-lg border border-emerald-100 dark:border-emerald-900/40">
                                <span className="font-bold text-slate-900 dark:text-white block mb-0.5 text-[11px] uppercase tracking-wide">
                                  Sectores y avenidas incluidas:
                                </span>
                                {selectedZone.description}
                              </div>
                            ) : (
                              <p className="text-xs text-slate-500 dark:text-zinc-400 italic">
                                Cobertura perimetral estándar dentro del radio de despacho de la tienda ({Number(selectedZone.radius_km || 5).toFixed(1)} km).
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Dirección Exacta */}
                <div className="space-y-2 pt-2">
                  <label className="block text-xs font-bold text-slate-800 dark:text-zinc-200">
                    Dirección de Entrega Exacta *
                  </label>
                  <input
                    type="text"
                    required={deliveryType === 'DELIVERY'}
                    value={deliveryAddress}
                    onChange={(e) => setDeliveryAddress(e.target.value)}
                    placeholder="Calle, avenida, edificio / casa, piso o apartamento"
                    className="w-full h-11 px-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-sm font-medium text-slate-950 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
                  />
                </div>

                {/* Punto de Referencia */}
                <div className="space-y-2 pt-2">
                  <label className="block text-xs font-bold text-slate-800 dark:text-zinc-200">
                    Punto de Referencia (Opcional)
                  </label>
                  <input
                    type="text"
                    value={deliveryReferencePoint}
                    onChange={(e) => setDeliveryReferencePoint(e.target.value)}
                    placeholder="Ej. Frente a la panadería, portón blanco..."
                    className="w-full h-11 px-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-sm font-medium text-slate-950 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
                  />
                </div>
              </div>
            )}

            <div className="space-y-2 pt-3">
              <label className="block text-xs font-bold text-slate-800 dark:text-zinc-200">
                Instrucciones o Notas adicionales (Opcional)
              </label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Observaciones de empaque o entrega..."
                rows={2}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-sm text-slate-950 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
              />
            </div>

            <div className="flex items-center justify-between gap-3 mt-8 pt-6 border-t border-slate-100 dark:border-zinc-800/80">
              <button
                type="button"
                onClick={handlePrevStep}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 font-bold text-sm transition cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Anterior</span>
              </button>
              <button
                type="button"
                onClick={handleNextStep}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-lime-500 hover:bg-lime-600 text-black font-extrabold text-sm shadow-xs transition cursor-pointer active:scale-[0.99]"
              >
                <span>Siguiente: Pago</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
          )}

          {/* SECCIÓN 3: MÉTODO DE PAGO */}
          {(currentStep === 3 || currentStep === 4) && (
          <div className="p-6 rounded-3xl bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 space-y-4 shadow-sm animate-in fade-in slide-in-from-right-2 duration-150">
            <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-zinc-800/80">
              <span className="w-6 h-6 rounded-full bg-lime-500 text-black font-extrabold text-xs flex items-center justify-center">
                3
              </span>
              <h2 className="text-base font-extrabold text-slate-950 dark:text-white">
                Método de Pago
              </h2>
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
                        {pm.instructions || (pm.requires_proof ? 'Requiere comprobante y referencia' : 'Pago directo')}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Campo Vuelto / Denominación de Efectivo (Solo para Delivery con pago en efectivo) */}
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
                    step="0.01"
                    min={finalTotalPrimary}
                    value={cashTendered}
                    onChange={(e) => setCashTendered(e.target.value)}
                    placeholder={`Ej. ${(Math.ceil(finalTotalPrimary / 10) * 10 || 20).toFixed(2)}`}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-amber-300 dark:border-amber-700/60 text-sm font-mono font-black text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
                {Number(cashTendered) > finalTotalPrimary ? (
                  <p className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-400">
                    ✓ Vuelto calculado para el chofer: {currencySymbol}{(Number(cashTendered) - finalTotalPrimary).toFixed(2)} {primaryCurrency}
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-600 dark:text-zinc-400">
                    Indica el billete con el que pagarás para que el repartidor lleve el cambio exacto.
                  </p>
                )}
              </div>
            )}

            {/* Datos para Pago Móvil (Componente de Alta Fidelidad) */}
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
                amountBs={finalTotalSecondary}
                amountUsd={finalTotalPrimary}
                exchangeRate={effectiveRate}
                instructions={selectedMethodObj.instructions}
              />
            ) : selectedMethodObj && (selectedMethodObj.details.length > 0 || selectedMethodObj.instructions) ? (
              /* Datos de la Empresa para otros métodos */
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

                {/* Si el método opera en moneda secundaria (ej. VES), destacar el monto secundario */}
                {selectedMethodObj.currency === 'VES' && finalTotalSecondary && (
                  <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-between gap-3">
                    <div>
                      <span className="text-[10px] uppercase font-black text-amber-300 block">
                        Monto a transferir en Bolívares (Tasa BCV)
                      </span>
                      <span className="text-lg font-black font-mono text-white">
                        Bs. {finalTotalSecondary.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyValue('monto-sec', finalTotalSecondary.toFixed(2))}
                      className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold transition cursor-pointer flex items-center gap-1"
                    >
                      {copiedKey === 'monto-sec' ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>¡Copiado!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copiar Bs.</span>
                        </>
                      )}
                    </button>
                  </div>
                )}

                {/* Si el método opera en moneda primaria (USD/EUR), destacar el monto primario */}
                {selectedMethodObj.currency !== 'VES' && (
                  <div className="p-3 rounded-xl bg-white/10 border border-white/20 flex items-center justify-between gap-3">
                    <div>
                      <span className="text-[10px] uppercase font-black opacity-80 block">
                        Monto a transferir ({selectedMethodObj.currency || primaryCurrency})
                      </span>
                      <span className="text-lg font-black font-mono text-white">
                        {currencySymbol}{finalTotalPrimary.toFixed(2)} {selectedMethodObj.currency || primaryCurrency}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyValue('monto-pri', finalTotalPrimary.toFixed(2))}
                      className="px-2.5 py-1.5 rounded-lg bg-white/20 hover:bg-white/30 text-white text-xs font-extrabold transition cursor-pointer flex items-center gap-1"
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
                          className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 transition cursor-pointer shrink-0"
                          title="Copiar dato"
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

            {/* Formulario de Referencia y Comprobante */}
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
                        className="w-full h-11 px-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-sm font-mono font-bold tracking-wider text-slate-950 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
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
                        className="w-full h-11 px-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-800 text-sm font-medium text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-lime-500/20 focus:border-lime-500"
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

                {/* Subida de Comprobante */}
                {(selectedMethodObj?.requires_proof || isPagoMovil) && (
                  <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-800 dark:text-zinc-200 flex items-center justify-between">
                      <span>Captura de Pantalla del Comprobante *</span>
                      <span className="text-[10px] text-slate-700 dark:text-zinc-300 font-mono">PNG, JPG hasta 5MB</span>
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
                          onClick={() => {
                            setProofUrl(null);
                            setProofHash(null);
                          }}
                          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 cursor-pointer"
                          title="Eliminar comprobante"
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
                onClick={handlePrevStep}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 font-bold text-sm transition cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Anterior</span>
              </button>
              <button
                type="button"
                onClick={handleNextStep}
                disabled={isUploadingProof}
                className="lg:hidden flex-1 inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-lime-500 hover:bg-lime-600 disabled:opacity-50 text-black font-extrabold text-sm shadow-xs transition cursor-pointer active:scale-[0.99]"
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
          )}
        </div>

        {/* Resumen Final y Botón de Confirmación (siempre visible en Desktop; Paso 4 en Móvil) */}
        <div className={`${currentStep === 4 ? 'block' : 'hidden lg:block'} lg:col-span-5 xl:col-span-4`}>
          <div className="p-6 rounded-3xl bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 sticky top-24 space-y-6 shadow-sm">
            <h2 className="text-base font-extrabold text-slate-950 dark:text-white border-b border-slate-200 dark:border-zinc-800 pb-3">
              Detalle del Pedido
            </h2>

            {/* Resumen rápido editable en Paso 4 Móvil */}
            {currentStep === 4 && (
              <div className="lg:hidden space-y-2 p-3.5 rounded-2xl bg-slate-50 dark:bg-zinc-900/70 border border-slate-200/80 dark:border-zinc-800 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-zinc-400 truncate">
                    <strong className="text-slate-900 dark:text-white">Contacto:</strong> {customerName} · {customerPhone}
                  </span>
                  <button
                    type="button"
                    onClick={() => goToStep(1)}
                    className="text-lime-700 dark:text-lime-400 font-bold hover:underline shrink-0 cursor-pointer"
                  >
                    Editar
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-zinc-400 truncate">
                    <strong className="text-slate-900 dark:text-white">Entrega:</strong>{' '}
                    {deliveryType === 'DELIVERY' ? deliveryAddress : (activeStore?.name || 'Retiro en tienda')}
                  </span>
                  <button
                    type="button"
                    onClick={() => goToStep(2)}
                    className="text-lime-700 dark:text-lime-400 font-bold hover:underline shrink-0 cursor-pointer"
                  >
                    Editar
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-zinc-400 truncate">
                    <strong className="text-slate-900 dark:text-white">Pago:</strong> {selectedMethodObj?.name || paymentMethod}
                    {paymentReference ? ` · Ref ${paymentReference}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => goToStep(3)}
                    className="text-lime-700 dark:text-lime-400 font-bold hover:underline shrink-0 cursor-pointer"
                  >
                    Editar
                  </button>
                </div>
              </div>
            )}

            <div className="divide-y divide-slate-200/80 dark:divide-zinc-800/80 max-h-56 overflow-y-auto pr-1">
              {items.map((item) => (
                <div key={item.item_key || item.product_id} className="py-2.5 first:pt-0 last:pb-0 flex justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-950 dark:text-white truncate">{item.product_name}</p>
                    <p className="text-xs text-slate-700 dark:text-zinc-400 font-mono">
                      {item.quantity} x {currencySymbol}{item.price_usd.toFixed(2)} {primaryCurrency}
                    </p>
                  </div>
                  <span className="font-mono font-bold text-slate-950 dark:text-white shrink-0">
                    {currencySymbol}{(item.price_usd * item.quantity).toFixed(2)}
                  </span>
                </div>
              ))}
            </div>

            {/* Desglose de Totales e Impuestos (Alto Contraste Impeccable) */}
            <div className="space-y-2 pt-3 border-t border-stone-200 dark:border-zinc-800 text-sm">
              <div className="flex justify-between text-stone-800 dark:text-zinc-200 font-bold">
                <span>Subtotal Artículos</span>
                <span className="font-mono font-bold text-stone-950 dark:text-white">
                  {currencySymbol}{totalPrice.toFixed(2)} {primaryCurrency}
                </span>
              </div>

              {isTaxActive && (
                <div className="space-y-1 text-xs text-stone-700 dark:text-zinc-300 font-semibold">
                  <div className="flex justify-between">
                    <span>Base Imponible (Gravable)</span>
                    <span className="font-mono text-stone-900 dark:text-white">{currencySymbol}{taxableSubtotal.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Base Exenta</span>
                    <span className="font-mono text-stone-900 dark:text-white">{currencySymbol}{exemptSubtotal.toFixed(2)}</span>
                  </div>
                </div>
              )}

              {isTaxActive && activeTaxRate > 0 && vatAmountPrimary > 0 && (
                <div className="flex justify-between text-stone-800 dark:text-zinc-200 font-bold text-xs">
                  <span>IVA ({taxRate}%){isTaxIncluded ? ' (incluido en precio)' : ''}</span>
                  <span className="font-mono font-bold text-stone-950 dark:text-white">
                    {isTaxIncluded ? '' : '+'}{currencySymbol}{vatAmountPrimary.toFixed(2)} {primaryCurrency}
                  </span>
                </div>
              )}

              {isIgtfApplicable && (
                <div className="flex justify-between text-amber-800 dark:text-amber-400 font-bold text-xs">
                  <span>Recargo IGTF 3% (Divisas Efectivo)</span>
                  <span className="font-mono font-bold">+{currencySymbol}{igtfAmountPrimary.toFixed(2)} {primaryCurrency}</span>
                </div>
              )}

              {/* Flete o Retiro */}
              {deliveryType === 'DELIVERY' ? (
                <div className="flex justify-between text-stone-800 dark:text-zinc-200 font-bold text-xs">
                  <span className="flex items-center gap-1.5">
                    <Bike className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Servicio Delivery ({selectedZone?.name || 'Tarifa Plana'})</span>
                  </span>
                  <span className="font-mono font-black text-emerald-700 dark:text-emerald-400">
                    +{currencySymbol}{deliveryRate.toFixed(2)} {primaryCurrency}
                  </span>
                </div>
              ) : (
                <div className="flex justify-between text-stone-800 dark:text-zinc-200 font-bold text-xs">
                  <span>Retiro en Tienda (Pick-up)</span>
                  <span className="text-emerald-700 dark:text-emerald-400 font-black">Gratis</span>
                </div>
              )}

              <div className="flex justify-between items-baseline pt-2 border-t border-stone-200 dark:border-zinc-800">
                <span className="text-base font-black text-stone-950 dark:text-white">Total {primaryCurrency}</span>
                <span className="text-2xl font-black font-mono text-lime-700 dark:text-lime-400">
                  {currencySymbol}{finalTotalPrimary.toFixed(2)}
                </span>
              </div>
              {finalTotalSecondary && (
                <div className="flex justify-between items-baseline pt-1">
                  <span className="text-xs font-black text-stone-800 dark:text-zinc-200">Total Bolívares (BCV)</span>
                  <span className="text-base font-black font-mono text-stone-950 dark:text-white">
                    Bs. {finalTotalSecondary.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              )}
            </div>

            {currentStep < 3 ? (
              <button
                type="button"
                onClick={handleNextStep}
                className="w-full py-4 px-6 rounded-2xl bg-lime-500 hover:bg-lime-600 text-black font-black text-base shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99]"
              >
                <span>{currentStep === 1 ? 'Continuar: Entrega' : 'Continuar: Pago'}</span>
                <ArrowRight className="w-5 h-5" />
              </button>
            ) : (
              <div className="space-y-2.5">
                <button
                  type="submit"
                  disabled={isPending || isUploadingProof}
                  className="w-full py-4 px-6 rounded-2xl bg-lime-500 hover:bg-lime-600 disabled:opacity-50 text-black font-black text-base shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99]"
                >
                  {deliveryType === 'DELIVERY' ? <Bike className="w-5 h-5" /> : <CheckCircle2 className="w-5 h-5" />}
                  <span>
                    {isPending
                      ? 'Confirmando pedido...'
                      : deliveryType === 'DELIVERY'
                        ? `Confirmar Pedido a Domicilio (${currencySymbol}${finalTotalPrimary.toFixed(2)})`
                        : `Confirmar Pedido (Pick-up)`}
                  </span>
                </button>
                {currentStep === 4 && (
                  <button
                    type="button"
                    onClick={handlePrevStep}
                    disabled={isPending}
                    className="lg:hidden w-full py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Volver al Método de Pago</span>
                  </button>
                )}
              </div>
            )}

            <div className="flex items-center justify-center gap-2 text-xs font-semibold text-stone-600 dark:text-zinc-400">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Pedido directo a la caja del comercio</span>
            </div>
          </div>
        </div>
      </div>

      {/* Modal Guía de Zonas y Cobertura (Responsive Desktop / Mobile) */}
      {showZonesGuideModal && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => setShowZonesGuideModal(false)}
        >
          <div 
            className="w-full max-w-lg bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800 shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header del Modal */}
            <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between bg-slate-50/70 dark:bg-zinc-900/70">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <Compass className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Zonas y Sectores de Cobertura
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Toca una zona para seleccionarla directamente
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowZonesGuideModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Lista de Zonas */}
            <div className="p-4 sm:p-5 overflow-y-auto space-y-3">
              {deliveryZones.map((zone) => {
                const isCurrent = zone.id === selectedZoneId;
                return (
                  <div
                    key={zone.id}
                    onClick={() => {
                      setSelectedZoneId(zone.id);
                      setShowZonesGuideModal(false);
                      toast.success(`Zona seleccionada: ${zone.name}`);
                    }}
                    className={`p-3.5 rounded-xl border transition cursor-pointer flex flex-col gap-2 ${
                      isCurrent
                        ? 'bg-emerald-500/10 border-emerald-500 ring-1 ring-emerald-500/30 shadow-xs'
                        : 'bg-white dark:bg-zinc-900/70 border-slate-200 dark:border-zinc-800 hover:border-emerald-300 dark:hover:border-emerald-700/60 hover:bg-slate-50/60 dark:hover:bg-zinc-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-sm text-slate-900 dark:text-white">
                          {zone.name}
                        </span>
                        {isCurrent && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500 text-white">
                            Seleccionada
                          </span>
                        )}
                      </div>
                      <div className="text-right">
                        <span className="text-xs font-bold font-mono text-emerald-600 dark:text-emerald-400">
                          {currencySymbol}{Number(zone.rate_primary).toFixed(2)} {primaryCurrency}
                        </span>
                        {zone.estimated_time && (
                          <p className="text-[10px] text-slate-500 dark:text-zinc-400">
                            ⏱️ {zone.estimated_time}
                          </p>
                        )}
                      </div>
                    </div>

                    {zone.description ? (
                      <div className="text-xs text-slate-600 dark:text-zinc-300 bg-slate-50 dark:bg-zinc-800/70 p-2.5 rounded-lg border border-slate-100 dark:border-zinc-800">
                        <span className="font-bold text-slate-800 dark:text-zinc-200 block mb-0.5 text-[11px]">
                          📍 Sectores cubiertos:
                        </span>
                        {zone.description}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-400 italic">
                        Radio perimetral de {Number(zone.radius_km || 5).toFixed(1)} km
                      </p>
                    )}

                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        className={`text-xs font-bold px-3 py-1.5 rounded-lg transition ${
                          isCurrent
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'bg-slate-100 hover:bg-emerald-500 hover:text-white dark:bg-zinc-800 text-slate-700 dark:text-zinc-300'
                        }`}
                      >
                        {isCurrent ? 'Zona Seleccionada' : 'Elegir esta zona'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Footer del Modal */}
            <div className="p-3 sm:p-4 bg-slate-50/80 dark:bg-zinc-900/80 border-t border-slate-200 dark:border-zinc-800 flex justify-end">
              <button
                type="button"
                onClick={() => setShowZonesGuideModal(false)}
                className="py-2 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-900 text-xs font-bold transition cursor-pointer"
              >
                Cerrar Guía
              </button>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}
