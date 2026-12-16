'use client';

import { useEffect, useId, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  CreditCard,
  ShieldCheck,
  FileImage,
  Upload,
  Copy,
  Check,
} from 'lucide-react';
import { toast } from 'sonner';
import { uploadTenantMedia } from '@/lib/media-client';
import { formatAdminEnum, PAYMENT_METHOD_LABELS } from '@/lib/admin/enum-labels';
import { cn, getCurrencySymbol } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  computeFileSha256,
  formatDateTime,
  type OrderDetail,
  type PaymentRow,
  type TenantPaymentMethod,
} from './order-detail-types';

interface OrderPaymentsCardProps {
  slug: string;
  order: OrderDetail;
  payments: PaymentRow[];
  paymentMethods: TenantPaymentMethod[];
  primaryCurrency?: string;
  secondaryCurrency?: string;
  mutating: boolean;
  sendPatch: (payload: Record<string, unknown>, successMsg: string) => Promise<boolean>;
  onPreviewImage: (url: string | null) => void;
  className?: string;
}

export function OrderPaymentsCard({
  slug,
  order,
  payments,
  paymentMethods,
  primaryCurrency = 'USD',
  secondaryCurrency = '',
  mutating,
  sendPatch,
  onPreviewImage,
  className,
}: OrderPaymentsCardProps) {
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const secondarySymbol = secondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';
  const uid = useId();
  const primaryPayment = payments[0] || null;
  const [rejectingPaymentId, setRejectingPaymentId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [showAttachForm, setShowAttachForm] = useState(false);
  const [attachMethod, setAttachMethod] = useState(primaryPayment?.method || '');
  const [attachRef, setAttachRef] = useState(primaryPayment?.reference_number || '');
  const [attachBankSource, setAttachBankSource] = useState('');
  const [attachProofUrl, setAttachProofUrl] = useState('');
  const [attachProofHash, setAttachProofHash] = useState('');
  const [uploadingProof, setUploadingProof] = useState(false);
  const [copiedHash, setCopiedHash] = useState(false);

  useEffect(() => {
    if (primaryPayment) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAttachMethod(primaryPayment.method);
      setAttachRef(primaryPayment.reference_number || '');
    }
  }, [primaryPayment]);

  const handleVerifyPayment = async (paymentId: string) => {
    await sendPatch(
      {
        action: 'VERIFY_PAYMENT',
        payment_id: paymentId,
        auto_confirm_order: true,
      },
      'Pago verificado y pedido confirmado'
    );
  };

  const handleRejectPayment = async (paymentId: string) => {
    if (rejectionReason.trim().length < 3) {
      toast.error('Ingresa el motivo del rechazo (mínimo 3 caracteres)');
      return;
    }
    const ok = await sendPatch(
      {
        action: 'REJECT_PAYMENT',
        payment_id: paymentId,
        rejection_reason: rejectionReason.trim(),
      },
      'Pago marcado como rechazado'
    );
    if (ok) {
      setRejectingPaymentId(null);
      setRejectionReason('');
    }
  };

  const handleProofFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingProof(true);
    try {
      const hash = await computeFileSha256(file);
      const data = await uploadTenantMedia(file, slug, 'proofs', 1200);
      setAttachProofUrl(data.url);
      setAttachProofHash(data.file_hash || hash);
      toast.success('Comprobante subido y verificado');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al subir archivo');
    } finally {
      setUploadingProof(false);
    }
  };

  const handleAttachProofSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attachRef.trim() && !attachProofUrl) {
      toast.error('Ingresa un número de referencia o adjunta una imagen');
      return;
    }
    const ok = await sendPatch(
      {
        action: 'ATTACH_PAYMENT_PROOF',
        payment_id: payments[0]?.id,
        method: attachMethod || undefined,
        reference_number: attachRef.trim() || null,
        proof_image_url: attachProofUrl || null,
        proof_file_hash: attachProofHash || null,
        bank_source: attachBankSource.trim() || null,
      },
      'Comprobante y referencia registrados correctamente'
    );
    if (ok) {
      setShowAttachForm(false);
      setAttachProofUrl('');
      setAttachProofHash('');
      setAttachBankSource('');
    }
  };

  const copyHash = (hash: string) => {
    navigator.clipboard.writeText(hash);
    setCopiedHash(true);
    toast.success('Código de verificación copiado');
    setTimeout(() => setCopiedHash(false), 1800);
  };

  return (
    <div className={cn('bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-4 shadow-sm', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-extrabold text-slate-950 dark:text-white flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-[var(--tenant-primary)]" />
          Pago, Comprobante y Verificación
        </h2>

        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowAttachForm((prev) => !prev)}
          className="min-h-11 sm:min-h-0 bg-slate-50 dark:bg-zinc-900 border-slate-300 dark:border-zinc-700 text-slate-900 dark:text-white font-semibold"
        >
          <Upload className="w-3.5 h-3.5 mr-1.5" />
          {showAttachForm
            ? 'Cerrar formulario'
            : primaryPayment
              ? 'Actualizar Comprobante / Ref'
              : 'Adjuntar Pago'}
        </Button>
      </div>

      {payments.length === 0 ? (
        <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-zinc-800 text-sm text-slate-700 dark:text-zinc-300">
          Este pedido aún no tiene pagos registrados. Usa{' '}
          <strong>Adjuntar Pago</strong> para registrar referencia o comprobante manualmente.
        </div>
      ) : (
        <div className="space-y-4">
          {payments.map((pay) => (
            <div
              key={pay.id}
              className="p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 space-y-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="text-sm font-black text-slate-950 dark:text-white">
                    {paymentMethods.find((m) => m.code === pay.method)?.name ||
                      formatAdminEnum(PAYMENT_METHOD_LABELS, pay.method)}
                  </span>
                  <span className="font-mono text-sm font-bold text-[var(--tenant-primary)]">
                    {pay.currency === 'VES'
                      ? `${getCurrencySymbol(pay.currency)} ${parseFloat(pay.amount).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                      : `${getCurrencySymbol(pay.currency)}${parseFloat(pay.amount).toFixed(2)} ${pay.currency}`}
                  </span>
                  {pay.currency === primaryCurrency &&
                    Boolean(secondaryCurrency) &&
                    secondaryCurrency !== primaryCurrency &&
                    order.total_secondary &&
                    parseFloat(order.total_secondary) > 0 && (
                      <span className="text-xs font-mono font-medium text-slate-500 dark:text-zinc-400">
                        ({secondarySymbol}{' '}
                        {parseFloat(order.total_secondary).toLocaleString('es-ES', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                        )
                      </span>
                    )}
                </div>

                {pay.status === 'VERIFIED' ? (
                  <span className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Pago Verificado
                  </span>
                ) : pay.status === 'REJECTED' ? (
                  <span className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-full bg-red-500/15 text-red-800 dark:text-red-300 border border-red-500/30">
                    <XCircle className="w-3.5 h-3.5" />
                    Pago Rechazado
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-900 dark:text-amber-300 border border-amber-500/30">
                    <Clock className="w-3.5 h-3.5" />
                    Pendiente de Verificación
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
                    Número de Referencia
                  </p>
                  <p className="font-mono font-bold text-slate-950 dark:text-white mt-0.5">
                    {pay.reference_number || 'Sin referencia registrada'}
                  </p>
                </div>

                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
                    Código de Verificación
                  </p>
                  {pay.proof_file_hash ? (
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <code className="text-xs font-mono text-slate-900 dark:text-zinc-200 truncate max-w-[180px]">
                        {pay.proof_file_hash}
                      </code>
                      <button
                        type="button"
                        onClick={() => copyHash(pay.proof_file_hash!)}
                        className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 p-2 sm:p-1 rounded hover:bg-slate-200 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 inline-flex items-center justify-center"
                        title="Copiar código completo"
                        aria-label="Copiar código de verificación"
                      >
                        {copiedHash ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5">
                      No aplica / Sin captura digital
                    </p>
                  )}
                </div>
              </div>

              {pay.verified_at && (
                <p className="text-xs text-emerald-800 dark:text-emerald-300 font-medium">
                  Verificado el {formatDateTime(pay.verified_at)}
                  {pay.verified_by_name ? ` por ${pay.verified_by_name}` : ''}
                </p>
              )}

              {pay.status === 'REJECTED' && pay.rejection_reason && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-xs text-red-900 dark:text-red-200">
                  <strong>Motivo de rechazo:</strong> {pay.rejection_reason}
                </div>
              )}

              {pay.proof_image_url && (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => onPreviewImage(pay.proof_image_url)}
                    className="group flex items-center gap-3 p-2 pr-4 rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:border-[var(--tenant-primary)] transition-colors text-left"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={pay.proof_image_url}
                      alt="Comprobante de pago"
                      className="w-16 h-16 rounded-lg object-cover border border-slate-200 dark:border-zinc-800"
                    />
                    <div>
                      <p className="text-xs font-bold text-slate-950 dark:text-white flex items-center gap-1.5">
                        <FileImage className="w-3.5 h-3.5 text-[var(--tenant-primary)]" />
                        Ampliar comprobante
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-zinc-400">
                        Clic para inspeccionar imagen
                      </p>
                    </div>
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-zinc-800">
                {pay.status !== 'VERIFIED' && (
                  <Button
                    size="sm"
                    disabled={mutating}
                    onClick={() => handleVerifyPayment(pay.id)}
                    className="min-h-11 sm:min-h-0 bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                  >
                    <CheckCircle2 className="w-4 h-4 mr-1.5" />
                    Aprobar Pago y Confirmar Pedido
                  </Button>
                )}

                {pay.status === 'PENDING' && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={mutating}
                    onClick={() =>
                      setRejectingPaymentId((prev) => (prev === pay.id ? null : pay.id))
                    }
                    className="min-h-11 sm:min-h-0 border-red-300 dark:border-red-900/60 text-red-700 dark:text-red-300 hover:bg-red-500/10 font-semibold"
                  >
                    <XCircle className="w-4 h-4 mr-1.5" />
                    Rechazar Pago
                  </Button>
                )}
              </div>

              {rejectingPaymentId === pay.id && (
                <div className="p-3 rounded-xl bg-white dark:bg-zinc-950 border border-red-300 dark:border-red-900/60 space-y-2.5">
                  <label className="text-xs font-bold text-slate-900 dark:text-white block">
                    Motivo del rechazo (quedará registrado en auditoría):
                  </label>
                  <Input
                    value={rejectionReason}
                    onChange={(e) => setRejectionReason(e.target.value)}
                    placeholder="Ej: Monto incompleto, referencia no encontrada en banco..."
                    className="min-h-11 sm:min-h-0"
                  />
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={mutating}
                      onClick={() => handleRejectPayment(pay.id)}
                      className="min-h-11 sm:min-h-0 bg-red-600 hover:bg-red-700 text-white font-bold"
                    >
                      Confirmar Rechazo
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="min-h-11 sm:min-h-0"
                      onClick={() => {
                        setRejectingPaymentId(null);
                        setRejectionReason('');
                      }}
                    >
                      Cancelar
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {showAttachForm && (
        <form
          onSubmit={handleAttachProofSubmit}
          className="p-4 rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900/80 space-y-3.5"
        >
          <p className="text-sm font-extrabold text-slate-950 dark:text-white">
            Adjuntar o Actualizar Comprobante / Referencia
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${uid}-attachMethod`} className="text-xs font-bold text-slate-800 dark:text-zinc-200 block mb-1">
                Método de Pago
              </label>
              <select
                id={`${uid}-attachMethod`}
                value={attachMethod}
                onChange={(e) => setAttachMethod(e.target.value)}
                className="w-full min-h-11 sm:min-h-0 sm:h-9 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 text-base sm:text-sm font-medium text-slate-950 dark:text-white"
              >
                {paymentMethods.length > 0 ? (
                  paymentMethods.map((m) => (
                    <option key={m.code} value={m.code}>
                      {m.name} ({m.code})
                    </option>
                  ))
                ) : (
                  <>
                    <option value="BANK_TRANSFER">Transferencia Bancaria</option>
                    <option value="CASH_USD">Efectivo ({primaryCurrency} {primarySymbol})</option>
                    <option value="CARD">Tarjeta / Punto</option>
                    <option value="OTHER">Otro</option>
                  </>
                )}
              </select>
            </div>

            <div>
              <label htmlFor={`${uid}-attachRef`} className="text-xs font-bold text-slate-800 dark:text-zinc-200 block mb-1">
                Número de Referencia
              </label>
              <Input
                id={`${uid}-attachRef`}
                value={attachRef}
                onChange={(e) => setAttachRef(e.target.value)}
                placeholder="Ej: 00459182"
                className="min-h-11 sm:min-h-0 bg-white dark:bg-zinc-950 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${uid}-attachBank`} className="text-xs font-bold text-slate-800 dark:text-zinc-200 block mb-1">
                Banco / Plataforma Origen (opcional anti-fraude)
              </label>
              <Input
                id={`${uid}-attachBank`}
                value={attachBankSource}
                onChange={(e) => setAttachBankSource(e.target.value)}
                placeholder="Ej: Zelle, Binance, Chase..."
                className="min-h-11 sm:min-h-0 bg-white dark:bg-zinc-950"
              />
            </div>

            <div>
              <label htmlFor={`${uid}-attachFile`} className="text-xs font-bold text-slate-800 dark:text-zinc-200 block mb-1">
                Captura del Comprobante (imagen)
              </label>
              <input
                id={`${uid}-attachFile`}
                type="file"
                accept="image/*"
                onChange={handleProofFileChange}
                disabled={uploadingProof}
                className="block w-full min-h-11 sm:min-h-0 py-1.5 text-base sm:text-xs text-slate-700 dark:text-zinc-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-[var(--tenant-primary)] file:text-[var(--tenant-primary-fg)] cursor-pointer"
              />
            </div>
          </div>

          {attachProofUrl && (
            <div className="flex items-center gap-3 text-xs text-emerald-800 dark:text-emerald-300 font-semibold">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Imagen subida y verificada (Cód: {attachProofHash.slice(0, 12)}...)</span>
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <Button
              type="submit"
              disabled={mutating || uploadingProof}
              style={{
                backgroundColor: 'var(--tenant-primary)',
                color: 'var(--tenant-primary-fg)',
              }}
              className="min-h-11 sm:min-h-0 font-bold"
            >
              {uploadingProof ? 'Subiendo...' : 'Guardar Comprobante en Auditoría'}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
