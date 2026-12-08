'use client';

import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Search, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';

export type BatchTabKey = 'VALUATION' | 'ALERTS' | 'MARGINS' | 'TRACEABILITY' | 'OFFLINE';

interface ActiveBatchOpt {
  id: string;
  batch_number: string;
  store_id: string;
  product_id: string;
  variant_id: string | null;
  current_quantity: string | number;
  expiration_date: string | null;
}

export function BatchesTables({
  slug,
  tab,
  currency,
  report,
  activeBatches,
  searchBatch,
  onSearchChange,
  onRefresh,
}: {
  slug: string;
  tab: BatchTabKey;
  currency: string;
  report: Record<string, unknown>;
  activeBatches: ActiveBatchOpt[];
  searchBatch: string;
  onSearchChange: (val: string) => void;
  onRefresh: () => void;
}) {
  const [selectedRegBatches, setSelectedRegBatches] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const valuation = (report.valuation_by_product as Array<Record<string, unknown>>) || [];
  const alerts = (report.expiring_alerts as Array<Record<string, unknown>>) || [];
  const margins = (report.margin_by_product as Array<Record<string, unknown>>) || [];
  const trace = (report.traceability as Array<Record<string, unknown>>) || [];
  const unassigned = (report.unassigned_offline as Array<Record<string, unknown>>) || [];

  const handleRegularize = async (oibId: string) => {
    const batchId = selectedRegBatches[oibId];
    if (!batchId) {
      toast.error('Selecciona el lote real al cual imputar esta venta.');
      return;
    }
    setBusyId(oibId);
    try {
      const res = await fetch(`/api/tenant/${slug}/inventory/batches`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'REGULARIZE_OFFLINE', oib_id: oibId, batch_id: batchId }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Error regularizando lote');
      toast.success('Venta offline vinculada al lote real');
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error regularizando');
    } finally {
      setBusyId(null);
    }
  };

  if (tab === 'VALUATION') {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-stone-50 dark:bg-zinc-900/70 text-[11px] uppercase tracking-wider text-stone-500 dark:text-zinc-400 border-b border-stone-200 dark:border-zinc-800">
            <tr>
              <th className="px-4 py-3">Producto / Variante</th>
              <th className="px-4 py-3 text-right">Lotes</th>
              <th className="px-4 py-3 text-right">Vendible</th>
              <th className="px-4 py-3 text-right">Cuarentena</th>
              <th className="px-4 py-3 text-right">Costo Prom. ({currency})</th>
              <th className="px-4 py-3 text-right">Valor Almacén ({currency})</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/70">
            {valuation.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-stone-500">Sin inventario valorizado por lotes.</td></tr>
            ) : valuation.map((r, i) => (
              <tr key={`${r.product_id}-${r.variant_id || 'base'}-${i}`} className="hover:bg-stone-50/70 dark:hover:bg-zinc-900/40">
                <td className="px-4 py-3 font-semibold text-stone-900 dark:text-white">
                  {String(r.product_name || '')}
                  {r.variant_name ? <span className="ml-1.5 text-stone-500 font-normal">· {String(r.variant_name)}</span> : null}
                </td>
                <td className="px-4 py-3 text-right font-mono">{Number(r.active_batches || 0)}</td>
                <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">{Number(r.sellable_qty || 0).toFixed(3)}</td>
                <td className="px-4 py-3 text-right font-mono text-amber-600 dark:text-amber-400">{Number(r.quarantine_qty || 0).toFixed(3)}</td>
                <td className="px-4 py-3 text-right font-mono">{Number(r.weighted_avg_cost_primary || 0).toFixed(4)}</td>
                <td className="px-4 py-3 text-right font-mono font-black text-stone-950 dark:text-white">{Number(r.sellable_value_primary || 0).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (tab === 'ALERTS') {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-stone-50 dark:bg-zinc-900/70 text-[11px] uppercase tracking-wider text-stone-500 dark:text-zinc-400 border-b border-stone-200 dark:border-zinc-800">
            <tr>
              <th className="px-4 py-3">Lote</th>
              <th className="px-4 py-3">Sucursal / Producto</th>
              <th className="px-4 py-3 text-right">Saldo Vivo</th>
              <th className="px-4 py-3">Vence</th>
              <th className="px-4 py-3">Estado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/70">
            {alerts.length === 0 ? (
              <tr><td colSpan={5} className="px-4 py-8 text-center text-stone-500">Sin lotes vencidos ni próximos a vencer.</td></tr>
            ) : alerts.map((a) => {
              const days = Number(a.days_to_expiry ?? 0);
              const expired = days < 0 || a.status === 'EXPIRED';
              return (
                <tr key={String(a.batch_id)} className="hover:bg-stone-50/70 dark:hover:bg-zinc-900/40">
                  <td className="px-4 py-3 font-mono font-bold text-stone-900 dark:text-white">{String(a.batch_number)}</td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-stone-900 dark:text-white">{String(a.product_name)}</div>
                    <div className="text-[11px] text-stone-500">{String(a.store_name)}{a.variant_name ? ` · ${String(a.variant_name)}` : ''}</div>
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-bold">{(Number(a.current_quantity || 0) + Number(a.quarantine_quantity || 0)).toFixed(3)}</td>
                  <td className="px-4 py-3 font-mono">{String(a.expiration_date || '—')}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold ${expired ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400' : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'}`}>
                      {expired ? <ShieldAlert className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
                      {expired ? `Vencido (${Math.abs(days)}d)` : `Vence en ${days}d`}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  if (tab === 'MARGINS') {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-stone-50 dark:bg-zinc-900/70 text-[11px] uppercase tracking-wider text-stone-500 dark:text-zinc-400 border-b border-stone-200 dark:border-zinc-800">
            <tr>
              <th className="px-4 py-3">Producto</th>
              <th className="px-4 py-3 text-right">Uds Vendidas</th>
              <th className="px-4 py-3 text-right">Ingreso Neto ({currency})</th>
              <th className="px-4 py-3 text-right">COGS Real ({currency})</th>
              <th className="px-4 py-3 text-right">Margen Bruto</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/70">
            {margins.length === 0 ? (
              <tr><td colSpan={5} className="px-4 py-8 text-center text-stone-500">Sin ventas facturadas/ordenadas vinculadas a lotes en el período.</td></tr>
            ) : margins.map((m, i) => (
              <tr key={`${m.product_id}-${i}`} className="hover:bg-stone-50/70 dark:hover:bg-zinc-900/40">
                <td className="px-4 py-3 font-semibold text-stone-900 dark:text-white">
                  {String(m.product_name || '')}
                  {m.has_estimated_cost ? <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300">Incl. costo offline est.</span> : null}
                </td>
                <td className="px-4 py-3 text-right font-mono">{Number(m.units_sold || 0).toFixed(3)}</td>
                <td className="px-4 py-3 text-right font-mono">{Number(m.net_revenue_primary || 0).toFixed(2)}</td>
                <td className="px-4 py-3 text-right font-mono">{Number(m.cogs_primary || 0).toFixed(2)}</td>
                <td className="px-4 py-3 text-right font-mono font-black text-emerald-700 dark:text-emerald-400">
                  {Number(m.gross_margin_primary || 0).toFixed(2)} ({Number(m.margin_percent || 0).toFixed(1)}%)
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (tab === 'OFFLINE') {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-stone-50 dark:bg-zinc-900/70 text-[11px] uppercase tracking-wider text-stone-500 dark:text-zinc-400 border-b border-stone-200 dark:border-zinc-800">
            <tr>
              <th className="px-4 py-3">Orden Offline</th>
              <th className="px-4 py-3">Producto / Sucursal</th>
              <th className="px-4 py-3 text-right">Pendiente</th>
              <th className="px-4 py-3">Lote a Imputar</th>
              <th className="px-4 py-3 text-right">Acción</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/70">
            {unassigned.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-stone-500">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 mx-auto mb-1" />
                  Cero ventas offline pendientes por regularizar.
                </td>
              </tr>
            ) : unassigned.map((u) => {
              const id = String(u.id);
              const pendingQty = Number(u.pending_quantity || 0);
              const candidates = activeBatches.filter(
                (b) => b.store_id === u.store_id && b.product_id === u.product_id && (b.variant_id || null) === (u.variant_id || null) && Number(b.current_quantity) >= pendingQty - 0.0005
              );
              return (
                <tr key={id}>
                  <td className="px-4 py-3 font-mono font-bold">{String(u.order_number || u.order_id || '—')}</td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-stone-900 dark:text-white">{String(u.product_name)}{u.variant_name ? ` (${String(u.variant_name)})` : ''}</div>
                    <div className="text-[11px] text-stone-500">{String(u.store_name)}</div>
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-bold text-amber-600">{pendingQty.toFixed(3)}</td>
                  <td className="px-4 py-3">
                    <select
                      value={selectedRegBatches[id] || ''}
                      onChange={(e) => setSelectedRegBatches((p) => ({ ...p, [id]: e.target.value }))}
                      className="h-8 rounded-lg border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 px-2 text-xs font-mono"
                    >
                      <option value="">{candidates.length === 0 ? 'Sin lote con saldo suficiente' : 'Elegir lote...'}</option>
                      {candidates.map((c) => (
                        <option key={c.id} value={c.id}>{c.batch_number} (disp: {Number(c.current_quantity).toFixed(2)})</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      disabled={busyId === id || !selectedRegBatches[id]}
                      onClick={() => handleRegularize(id)}
                      className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold cursor-pointer"
                    >
                      {busyId === id ? 'Aplicando...' : 'Regularizar'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 p-3 rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs">
        <Search className="w-4 h-4 text-stone-400 shrink-0" />
        <input
          value={searchBatch}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Buscar por N° de lote, producto o proveedor..."
          className="w-full bg-transparent text-xs outline-none text-stone-900 dark:text-white"
        />
      </div>
      <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 shadow-xs overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-stone-50 dark:bg-zinc-900/70 text-[11px] uppercase tracking-wider text-stone-500 dark:text-zinc-400 border-b border-stone-200 dark:border-zinc-800">
            <tr>
              <th className="px-4 py-3">Lote / Origen</th>
              <th className="px-4 py-3">Producto / Proveedor</th>
              <th className="px-4 py-3 text-right">Inicial / Vivo</th>
              <th className="px-4 py-3">Clientes / Órdenes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/70">
            {trace.length === 0 ? (
              <tr><td colSpan={4} className="px-4 py-8 text-center text-stone-500">Sin registros para el filtro actual.</td></tr>
            ) : trace.map((t) => {
              const soldTo = (t.sold_to as Array<Record<string, unknown>>) || [];
              return (
                <tr key={String(t.batch_id)}>
                  <td className="px-4 py-3">
                    <div className="font-mono font-bold text-stone-950 dark:text-white">{String(t.batch_number)}</div>
                    <div className="text-[11px] text-stone-500">{String(t.origin_type)} · {String(t.status)}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-stone-900 dark:text-white">{String(t.product_name)}{t.variant_name ? ` (${String(t.variant_name)})` : ''}</div>
                    <div className="text-[11px] text-stone-500">{t.supplier_name ? `Prov: ${String(t.supplier_name)} · ${String(t.receipt_number || '')}` : String(t.store_name)}</div>
                  </td>
                  <td className="px-4 py-3 text-right font-mono">
                    {Number(t.initial_quantity || 0).toFixed(2)} / <strong className="text-emerald-700 dark:text-emerald-400">{Number(t.current_quantity || 0).toFixed(2)}</strong>
                  </td>
                  <td className="px-4 py-3">
                    {soldTo.length === 0 ? (
                      <span className="text-stone-400">Sin despachos a clientes</span>
                    ) : soldTo.map((s, idx) => (
                      <div key={idx} className="text-[11px] font-mono">
                        {String(s.order_number || 'Doc.')} · {String(s.customer_name || 'Cliente')} ({Number(s.quantity || 0).toFixed(2)})
                      </div>
                    ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
