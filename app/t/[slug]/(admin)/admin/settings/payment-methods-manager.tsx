'use client';

import { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  CreditCard,
  Plus,
  Trash2,
  Edit3,
  CheckCircle2,
  XCircle,
  Loader2,
  FileImage,
  Hash,
  Store,
  Monitor,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  type PaymentFieldDetail,
  type TenantPaymentMethod,
  parsePagoMovilFromDetails,
  parseBankTransferFromDetails,
  parseZelleFromDetails,
} from '@/lib/payment-methods';
import { VENEZUELAN_BANKS } from '@/lib/plugins/local-venezuela';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import type { EditingState } from './payment-method-editor-modal';

const PaymentMethodEditorModal = dynamic(
  () => import('./payment-method-editor-modal').then((m) => m.PaymentMethodEditorModal),
  { ssr: false }
);

export function PaymentMethodsManager({
  slug,
  primaryCurrency = 'USD',
  secondaryCurrency = '',
  isLocalVenezuela = false,
}: {
  slug: string;
  primaryCurrency?: string;
  secondaryCurrency?: string;
  isLocalVenezuela?: boolean;
}) {
  const [methods, setMethods] = useState<TenantPaymentMethod[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<EditingState | null>(null);
  const [pendingDeleteMethod, setPendingDeleteMethod] = useState<TenantPaymentMethod | null>(null);
  const [deletingMethod, setDeletingMethod] = useState(false);

  const loadMethods = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch(`/api/admin/${slug}/payment-methods`);
      if (res.ok) {
        const data = await res.json();
        setMethods(data.methods || []);
      }
    } catch {
      toast.error('Error al cargar métodos de pago');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadMethods();
    });
    return () => {
      active = false;
    };
  }, [loadMethods]);

  function startNewMethod() {
    setEditing({
      isNew: true,
      code: '',
      name: '',
      currency: primaryCurrency,
      is_active: true,
      requires_reference: true,
      requires_proof: true,
      available_in_storefront: true,
      available_in_pos: true,
      instructions: '',
      details: [
        { label: 'Banco / Plataforma', value: '' },
        { label: 'Titular', value: '' },
        { label: 'Cuenta / Correo / ID', value: '' },
      ],
    });
  }

  function startEditMethod(method: TenantPaymentMethod) {
    let pm =
      method.pago_movil ||
      (method.code === 'PAGO_MOVIL' ? parsePagoMovilFromDetails(method.details || []) : undefined);
    if (pm && !pm.bank_code && pm.bank_name) {
      const found = VENEZUELAN_BANKS.find(
        (b) =>
          b.shortName.toLowerCase().includes(pm!.bank_name.toLowerCase()) ||
          pm!.bank_name.toLowerCase().includes(b.shortName.toLowerCase())
      );
      if (found) {
        pm = { ...pm, bank_code: found.code, bank_name: found.shortName };
      }
    }

    let bt =
      method.bank_transfer ||
      (method.code === 'BANK_TRANSFER'
        ? parseBankTransferFromDetails(method.details || [])
        : undefined);
    const isVeBankMethod = isLocalVenezuela || (method.currency || '').toUpperCase() === 'VES';
    if (isVeBankMethod && bt && !bt.bank_code && bt.bank_name) {
      const found = VENEZUELAN_BANKS.find(
        (b) =>
          b.shortName.toLowerCase().includes(bt!.bank_name.toLowerCase()) ||
          bt!.bank_name.toLowerCase().includes(b.shortName.toLowerCase())
      );
      if (found) {
        bt = { ...bt, bank_code: found.code, bank_name: found.shortName };
      }
    }

    const zelle =
      method.zelle ||
      (method.code === 'ZELLE' ? parseZelleFromDetails(method.details || []) : undefined);

    setEditing({
      isNew: false,
      code: method.code,
      name: method.name,
      currency: method.currency || (method.code === 'PAGO_MOVIL' ? secondaryCurrency : primaryCurrency),
      is_active: method.is_active,
      requires_reference: method.requires_reference,
      requires_proof: method.requires_proof,
      available_in_storefront: method.available_in_storefront,
      available_in_pos: method.available_in_pos,
      instructions: method.instructions || '',
      details:
        method.details && method.details.length > 0
          ? method.details.map((d) => ({ ...d }))
          : [
              { label: 'Banco / Plataforma', value: '' },
              { label: 'Titular / Cuenta', value: '' },
            ],
      pago_movil: pm,
      bank_transfer: bt,
      zelle,
    });
  }

  async function handleToggleActive(method: TenantPaymentMethod) {
    try {
      const res = await fetch(`/api/admin/${slug}/payment-methods`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: method.code,
          is_active: !method.is_active,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setMethods(data.methods || []);
        toast.success(`${method.name} ${!method.is_active ? 'activado' : 'desactivado'}`);
      } else {
        toast.error(data.error || 'No se pudo actualizar');
      }
    } catch {
      toast.error('Error de conexión');
    }
  }

  function handleDelete(method: TenantPaymentMethod) {
    setPendingDeleteMethod(method);
  }

  async function executeDeleteMethod() {
    if (!pendingDeleteMethod) return;
    setDeletingMethod(true);
    try {
      const res = await fetch(
        `/api/admin/${slug}/payment-methods?code=${encodeURIComponent(pendingDeleteMethod.code)}`,
        {
          method: 'DELETE',
        }
      );
      const data = await res.json();
      if (res.ok) {
        setMethods(data.methods || []);
        toast.success('Método de pago eliminado');
        setPendingDeleteMethod(null);
      } else {
        toast.error(data.error || 'No se pudo eliminar');
      }
    } catch {
      toast.error('Error de conexión');
    } finally {
      setDeletingMethod(false);
    }
  }

  async function handleSaveEditing() {
    if (!editing) return;
    if (!editing.name.trim()) {
      toast.error('El nombre del método es obligatorio');
      return;
    }

    const derivedCode = editing.isNew
      ? (editing.code.trim() || editing.name.trim())
          .toUpperCase()
          .replace(/[^A-Z0-9_]/g, '_')
          .replace(/_+/g, '_')
          .replace(/^_|_$/g, '')
      : editing.code;

    if (derivedCode.length < 2) {
      toast.error('El código debe tener al menos 2 caracteres');
      return;
    }

    let finalDetails = editing.details.filter((d) => d.label.trim() && d.value.trim());

    if (derivedCode === 'PAGO_MOVIL' && editing.pago_movil) {
      const pm = editing.pago_movil;
      const syncDetails: PaymentFieldDetail[] = [];
      if (pm.bank_name || pm.bank_code) {
        syncDetails.push({
          label: 'Banco',
          value:
            pm.bank_code && !pm.bank_name.includes(pm.bank_code)
              ? `${pm.bank_code} - ${pm.bank_name}`
              : pm.bank_name,
        });
      }
      if (pm.phone) syncDetails.push({ label: 'Teléfono', value: pm.phone });
      if (pm.id_doc) syncDetails.push({ label: 'Cédula / RIF', value: pm.id_doc });
      if (pm.beneficiary) syncDetails.push({ label: 'Titular', value: pm.beneficiary });
      if (syncDetails.length > 0) finalDetails = syncDetails;
    } else if (derivedCode === 'BANK_TRANSFER' && editing.bank_transfer) {
      const bt = editing.bank_transfer;
      const syncDetails: PaymentFieldDetail[] = [];
      if (bt.bank_name || bt.bank_code) {
        syncDetails.push({
          label: 'Banco',
          value:
            bt.bank_code && !bt.bank_name.includes(bt.bank_code)
              ? `${bt.bank_code} - ${bt.bank_name}`
              : bt.bank_name,
        });
      }
      if (bt.account_number) syncDetails.push({ label: 'Número de Cuenta', value: bt.account_number });
      if (bt.account_type) syncDetails.push({ label: 'Tipo de Cuenta', value: bt.account_type });
      if (bt.id_doc) {
        syncDetails.push({
          label: isLocalVenezuela || editing.currency.toUpperCase() === 'VES' ? 'Cédula / RIF' : 'Documento / ID Fiscal',
          value: bt.id_doc,
        });
      }
      if (bt.beneficiary) syncDetails.push({ label: 'Titular', value: bt.beneficiary });
      if (syncDetails.length > 0) finalDetails = syncDetails;
    } else if (derivedCode === 'ZELLE' && editing.zelle) {
      const z = editing.zelle;
      const syncDetails: PaymentFieldDetail[] = [];
      if (z.email) syncDetails.push({ label: 'Correo / Teléfono Zelle', value: z.email });
      if (z.beneficiary) syncDetails.push({ label: 'Titular', value: z.beneficiary });
      if (syncDetails.length > 0) finalDetails = syncDetails;
    }

    try {
      setSaving(true);
      const res = await fetch(`/api/admin/${slug}/payment-methods`, {
        method: editing.isNew ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: derivedCode,
          name: editing.name.trim(),
          currency: editing.currency || (derivedCode === 'PAGO_MOVIL' ? secondaryCurrency : primaryCurrency),
          is_active: editing.is_active,
          requires_reference: editing.requires_reference,
          requires_proof: editing.requires_proof,
          available_in_storefront: editing.available_in_storefront,
          available_in_pos: editing.available_in_pos,
          instructions: editing.instructions.trim(),
          details: finalDetails,
          pago_movil: editing.pago_movil,
          bank_transfer: editing.bank_transfer,
          zelle: editing.zelle,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setMethods(data.methods || []);
        setEditing(null);
        toast.success(
          editing.isNew
            ? 'Nuevo método de pago creado y disponible en Checkout'
            : 'Datos e instrucciones del método actualizados'
        );
      } else {
        toast.error(data.error || 'Error al guardar método de pago');
      }
    } catch {
      toast.error('Error de red al guardar método');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800">
        <CardContent className="p-8 flex items-center justify-center gap-2 text-sm text-slate-700 dark:text-zinc-300">
          <Loader2 className="w-4 h-4 animate-spin text-lime-600 dark:text-lime-400" />
          <span>Cargando métodos de pago del comercio...</span>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
        <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base font-extrabold uppercase tracking-wider text-slate-950 dark:text-white flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-lime-600 dark:text-lime-400" />
              Métodos de Pago del Comercio ({primaryCurrency}
              {secondaryCurrency ? ` / ${secondaryCurrency}` : ''})
            </CardTitle>
            <p className="text-sm text-slate-700 dark:text-zinc-300 mt-1">
              Configura las cuentas receptoras, datos de transferencia y reglas de comprobante que
              verá el cliente en el checkout.
            </p>
          </div>
          <Button
            type="button"
            onClick={startNewMethod}
            className="bg-lime-500 hover:bg-lime-600 text-black font-extrabold text-sm h-10 px-4 rounded-xl cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4 mr-1.5" />
            Nuevo Método ({primaryCurrency})
          </Button>
        </CardHeader>

        <CardContent className="space-y-3">
          {methods.map((method) => {
            const isLocalCurrencyPlaceholder = method.code === 'CASH_LOCAL';
            return (
              <div
                key={method.code}
                className={`p-4 rounded-2xl border transition-all ${
                  method.is_active
                    ? 'bg-slate-50/70 dark:bg-zinc-900/50 border-slate-300 dark:border-zinc-800'
                    : 'bg-slate-100/50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-900 opacity-75'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-extrabold text-slate-950 dark:text-white">
                        {method.name}
                      </h3>
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-mono font-bold tenant-secondary-badge border">
                        {method.code} · {method.currency}
                      </span>
                      {method.is_active ? (
                        <Badge className="bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/30 text-xs font-bold">
                          Activo
                        </Badge>
                      ) : (
                        <Badge className="bg-slate-200 dark:bg-zinc-800 text-slate-700 dark:text-zinc-400 border-slate-300 dark:border-zinc-700 text-xs font-bold">
                          Inactivo
                        </Badge>
                      )}
                      {isLocalCurrencyPlaceholder && (
                        <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                          (Requiere plugin de localización para tasas locales)
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700 dark:text-zinc-300 font-medium">
                      {method.available_in_storefront && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700">
                          <Store className="w-3 h-3 text-lime-600 dark:text-lime-400" />
                          Vitrina Online
                        </span>
                      )}
                      {method.available_in_pos && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700">
                          <Monitor className="w-3 h-3 text-lime-600 dark:text-lime-400" />
                          Terminal POS
                        </span>
                      )}
                      {method.requires_reference && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-500/20">
                          <Hash className="w-3 h-3" />
                          Exige Referencia
                        </span>
                      )}
                      {method.requires_proof && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-800 dark:text-blue-300 border border-blue-500/20">
                          <FileImage className="w-3 h-3" />
                          Exige Comprobante
                        </span>
                      )}
                    </div>

                    {method.details.length > 0 && (
                      <div className="pt-1.5 flex flex-wrap gap-2">
                        {method.details.map((d, i) => (
                          <div
                            key={i}
                            className="text-xs px-2.5 py-1 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-slate-800 dark:text-zinc-200"
                          >
                            <span className="font-bold">{d.label}:</span>{' '}
                            <span className="font-mono">{d.value}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {method.instructions && (
                      <p className="text-xs text-slate-700 dark:text-zinc-400 pt-0.5">
                        {method.instructions}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => startEditMethod(method)}
                      className="text-xs font-bold h-9 px-3 rounded-xl cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5 mr-1.5" />
                      Configurar Datos
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleToggleActive(method)}
                      className="text-xs font-bold h-9 px-3 rounded-xl cursor-pointer"
                    >
                      {method.is_active ? (
                        <>
                          <XCircle className="w-3.5 h-3.5 mr-1 text-amber-600" />
                          Desactivar
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 mr-1 text-emerald-600" />
                          Activar
                        </>
                      )}
                    </Button>
                    {!method.is_system_default && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => handleDelete(method)}
                        className="h-9 px-2.5 text-rose-600 hover:text-rose-700 hover:bg-rose-500/10 rounded-xl cursor-pointer"
                        title="Eliminar método"
                        aria-label="Eliminar método de pago"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      {editing && (
        <PaymentMethodEditorModal
          editing={editing}
          setEditing={setEditing}
          primaryCurrency={primaryCurrency}
          secondaryCurrency={secondaryCurrency}
          isLocalVenezuela={isLocalVenezuela}
          saving={saving}
          onSave={handleSaveEditing}
          onClose={() => setEditing(null)}
        />
      )}

      <ConfirmDialog
        isOpen={Boolean(pendingDeleteMethod)}
        variant="danger"
        title="Eliminar método de pago"
        description={`¿Eliminar el método personalizado "${pendingDeleteMethod?.name || ''}"?`}
        confirmLabel="Eliminar método"
        busy={deletingMethod}
        onConfirm={executeDeleteMethod}
        onCancel={() => setPendingDeleteMethod(null)}
      />
    </div>
  );
}
