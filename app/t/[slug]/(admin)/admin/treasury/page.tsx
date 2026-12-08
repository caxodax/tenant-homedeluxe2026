'use client';

import { use, useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight, Building2, CheckCircle2, Coins, Landmark,
  Plus, Receipt, Upload, Vault, Wallet, X,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModalPortal } from '@/components/ui/modal-portal';
import { uploadTenantMedia } from '@/lib/media-client';

interface StoreOpt { id: string; name: string; store_type?: string }
interface TreasuryAccount {
  id: string;
  name: string;
  type: string;
  store_id: string | null;
  store_name: string | null;
  account_scope: 'STORE_SAFE_VAULT' | 'STORE_PETTY_CASH' | 'CORPORATE_BANK' | 'DIGITAL_WALLET';
  currency: string;
  track_running_balance: boolean;
  current_balance_original: string | number;
  current_balance_primary: string | number;
}
interface TreasuryTransfer {
  id: string;
  transfer_number: string;
  transfer_kind: string;
  source_account_name: string | null;
  destination_account_name: string;
  source_store_name: string | null;
  destination_store_name: string | null;
  sent_currency: string;
  sent_amount_original: string | number;
  sent_amount_primary: string | number;
  received_currency: string;
  received_amount_original: string | number | null;
  fee_amount_primary: string | number;
  fx_variance_primary: string | number;
  status: 'IN_TRANSIT' | 'CONFIRMED' | 'DISCREPANCY' | 'CANCELLED';
  proof_image_url?: string | null;
  notes?: string | null;
  created_at: string;
}
interface LedgerRow {
  id: string;
  entry_type: string;
  currency: string;
  delta_original: string | number;
  balance_after_original: string | number;
  notes?: string | null;
  created_at: string;
}

type ActiveModal =
  | { kind: 'account' }
  | { kind: 'balance'; account: TreasuryAccount }
  | { kind: 'transfer' }
  | { kind: 'confirm'; tx: TreasuryTransfer }
  | { kind: 'ledger'; account: TreasuryAccount }
  | null;

const SCOPE_LABELS: Record<string, string> = {
  STORE_SAFE_VAULT: 'Bóveda de Sede',
  STORE_PETTY_CASH: 'Caja Chica',
  CORPORATE_BANK: 'Banco Corporativo',
  DIGITAL_WALLET: 'Billetera Digital',
};
const KIND_LABELS: Record<string, string> = {
  SHIFT_TO_VAULT: 'Caja POS → Bóveda',
  VAULT_TO_BANK: 'Bóveda → Banco',
  VAULT_TO_VAULT: 'Remesa Entre Sedes',
  BANK_TO_BANK: 'Banco → Banco',
  FX_EXCHANGE: 'Cambio Divisas (FX)',
};
const STATUS_CLASS: Record<string, string> = {
  IN_TRANSIT: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  CONFIRMED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  DISCREPANCY: 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300',
  CANCELLED: 'bg-stone-200 text-stone-700 dark:bg-zinc-800 dark:text-zinc-400',
};

