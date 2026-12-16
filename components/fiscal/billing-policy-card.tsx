'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, FileCheck2, Loader2, Save } from 'lucide-react';
import { toast } from 'sonner';
import { DEFAULT_BILLING_POLICY, type AutoEmitDocMode, type TenantBillingPolicy } from '@/lib/fiscal/types';

interface Props {
  slug: string;
  initialPolicy?: TenantBillingPolicy | null;
  showModuleLink?: boolean;
  onSaved?: (policy: TenantBillingPolicy) => void;
}

const SELECT_CLS =
  'w-full min-h-11 sm:min-h-0 sm:h-10 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 px-3 text-base sm:text-xs font-semibold text-stone-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30';

export function BillingPolicyCard({ slug, initialPolicy, showModuleLink = false, onSaved }: Props) {
  const [editedPolicy, setEditedPolicy] = useState<TenantBillingPolicy | null>(null);
  const [fetchedLoading, setFetchedLoading] = useState(!initialPolicy);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (initialPolicy) return;
    let mounted = true;
    fetch(`/api/tenant/${slug}/fiscal/series`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (mounted && d.success && d.billing_policy) {
          setEditedPolicy({ ...DEFAULT_BILLING_POLICY, ...d.billing_policy });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setFetchedLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [slug, initialPolicy]);

  const policy = editedPolicy ?? initialPolicy ?? DEFAULT_BILLING_POLICY;
  const setPolicy = (next: TenantBillingPolicy) => setEditedPolicy(next);
  const loading = !initialPolicy && fetchedLoading;

  async function savePolicy() {
    setSaving(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/fiscal/series`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'UPDATE_BILLING_POLICY', ...policy }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error guardando política');
      const saved = { ...DEFAULT_BILLING_POLICY, ...(json.billing_policy || policy) };
      setPolicy(saved);
      onSaved?.(saved);
      toast.success('Reglas de emisión automática guardadas');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="p-5 rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-extrabold text-sm text-stone-950 dark:text-white flex items-center gap-2">
            <FileCheck2 className="w-4 h-4 text-emerald-600" />
            Política de Emisión Automática (Nota de Entrega vs Factura Fiscal)
          </h3>
          <p className="text-xs text-stone-500 dark:text-zinc-400 mt-0.5">
            Define qué documento se genera automáticamente al vender por POS o confirmar pedidos Web. La Nota de Entrega no genera IVA (0%).
          </p>
        </div>
        {showModuleLink && (
          <Link
            href={`/t/${slug}/admin/billing`}
            className="min-h-11 sm:min-h-0 sm:h-8 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 hover:bg-stone-100 dark:hover:bg-zinc-800 text-xs font-bold text-stone-800 dark:text-zinc-200 inline-flex items-center gap-1.5"
          >
            <span>Abrir Facturación ERP</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        )}
      </div>

      {loading ? (
        <div className="py-4 flex items-center gap-2 text-xs text-stone-500">
          <Loader2 className="w-4 h-4 animate-spin" /> Cargando reglas del comercio...
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div className="space-y-1">
            <label className="text-xs font-bold text-stone-700 dark:text-zinc-300">POS Mostrador (Contado)</label>
            <select
              className={SELECT_CLS}
              value={policy.pos_default_document}
              onChange={(e) => setPolicy({ ...policy, pos_default_document: e.target.value as AutoEmitDocMode })}
            >
              <option value="DELIVERY_NOTE">Nota de Entrega Automática (Sin IVA 0%)</option>
              <option value="INVOICE">Factura Fiscal Automática (Con Impuestos)</option>
              <option value="NONE">Solo Ticket Interno (Emisión Manual en Facturación)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-stone-700 dark:text-zinc-300">Ventas a Crédito / Apartados (CxC)</label>
            <select
              className={SELECT_CLS}
              value={policy.credit_sale_document}
              onChange={(e) => setPolicy({ ...policy, credit_sale_document: e.target.value as 'DELIVERY_NOTE' | 'INVOICE' })}
            >
              <option value="DELIVERY_NOTE">Nota de Entrega (Sin IVA hasta facturar)</option>
              <option value="INVOICE">Factura Fiscal Inmediata</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-stone-700 dark:text-zinc-300">Pedidos Web / Catálogo Online (al confirmar pago)</label>
            <select
              className={SELECT_CLS}
              value={policy.web_order_auto_document}
              onChange={(e) => setPolicy({ ...policy, web_order_auto_document: e.target.value as AutoEmitDocMode })}
            >
              <option value="DELIVERY_NOTE">Nota de Entrega Automática (Sin IVA 0%)</option>
              <option value="INVOICE">Factura Fiscal Automática</option>
              <option value="NONE">Manual desde Pedidos / Facturación</option>
            </select>
          </div>

          <div className="flex items-center justify-between p-3 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50/70 dark:bg-zinc-900/60">
            <div className="pr-3">
              <div className="text-xs font-bold text-stone-900 dark:text-white">Permitir cambiar en Caja POS</div>
              <div className="text-[11px] text-stone-500 dark:text-zinc-400">
                El cajero puede alternar Nota de Entrega o Factura Fiscal al cobrar.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={policy.pos_allow_cashier_switch}
              aria-label="Permitir cambiar documento fiscal al cajero en POS"
              onClick={() => setPolicy({ ...policy, pos_allow_cashier_switch: !policy.pos_allow_cashier_switch })}
              className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              <span
                className={`inline-flex h-6 w-11 rounded-full p-0.5 transition-colors ${
                  policy.pos_allow_cashier_switch ? 'bg-emerald-600' : 'bg-stone-300 dark:bg-zinc-700'
                }`}
              >
                <span
                  className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    policy.pos_allow_cashier_switch ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </span>
            </button>
          </div>
        </div>
      )}

      <div className="flex justify-end pt-1">
        <button
          type="button"
          onClick={savePolicy}
          disabled={saving || loading}
          className="min-h-11 sm:min-h-0 sm:h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
          <span>Guardar Reglas de Emisión</span>
        </button>
      </div>
    </div>
  );
}
