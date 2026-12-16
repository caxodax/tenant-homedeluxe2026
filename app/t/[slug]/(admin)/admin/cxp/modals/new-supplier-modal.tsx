'use client';

import { useId, useState } from 'react';
import { AlertCircle, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ModalPortal } from '@/components/ui/modal-portal';
import {
  sanitizeIntegerInput,
  sanitizePhoneInput,
  sanitizeDocNumberInput,
} from '@/lib/utils/input-sanitizers';

export function NewSupplierModal({
  slug,
  isLocalVenezuela = false,
  onClose,
  onSuccess,
}: {
  slug: string;
  isLocalVenezuela?: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const uid = useId();
  const [name, setName] = useState('');
  const [docType, setDocType] = useState<'V' | 'J' | 'G' | 'E'>('J');
  const [docNumber, setDocNumber] = useState('');
  const [category, setCategory] = useState<'MERCHANDISE' | 'RAW_MATERIAL' | 'SERVICE' | 'FIXED_COST'>('MERCHANDISE');
  const [paymentTermsDays, setPaymentTermsDays] = useState('15');
  const [phone, setPhone] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('El nombre o razón social del proveedor es requerido');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    const taxId = docNumber.trim()
      ? isLocalVenezuela
        ? `${docType}-${docNumber.trim()}`
        : docNumber.trim()
      : undefined;

    try {
      const res = await fetch(`/api/admin/${slug}/cxp/suppliers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          tax_id: taxId,
          category,
          payment_terms_days: Number(paymentTermsDays) || 15,
          phone: phone.trim() || undefined,
          whatsapp: phone.trim() || undefined,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Error al registrar proveedor');

      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error inesperado');
    } finally {
      setIsSubmitting(false);
    }
  };

  const isFormDirty = Boolean(
    name.trim() ||
      docNumber.trim() ||
      phone.trim() ||
      paymentTermsDays !== '15' ||
      docType !== 'J' ||
      category !== 'MERCHANDISE'
  );

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !isSubmitting && onClose()}
      closeOnBackdropClick={!isSubmitting}
      closeOnEscape={!isSubmitting}
      isDirty={isFormDirty && !isSubmitting}
    >
      <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl w-full max-w-md overflow-y-auto max-h-[90dvh] shadow-2xl my-0 sm:my-6">
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              Nuevo Proveedor / Aliado
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              Registra un proveedor de mercancía, insumos o servicios.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de nuevo proveedor"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-slate-400 dark:text-zinc-500 hover:text-slate-600 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4">
          {error && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200/70 dark:border-rose-900/50 text-rose-700 dark:text-rose-300 text-xs rounded-xl flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <Label htmlFor={`${uid}-name`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
              Nombre o Razón Social del Proveedor *
            </Label>
            <Input
              id={`${uid}-name`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej. Distribuidora Central"
              className="h-11 sm:text-xs"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor={`${uid}-docNumber`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                Documento / ID Fiscal
              </Label>
              <div className="flex gap-1.5">
                {isLocalVenezuela && (
                  <select
                    aria-label="Tipo de documento del proveedor"
                    value={docType}
                    onChange={(e) => setDocType(e.target.value as 'V' | 'J' | 'G' | 'E')}
                    className="min-w-[4.5rem] w-18 h-11 px-2 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-slate-900 dark:text-white text-base sm:text-xs font-bold font-mono"
                  >
                    <option value="J">J-</option>
                    <option value="V">V-</option>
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
                  placeholder={isLocalVenezuela ? '30123456' : 'Tax ID / NIT / RUT / DNI'}
                  className="h-11 sm:text-xs font-mono min-w-0 flex-1"
                />
              </div>
            </div>

            <div>
              <Label htmlFor={`${uid}-phone`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                Teléfono / WhatsApp
              </Label>
              <Input
                id={`${uid}-phone`}
                type="tel"
                inputMode="tel"
                value={phone}
                onChange={(e) => setPhone(sanitizePhoneInput(e.target.value))}
                placeholder="04121234567"
                className="h-11 sm:text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor={`${uid}-category`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                Categoría
              </Label>
              <select
                id={`${uid}-category`}
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as 'MERCHANDISE' | 'RAW_MATERIAL' | 'SERVICE' | 'FIXED_COST')
                }
                className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-slate-900 dark:text-white text-base sm:text-xs font-semibold"
              >
                <option value="MERCHANDISE">Mercancía / Productos</option>
                <option value="RAW_MATERIAL">Materia Prima / Insumos</option>
                <option value="SERVICE">Servicio / Flete</option>
                <option value="FIXED_COST">Costo Fijo</option>
              </select>
            </div>

            <div>
              <Label htmlFor={`${uid}-terms`} className="text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 block">
                Plazo de Pago (Días)
              </Label>
              <Input
                id={`${uid}-terms`}
                type="text"
                inputMode="numeric"
                value={paymentTermsDays}
                onChange={(e) => setPaymentTermsDays(sanitizeIntegerInput(e.target.value))}
                placeholder="15"
                className="h-11 sm:text-xs font-mono"
                required
              />
            </div>
          </div>

          <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} className="h-11 px-4 text-xs font-semibold">
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting || !name.trim()}
              className="h-11 px-5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs"
            >
              {isSubmitting ? 'Guardando...' : 'Crear Proveedor'}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