export default function TreasuryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [storeFilter, setStoreFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [settings, setSettings] = useState({ primary_currency: 'USD', secondary_currency: null as string | null, exchange_rate: 1 });
  const [stores, setStores] = useState<StoreOpt[]>([]);
  const [canSelectStore, setCanSelectStore] = useState(false);
  const [accounts, setAccounts] = useState<TreasuryAccount[]>([]);
  const [transfers, setTransfers] = useState<TreasuryTransfer[]>([]);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [modal, setModal] = useState<ActiveModal>(null);

  // Form states compartidos por el modal activo
  const [fName, setFName] = useState('');
  const [fScope, setFScope] = useState<TreasuryAccount['account_scope']>('STORE_SAFE_VAULT');
  const [fType, setFType] = useState('CASH');
  const [fStoreId, setFStoreId] = useState('');
  const [fCurrency, setFCurrency] = useState('');
  const [fKind, setFKind] = useState('VAULT_TO_BANK');
  const [fSrcId, setFSrcId] = useState('');
  const [fDstId, setFDstId] = useState('');
  const [fAmount, setFAmount] = useState('');
  const [fFee, setFFee] = useState('0');
  const [fReceived, setFReceived] = useState('');
  const [fRate, setFRate] = useState('');
  const [fAutoConfirm, setFAutoConfirm] = useState(false);
  const [fNotes, setFNotes] = useState('');
  const [fProof, setFProof] = useState<File | null>(null);

  const loadData = useCallback(async (ledgerAccountId?: string) => {
    try {
      const qs = new URLSearchParams({ store_id: storeFilter, status: statusFilter });
      if (ledgerAccountId) qs.set('ledger_account_id', ledgerAccountId);
      const res = await fetch(`/api/tenant/${slug}/treasury/transfers?${qs}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error cargando tesorería');
      setSettings(data.settings);
      setStores(data.stores || []);
      setCanSelectStore(Boolean(data.canSelectStore));
      setAccounts(data.accounts || []);
      setTransfers(data.transfers || []);
      setSummary(data.summary || {});
      if (ledgerAccountId) setLedger(data.ledger || []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error cargando tesorería');
    } finally {
      setLoading(false);
    }
  }, [slug, storeFilter, statusFilter]);

  useEffect(() => { loadData(); }, [loadData]);

  const priCur = settings.primary_currency || 'USD';
  const curChoices = Array.from(new Set([priCur, settings.secondary_currency].filter(Boolean) as string[]));

  async function handleAccountSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/${slug}/cxp/payment-accounts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: fName.trim(),
          account_scope: fScope,
          type: fType,
          store_id: ['STORE_SAFE_VAULT', 'STORE_PETTY_CASH'].includes(fScope) ? fStoreId || stores[0]?.id || null : null,
          currency: fCurrency || priCur,
          opening_balance_original: parseFloat(fAmount || '0') || 0,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'No se pudo crear cuenta');
      toast.success('Cuenta de tesorería creada');
      setModal(null);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error creando cuenta');
    } finally {
      setBusy(false);
    }
  }

  async function handleBalanceSubmit(e: React.FormEvent, acc: TreasuryAccount) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/${slug}/cxp/payment-accounts`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          account_id: acc.id,
          entry_type: acc.track_running_balance ? 'MANUAL_ADJUSTMENT' : 'OPENING_BALANCE',
          delta_original: parseFloat(fAmount || '0'),
          notes: fNotes.trim() || 'Carga de saldo en tesorería',
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'No se pudo ajustar saldo');
      toast.success('Saldo actualizado en ledger');
      setModal(null);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error actualizando saldo');
    } finally {
      setBusy(false);
    }
  }

  async function handleTransferSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const proofUrl = fProof ? (await uploadTenantMedia(fProof, slug, 'treasury')).url : null;
      const res = await fetch(`/api/tenant/${slug}/treasury/transfers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transfer_kind: fKind,
          source_account_id: fSrcId,
          destination_account_id: fDstId,
          sent_amount_original: parseFloat(fAmount),
          fee_amount_original: parseFloat(fFee || '0') || 0,
          received_amount_original: fAutoConfirm && fReceived ? parseFloat(fReceived) : undefined,
          exchange_rate_applied: parseFloat(fRate || '0') || undefined,
          auto_confirm: fAutoConfirm,
          proof_image_url: proofUrl,
          notes: fNotes.trim() || null,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'No se pudo registrar traslado');
      toast.success(fAutoConfirm ? 'Traslado confirmado en ledger' : 'Remesa enviada en tránsito');
      setModal(null);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error en traslado');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmSubmit(e: React.FormEvent, tx: TreasuryTransfer) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/tenant/${slug}/treasury/transfers`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transfer_id: tx.id,
          received_amount_original: parseFloat(fReceived || String(tx.sent_amount_original)),
          notes: fNotes.trim() || null,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Error confirmando recepción');
      toast.success(d.result?.status === 'DISCREPANCY' ? 'Confirmado con faltante de custodia' : 'Recepción confirmada');
      setModal(null);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error confirmando');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-stone-950 dark:text-white flex items-center gap-2">
            <Landmark className="w-6 h-6 text-emerald-600" />
            Tesorería Core · Bóvedas y Bancos
          </h1>
          <p className="text-xs text-stone-600 dark:text-zinc-400">
            Remesas caja POS → bóveda, traslados internos, cambios FX y ledger auditable.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canSelectStore && stores.length > 1 && (
            <select value={storeFilter} onChange={(e) => setStoreFilter(e.target.value)}
              className="h-9 px-3 py-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold">
              <option value="ALL">Todas las sedes</option>
              {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          <button type="button" onClick={() => { setFName(''); setFAmount('0'); setFCurrency(priCur); setFStoreId(stores[0]?.id || ''); setModal({ kind: 'account' }); }}
            className="h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> Nueva Cuenta
          </button>
          <button type="button" onClick={() => { setFSrcId(accounts[0]?.id || ''); setFDstId(accounts[1]?.id || ''); setFAmount(''); setFFee('0'); setFReceived(''); setFRate(String(settings.exchange_rate || 1)); setFNotes(''); setFProof(null); setFAutoConfirm(false); setModal({ kind: 'transfer' }); }}
            className="h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
            <ArrowLeftRight className="w-3.5 h-3.5" /> Nuevo Traslado / FX
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Saldo Bóvedas / Cajas', val: Number(summary.vault_balance_primary || 0), tone: 'text-emerald-700 dark:text-emerald-400', icon: Vault },
          { label: `En Tránsito (${Number(summary.in_transit_count || 0)})`, val: Number(summary.in_transit_primary || 0), tone: 'text-amber-700 dark:text-amber-400', icon: Coins },
          { label: 'Comisiones / IGTF Mes', val: Number(summary.month_fees_primary || 0), tone: 'text-stone-900 dark:text-white', icon: Receipt },
          { label: 'Faltantes Custodia Mes', val: Number(summary.month_shortages_primary || 0), tone: 'text-rose-700 dark:text-rose-400', icon: Wallet },
        ].map((k) => (
          <div key={k.label} className="p-4 rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase text-stone-500">
              <span>{k.label}</span><k.icon className="w-4 h-4" />
            </div>
            <p className={`text-xl font-black font-mono mt-1 ${k.tone}`}>{k.val.toFixed(2)} {priCur}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {accounts.map((acc) => (
          <div key={acc.id} className="p-4 rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 flex flex-col justify-between gap-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-stone-100 dark:bg-zinc-800 text-stone-700 dark:text-zinc-300">
                  {SCOPE_LABELS[acc.account_scope] || acc.account_scope} · {acc.currency}
                </span>
                <h3 className="font-extrabold text-sm text-stone-950 dark:text-white mt-1.5">{acc.name}</h3>
                {acc.store_name && <p className="text-[11px] text-stone-500 flex items-center gap-1"><Building2 className="w-3 h-3" /> {acc.store_name}</p>}
              </div>
              <div className="text-right">
                {acc.track_running_balance ? (
                  <>
                    <p className="text-base font-black font-mono text-stone-950 dark:text-white">{Number(acc.current_balance_original || 0).toFixed(2)} {acc.currency}</p>
                    {acc.currency !== priCur && <p className="text-[10px] font-mono text-stone-500">Eq. {Number(acc.current_balance_primary || 0).toFixed(2)} {priCur}</p>}
                  </>
                ) : (
                  <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400">Sin saldo inicial</span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 pt-2 border-t border-stone-100 dark:border-zinc-800 text-xs">
              <button type="button" onClick={() => { setFAmount(''); setFNotes(''); setModal({ kind: 'balance', account: acc }); }}
                className="px-2.5 py-1 rounded-lg bg-stone-100 dark:bg-zinc-800 font-bold hover:bg-stone-200 dark:hover:bg-zinc-700 cursor-pointer">
                {acc.track_running_balance ? 'Ajuste Ledger' : 'Cargar Saldo Inicial'}
              </button>
              <button type="button" onClick={() => { setLedger([]); setModal({ kind: 'ledger', account: acc }); loadData(acc.id); }}
                className="px-2.5 py-1 rounded-lg border border-stone-200 dark:border-zinc-700 font-bold hover:bg-stone-50 dark:hover:bg-zinc-800 cursor-pointer">
                Kardex
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 overflow-hidden">
        <div className="p-4 border-b border-stone-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-extrabold text-sm text-stone-950 dark:text-white">Remesas y Transferencias Internas</h2>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}
            className="h-8 px-2.5 py-0 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 text-xs font-bold">
            <option value="ALL">Todos los estados</option>
            <option value="IN_TRANSIT">En Tránsito</option>
            <option value="CONFIRMED">Confirmadas</option>
            <option value="DISCREPANCY">Con Discrepancia</option>
          </select>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-stone-50 dark:bg-zinc-900 text-stone-500 uppercase text-[10px]">
              <tr>
                <th className="text-left p-3">Folio / Tipo</th>
                <th className="text-left p-3">Origen → Destino</th>
                <th className="text-right p-3">Enviado</th>
                <th className="text-right p-3">Recibido</th>
                <th className="text-center p-3">Estado</th>
                <th className="text-right p-3">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 dark:divide-zinc-800">
              {loading ? (
                <tr><td colSpan={6} className="p-6 text-center text-stone-500">Cargando tesorería...</td></tr>
              ) : transfers.length === 0 ? (
                <tr><td colSpan={6} className="p-6 text-center text-stone-500">Sin transferencias registradas.</td></tr>
              ) : transfers.map((t) => (
                <tr key={t.id}>
                  <td className="p-3">
                    <p className="font-mono font-bold text-stone-950 dark:text-white">{t.transfer_number}</p>
                    <p className="text-[11px] text-stone-500">{KIND_LABELS[t.transfer_kind] || t.transfer_kind}</p>
                  </td>
                  <td className="p-3">
                    <p className="font-semibold text-stone-800 dark:text-zinc-200">{t.source_account_name || t.source_store_name || 'Caja POS'} → {t.destination_account_name}</p>
                    {t.notes && <p className="text-[11px] text-stone-500 truncate max-w-xs">{t.notes}</p>}
                  </td>
                  <td className="p-3 text-right font-mono font-bold">
                    {Number(t.sent_amount_original).toFixed(2)} {t.sent_currency}
                    {Number(t.fee_amount_primary) > 0 && <p className="text-[10px] text-stone-500">Fee: {Number(t.fee_amount_primary).toFixed(2)} {priCur}</p>}
                  </td>
                  <td className="p-3 text-right font-mono font-bold">
                    {t.received_amount_original !== null ? `${Number(t.received_amount_original).toFixed(2)} ${t.received_currency}` : '—'}
                  </td>
                  <td className="p-3 text-center">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${STATUS_CLASS[t.status] || ''}`}>{t.status}</span>
                  </td>
                  <td className="p-3 text-right space-x-1.5">
                    {t.proof_image_url && <a href={t.proof_image_url} target="_blank" rel="noreferrer" className="underline text-emerald-700 font-semibold">Comprobante</a>}
                    {t.status === 'IN_TRANSIT' && (
                      <button type="button" onClick={() => { setFReceived(String(t.sent_amount_original)); setFNotes(''); setModal({ kind: 'confirm', tx: t }); }}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold hover:bg-emerald-500 cursor-pointer inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> Confirmar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <ModalPortal isOpen={Boolean(modal)} onClose={() => !busy && setModal(null)} closeOnBackdropClick={!busy}>
        <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-3xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 p-5 shadow-2xl space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-black text-base text-stone-950 dark:text-white">
              {modal?.kind === 'account' && 'Nueva Cuenta / Bóveda'}
              {modal?.kind === 'balance' && `Ledger · ${modal.account.name}`}
              {modal?.kind === 'transfer' && 'Nuevo Traslado Interno / FX'}
              {modal?.kind === 'confirm' && `Confirmar ${modal.tx.transfer_number}`}
              {modal?.kind === 'ledger' && `Kardex · ${modal.account.name}`}
            </h3>
            <button type="button" disabled={busy} onClick={() => setModal(null)} className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-100"><X className="w-4 h-4" /></button>
          </div>

          {modal?.kind === 'account' && (
            <form onSubmit={handleAccountSubmit} className="space-y-3 text-xs">
              <input required value={fName} onChange={(e) => setFName(e.target.value)} placeholder="Nombre (Ej: Bóveda Principal)" className="w-full h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent" />
              <div className="grid grid-cols-2 gap-2">
                <select value={fScope} onChange={(e) => setFScope(e.target.value as TreasuryAccount['account_scope'])} className="h-9 px-2 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent">
                  {Object.entries(SCOPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <select value={fType} onChange={(e) => setFType(e.target.value)} className="h-9 px-2 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent">
                  {['CASH', 'BANK', 'ZELLE', 'BINANCE', 'PAGO_MOVIL', 'OTHER'].map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select value={fCurrency} onChange={(e) => setFCurrency(e.target.value)} className="h-9 px-2 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent">
                  {curChoices.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <input type="number" step="0.01" min="0" value={fAmount} onChange={(e) => setFAmount(e.target.value)} placeholder="Saldo inicial" className="h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent font-mono" />
              </div>
              {['STORE_SAFE_VAULT', 'STORE_PETTY_CASH'].includes(fScope) && stores.length > 0 && (
                <select value={fStoreId} onChange={(e) => setFStoreId(e.target.value)} className="w-full h-9 px-2 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent">
                  {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              )}
              <button type="submit" disabled={busy} className="w-full h-10 rounded-xl bg-emerald-600 text-white font-bold">{busy ? 'Guardando...' : 'Crear Cuenta'}</button>
            </form>
          )}

          {modal?.kind === 'balance' && (
            <form onSubmit={(e) => handleBalanceSubmit(e, modal.account)} className="space-y-3 text-xs">
              <input type="number" step="0.01" required value={fAmount} onChange={(e) => setFAmount(e.target.value)} placeholder={`Monto (${modal.account.currency})`} className="w-full h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent font-mono" />
              <input required minLength={2} value={fNotes} onChange={(e) => setFNotes(e.target.value)} placeholder="Motivo / Referencia" className="w-full h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent" />
              <button type="submit" disabled={busy} className="w-full h-10 rounded-xl bg-emerald-600 text-white font-bold">{busy ? 'Aplicando...' : 'Registrar en Ledger'}</button>
            </form>
          )}

          {modal?.kind === 'transfer' && (
            <form onSubmit={handleTransferSubmit} className="space-y-3 text-xs">
              <select value={fKind} onChange={(e) => setFKind(e.target.value)} className="w-full h-9 px-2 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent">
                {['VAULT_TO_BANK', 'VAULT_TO_VAULT', 'BANK_TO_BANK', 'FX_EXCHANGE'].map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <select value={fSrcId} onChange={(e) => setFSrcId(e.target.value)} className="h-9 px-2 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent">
                  {accounts.map((a) => <option key={a.id} value={a.id}>De: {a.name} ({a.currency})</option>)}
                </select>
                <select value={fDstId} onChange={(e) => setFDstId(e.target.value)} className="h-9 px-2 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent">
                  {accounts.map((a) => <option key={a.id} value={a.id}>A: {a.name} ({a.currency})</option>)}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input type="number" step="0.01" min="0.01" required value={fAmount} onChange={(e) => setFAmount(e.target.value)} placeholder="Enviado" className="h-9 px-2.5 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent font-mono" />
                <input type="number" step="0.01" min="0" value={fFee} onChange={(e) => setFFee(e.target.value)} placeholder="Comisión" className="h-9 px-2.5 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent font-mono" />
                <input type="number" step="0.0001" min="0.0001" value={fRate} onChange={(e) => setFRate(e.target.value)} placeholder="Tasa FX" className="h-9 px-2.5 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent font-mono" />
              </div>
              <label className="flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={fAutoConfirm} onChange={(e) => setFAutoConfirm(e.target.checked)} /> Confirmar recepción inmediata (FX/Banco)
              </label>
              {fAutoConfirm && (
                <input type="number" step="0.01" min="0" value={fReceived} onChange={(e) => setFReceived(e.target.value)} placeholder="Monto recibido en moneda destino" className="w-full h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent font-mono" />
              )}
              <input value={fNotes} onChange={(e) => setFNotes(e.target.value)} placeholder="Notas / Referencia bancaria" className="w-full h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent" />
              <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-dashed border-stone-300 dark:border-zinc-700 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />{fProof ? fProof.name : 'Adjuntar comprobante privado (opcional)'}
                <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => setFProof(e.target.files?.[0] || null)} />
              </label>
              <button type="submit" disabled={busy} className="w-full h-10 rounded-xl bg-emerald-600 text-white font-bold">{busy ? 'Procesando...' : 'Ejecutar Traslado'}</button>
            </form>
          )}

          {modal?.kind === 'confirm' && (
            <form onSubmit={(e) => handleConfirmSubmit(e, modal.tx)} className="space-y-3 text-xs">
              <p className="text-stone-600 dark:text-zinc-400">Enviado: <strong>{Number(modal.tx.sent_amount_original).toFixed(2)} {modal.tx.sent_currency}</strong></p>
              <input type="number" step="0.01" min="0" required value={fReceived} onChange={(e) => setFReceived(e.target.value)} placeholder={`Recibido (${modal.tx.received_currency})`} className="w-full h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent font-mono" />
              <input value={fNotes} onChange={(e) => setFNotes(e.target.value)} placeholder="Observaciones (si hay faltante)" className="w-full h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-transparent" />
              <button type="submit" disabled={busy} className="w-full h-10 rounded-xl bg-emerald-600 text-white font-bold">{busy ? 'Confirmando...' : 'Confirmar Recepción Física'}</button>
            </form>
          )}

          {modal?.kind === 'ledger' && (
            <div className="space-y-2 max-h-80 overflow-y-auto text-xs">
              {ledger.length === 0 ? <p className="text-stone-500">Sin movimientos en el kardex.</p> : ledger.map((l) => (
                <div key={l.id} className="flex items-center justify-between p-2 rounded-xl bg-stone-50 dark:bg-zinc-900">
                  <div><p className="font-bold">{l.entry_type}</p><p className="text-[11px] text-stone-500">{l.notes}</p></div>
                  <div className="text-right font-mono">
                    <p className={Number(l.delta_original) >= 0 ? 'text-emerald-600 font-bold' : 'text-rose-600 font-bold'}>
                      {Number(l.delta_original) >= 0 ? '+' : ''}{Number(l.delta_original).toFixed(2)} {l.currency}
                    </p>
                    <p className="text-[10px] text-stone-500">Saldo: {Number(l.balance_after_original).toFixed(2)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </ModalPortal>
    </div>
  );
}
