'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';
import { Layers, Plus, Save, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { BatchStoreOption } from '../batches/batch-create-modal';

const BatchCreateModal = dynamic(() => import('../batches/batch-create-modal').then((m) => m.BatchCreateModal));

export interface ProductBatchSettings {
  is_batch_tracked: boolean;
  dispatch_strategy: 'FIFO' | 'FEFO';
  require_batch_selection: boolean;
  block_expired_sales: boolean;
  alert_days_before_expiry: number;
}

export function ProductBatchesTab({
  slug,
  productId,
  productName,
  productCost,
  onSettingsUpdated,
}: {
  slug: string;
  productId: string;
  productName: string;
  productCost?: number;
  onSettingsUpdated?: (cfg: ProductBatchSettings) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [batches, setBatches] = useState<Array<Record<string, unknown>>>([]);
  const [variants, setVariants] = useState<Array<{ id: string; name: string; sku?: string | null }>>([]);
  const [stores, setStores] = useState<BatchStoreOption[]>([]);
  const [currency, setCurrency] = useState('USD');
  const [cfg, setCfg] = useState<ProductBatchSettings>({
    is_batch_tracked: false,
    dispatch_strategy: 'FIFO',
    require_batch_selection: false,
    block_expired_sales: true,
    alert_days_before_expiry: 30,
  });

  const loadBatches = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch(`/api/tenant/${slug}/inventory/batches?product_id=${productId}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Error cargando lotes');
      setBatches(data.batches || []);
      setVariants(data.variants || []);
      setStores(data.stores || []);
      setCurrency(data.currency || 'USD');
      if (data.product_settings) {
        const nextCfg: ProductBatchSettings = {
          is_batch_tracked: Boolean(data.product_settings.is_batch_tracked),
          dispatch_strategy: data.product_settings.dispatch_strategy === 'FEFO' ? 'FEFO' : 'FIFO',
          require_batch_selection: Boolean(data.product_settings.require_batch_selection),
          block_expired_sales: data.product_settings.block_expired_sales !== false,
          alert_days_before_expiry: Number(data.product_settings.alert_days_before_expiry ?? 30),
        };
        setCfg(nextCfg);
        onSettingsUpdated?.(nextCfg);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error consultando lotes');
    } finally {
      setLoading(false);
    }
  }, [slug, productId, onSettingsUpdated]);

  useEffect(() => {
    loadBatches();
  }, [loadBatches]);

  const handleSaveSettings = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/inventory/batches`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'UPDATE_SETTINGS', product_id: productId, ...cfg }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Error guardando configuración');
      toast.success('Configuración de lotes actualizada');
      onSettingsUpdated?.(cfg);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error guardando ajustes');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#141416] rounded-2xl">
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-extrabold flex items-center gap-2">
            <Layers className="w-4 h-4 text-emerald-600" /> Política de Lotes y Vencimientos
          </CardTitle>
          <Button type="button" size="sm" onClick={handleSaveSettings} disabled={saving} className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold">
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> : <Save className="w-3.5 h-3.5 mr-1.5" />} Guardar Política
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input type="checkbox" checked={cfg.is_batch_tracked} onChange={(e) => setCfg((c) => ({ ...c, is_batch_tracked: e.target.checked }))} />
            Activar control estricto por Lotes / PEPS para este producto
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <Label className="text-[11px] font-bold">Estrategia de Salida</Label>
              <select
                value={cfg.dispatch_strategy}
                onChange={(e) => setCfg((c) => ({ ...c, dispatch_strategy: e.target.value as 'FIFO' | 'FEFO' }))}
                className="w-full h-9 mt-1 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 px-2.5 text-xs font-semibold"
              >
                <option value="FIFO">FIFO (Primero en entrar)</option>
                <option value="FEFO">FEFO (Próximo a vencer)</option>
              </select>
            </div>
            <div>
              <Label className="text-[11px] font-bold">Días alerta vencimiento</Label>
              <Input type="number" min={0} value={cfg.alert_days_before_expiry} onChange={(e) => setCfg((c) => ({ ...c, alert_days_before_expiry: Number(e.target.value || 0) }))} className="h-9 mt-1 text-xs font-mono" />
            </div>
            <div className="space-y-1.5 pt-2">
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input type="checkbox" checked={cfg.require_batch_selection} onChange={(e) => setCfg((c) => ({ ...c, require_batch_selection: e.target.checked }))} />
                Selector manual en POS
              </label>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input type="checkbox" checked={cfg.block_expired_sales} onChange={(e) => setCfg((c) => ({ ...c, block_expired_sales: e.target.checked }))} />
                Bloquear venta si venció
              </label>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#141416] rounded-2xl">
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-extrabold">Lotes Registrados ({batches.length})</CardTitle>
          <Button type="button" size="sm" onClick={() => setCreateOpen(true)} className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold">
            <Plus className="w-3.5 h-3.5 mr-1" /> Registrar Lote
          </Button>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-xs text-stone-500 py-4">Cargando lotes...</p>
          ) : batches.length === 0 ? (
            <p className="text-xs text-stone-500 py-4">No hay lotes creados para este SKU.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="text-[11px] uppercase text-stone-500 border-b border-stone-200 dark:border-zinc-800">
                  <tr>
                    <th className="py-2 pr-3">Lote</th>
                    <th className="py-2 pr-3">Sucursal / Var</th>
                    <th className="py-2 pr-3 text-right">Vendible</th>
                    <th className="py-2 pr-3 text-right">Cuarentena</th>
                    <th className="py-2 pr-3 text-right">Costo ({currency})</th>
                    <th className="py-2 pr-3">Vence</th>
                    <th className="py-2">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/70">
                  {batches.map((b) => (
                    <tr key={String(b.id)}>
                      <td className="py-2 pr-3 font-mono font-bold">{String(b.batch_number)}</td>
                      <td className="py-2 pr-3">{String(b.store_name)}{b.variant_name ? ` · ${String(b.variant_name)}` : ''}</td>
                      <td className="py-2 pr-3 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">{Number(b.current_quantity || 0).toFixed(3)}</td>
                      <td className="py-2 pr-3 text-right font-mono text-amber-600">{Number(b.quarantine_quantity || 0).toFixed(3)}</td>
                      <td className="py-2 pr-3 text-right font-mono">{Number(b.cost_primary || 0).toFixed(4)}</td>
                      <td className="py-2 pr-3 font-mono">{String(b.expiration_date || '—')}</td>
                      <td className="py-2 font-mono text-[11px]">{String(b.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {createOpen && (
        <BatchCreateModal
          slug={slug}
          isOpen={createOpen}
          stores={stores}
          fixedProduct={{ id: productId, name: productName, cost_price: productCost, variants }}
          defaultStoreId={stores[0]?.id}
          currency={currency}
          onClose={() => setCreateOpen(false)}
          onCreated={loadBatches}
        />
      )}
    </div>
  );
}
