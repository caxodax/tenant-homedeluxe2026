'use client';

import type { FormEvent } from 'react';
import { Upload, X } from 'lucide-react';
import { ModalPortal } from '@/components/ui/modal-portal';
import {
  TREASURY_ACCOUNT_TYPE_LABELS,
  TREASURY_ENTRY_TYPE_LABELS,
  formatAdminEnum,
} from '@/lib/admin/enum-labels';

export interface StoreOpt { id: string; name: string; store_type?: string }
export interface TreasuryAccount {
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
export interface TreasuryTransfer {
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
export interface LedgerRow {
  id: string;
  entry_type: string;
  currency: string;
  delta_original: string | number;
  balance_after_original: string | number;
  notes?: string | null;
  created_at: string;
}

export type ActiveModal =
  | { kind: 'account' }
  | { kind: 'balance'; account: TreasuryAccount }
  | { kind: 'transfer' }
  | { kind: 'confirm'; tx: TreasuryTransfer }
  | { kind: 'ledger'; account: TreasuryAccount }
  | null;

export const SCOPE_LABELS: Record<string, string> = {
  STORE_SAFE_VAULT: 'Bóveda de Sede',
  STORE_PETTY_CASH: 'Caja Chica',
  CORPORATE_BANK: 'Banco Corporativo',
  DIGITAL_WALLET: 'Billetera Digital',
};

export const KIND_LABELS: Record<string, string> = {
  SHIFT_TO_VAULT: 'Caja POS → Bóveda',
  VAULT_TO_BANK: 'Bóveda → Banco',
  VAULT_TO_VAULT: 'Remesa Entre Sedes',
  BANK_TO_BANK: 'Banco → Banco',
  FX_EXCHANGE: 'Cambio Divisas (FX)',
};

interface TreasuryModalsProps {
  modal: ActiveModal;
  busy: boolean;
  onClose: () => void;
  accounts: TreasuryAccount[];
  stores: StoreOpt[];
  ledger: LedgerRow[];
  curChoices: string[];
  fName: string;
  setFName: (v: string) => void;
  fScope: TreasuryAccount['account_scope'];
  setFScope: (v: TreasuryAccount['account_scope']) => void;
  fType: string;
  setFType: (v: string) => void;
  fStoreId: string;
  setFStoreId: (v: string) => void;
  fCurrency: string;
  setFCurrency: (v: string) => void;
  fKind: string;
  setFKind: (v: string) => void;
  fSrcId: string;
  setFSrcId: (v: string) => void;
  fDstId: string;
  setFDstId: (v: string) => void;
  fAmount: string;
  setFAmount: (v: string) => void;
  fFee: string;
  setFFee: (v: string) => void;
  fReceived: string;
  setFReceived: (v: string) => void;
  fRate: string;
  setFRate: (v: string) => void;
  fAutoConfirm: boolean;
  setFAutoConfirm: (v: boolean) => void;
  fNotes: string;
  setFNotes: (v: string) => void;
  fProof: File | null;
  setFProof: (v: File | null) => void;
  onAccountSubmit: (e: FormEvent) => void;
  onBalanceSubmit: (e: FormEvent, account: TreasuryAccount) => void;
  onTransferSubmit: (e: FormEvent) => void;
  onConfirmSubmit: (e: FormEvent, tx: TreasuryTransfer) => void;
}

export function TreasuryModals({
  modal,
  busy,
  onClose,
  accounts,
  stores,
  ledger,
  curChoices,
  fName,
  setFName,
  fScope,
  setFScope,
  fType,
  setFType,
  fStoreId,
  setFStoreId,
  fCurrency,
  setFCurrency,
  fKind,
  setFKind,
  fSrcId,
  setFSrcId,
  fDstId,
  setFDstId,
  fAmount,
  setFAmount,
  fFee,
  setFFee,
  fReceived,
  setFReceived,
  fRate,
  setFRate,
  fAutoConfirm,
  setFAutoConfirm,
  fNotes,
  setFNotes,
  fProof,
  setFProof,
  onAccountSubmit,
  onBalanceSubmit,
  onTransferSubmit,
  onConfirmSubmit,
}: TreasuryModalsProps) {
  return (
    <ModalPortal isOpen={Boolean(modal)} onClose={() => !busy && onClose()} closeOnBackdropClick={!busy}>
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-3xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-black text-base text-stone-950 dark:text-white">
            {modal?.kind === 'account' && 'Nueva Cuenta / Bóveda'}
            {modal?.kind === 'balance' && `Ledger · ${modal.account.name}`}
            {modal?.kind === 'transfer' && 'Nuevo Traslado Interno / FX'}
            {modal?.kind === 'confirm' && `Confirmar ${modal.tx.transfer_number}`}
            {modal?.kind === 'ledger' && `Kardex · ${modal.account.name}`}
          </h3>
          <button
            type="button"
            aria-label="Cerrar modal"
            disabled={busy}
            onClick={onClose}
            className="min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center p-1.5 rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {modal?.kind === 'account' && (
          <form onSubmit={onAccountSubmit} className="space-y-3 text-xs">
            <div>
              <label htmlFor="treasury-acc-name" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Nombre de cuenta</label>
              <input id="treasury-acc-name" required value={fName} onChange={(e) => setFName(e.target.value)} placeholder="Ej: Bóveda Principal" className="w-full min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white text-base sm:text-xs" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="treasury-acc-scope" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Ámbito</label>
                <select id="treasury-acc-scope" value={fScope} onChange={(e) => setFScope(e.target.value as TreasuryAccount['account_scope'])} className="w-full min-h-11 sm:min-h-0 sm:h-9 px-2 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white text-base sm:text-xs">
                  {Object.entries(SCOPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="treasury-acc-type" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Tipo</label>
                <select id="treasury-acc-type" value={fType} onChange={(e) => setFType(e.target.value)} className="w-full min-h-11 sm:min-h-0 sm:h-9 px-2 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white text-base sm:text-xs">
                  {['CASH', 'BANK', 'ZELLE', 'BINANCE', 'PAGO_MOVIL', 'OTHER'].map((t) => (
                    <option key={t} value={t}>{formatAdminEnum(TREASURY_ACCOUNT_TYPE_LABELS, t)}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="treasury-acc-currency" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Moneda</label>
                <select id="treasury-acc-currency" value={fCurrency} onChange={(e) => setFCurrency(e.target.value)} className="w-full min-h-11 sm:min-h-0 sm:h-9 px-2 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white text-base sm:text-xs">
                  {curChoices.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="treasury-acc-amount" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Saldo inicial</label>
                <input id="treasury-acc-amount" type="number" step="0.01" min="0" value={fAmount} onChange={(e) => setFAmount(e.target.value)} placeholder="0.00" className="w-full min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white font-mono text-base sm:text-xs" />
              </div>
            </div>
            {['STORE_SAFE_VAULT', 'STORE_PETTY_CASH'].includes(fScope) && stores.length > 0 && (
              <div>
                <label htmlFor="treasury-acc-store" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Sucursal</label>
                <select id="treasury-acc-store" value={fStoreId} onChange={(e) => setFStoreId(e.target.value)} className="w-full min-h-11 sm:min-h-0 sm:h-9 px-2 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white text-base sm:text-xs">
                  {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
            )}
            <button type="submit" disabled={busy} className="w-full min-h-11 sm:min-h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer">{busy ? 'Guardando...' : 'Crear Cuenta'}</button>
          </form>
        )}

        {modal?.kind === 'balance' && (
          <form onSubmit={(e) => onBalanceSubmit(e, modal.account)} className="space-y-3 text-xs">
            <div>
              <label htmlFor="treasury-balance-amount" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Monto ({modal.account.currency})</label>
              <input id="treasury-balance-amount" type="number" step="0.01" required value={fAmount} onChange={(e) => setFAmount(e.target.value)} placeholder={`Monto (${modal.account.currency})`} className="w-full min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white font-mono text-base sm:text-xs" />
            </div>
            <div>
              <label htmlFor="treasury-balance-notes" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Motivo / Referencia</label>
              <input id="treasury-balance-notes" required minLength={2} value={fNotes} onChange={(e) => setFNotes(e.target.value)} placeholder="Motivo / Referencia" className="w-full min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white text-base sm:text-xs" />
            </div>
            <button type="submit" disabled={busy} className="w-full min-h-11 sm:min-h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer">{busy ? 'Aplicando...' : 'Registrar en Ledger'}</button>
          </form>
        )}

        {modal?.kind === 'transfer' && (
          <form onSubmit={onTransferSubmit} className="space-y-3 text-xs">
            <div>
              <label htmlFor="treasury-tr-kind" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Tipo de traslado</label>
              <select id="treasury-tr-kind" value={fKind} onChange={(e) => setFKind(e.target.value)} className="w-full min-h-11 sm:min-h-0 sm:h-9 px-2 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white text-base sm:text-xs">
                {['VAULT_TO_BANK', 'VAULT_TO_VAULT', 'BANK_TO_BANK', 'FX_EXCHANGE'].map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label htmlFor="treasury-tr-src" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Cuenta origen</label>
                <select id="treasury-tr-src" value={fSrcId} onChange={(e) => setFSrcId(e.target.value)} className="w-full min-h-11 sm:min-h-0 sm:h-9 px-2 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white text-base sm:text-xs">
                  {accounts.map((a) => <option key={a.id} value={a.id}>De: {a.name} ({a.currency})</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="treasury-tr-dst" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Cuenta destino</label>
                <select id="treasury-tr-dst" value={fDstId} onChange={(e) => setFDstId(e.target.value)} className="w-full min-h-11 sm:min-h-0 sm:h-9 px-2 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white text-base sm:text-xs">
                  {accounts.map((a) => <option key={a.id} value={a.id}>A: {a.name} ({a.currency})</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label htmlFor="treasury-tr-amount" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Enviado</label>
                <input id="treasury-tr-amount" type="number" step="0.01" min="0.01" required value={fAmount} onChange={(e) => setFAmount(e.target.value)} placeholder="0.00" className="w-full min-h-11 sm:min-h-0 sm:h-9 px-2.5 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white font-mono text-base sm:text-xs" />
              </div>
              <div>
                <label htmlFor="treasury-tr-fee" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Comisión</label>
                <input id="treasury-tr-fee" type="number" step="0.01" min="0" value={fFee} onChange={(e) => setFFee(e.target.value)} placeholder="0.00" className="w-full min-h-11 sm:min-h-0 sm:h-9 px-2.5 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white font-mono text-base sm:text-xs" />
              </div>
              <div>
                <label htmlFor="treasury-tr-rate" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Tasa FX</label>
                <input id="treasury-tr-rate" type="number" step="0.0001" min="0.0001" value={fRate} onChange={(e) => setFRate(e.target.value)} placeholder="1.0000" className="w-full min-h-11 sm:min-h-0 sm:h-9 px-2.5 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white font-mono text-base sm:text-xs" />
              </div>
            </div>
<<<<<<< ours
            <label htmlFor="treasury-tr-autoconfirm" className="flex items-center gap-2 font-semibold min-h-10 cursor-pointer">
              <input id="treasury-tr-autoconfirm" type="checkbox" checked={fAutoConfirm} onChange={(e) => setFAutoConfirm(e.target.checked)} className="w-4 h-4" /> Confirmar recepción inmediata (FX/Banco)
=======
            <label htmlFor="treasury-tr-autoconfirm" className="flex items-center gap-2.5 font-semibold min-h-11 cursor-pointer">
              <input id="treasury-tr-autoconfirm" type="checkbox" checked={fAutoConfirm} onChange={(e) => setFAutoConfirm(e.target.checked)} className="h-5 w-5 sm:h-4 sm:w-4 rounded accent-emerald-600 cursor-pointer shrink-0" /> Confirmar recepción inmediata (FX/Banco)
>>>>>>> theirs
            </label>
            {fAutoConfirm && (
              <div>
                <label htmlFor="treasury-tr-received" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Monto recibido</label>
                <input id="treasury-tr-received" type="number" step="0.01" min="0" value={fReceived} onChange={(e) => setFReceived(e.target.value)} placeholder="Monto recibido en moneda destino" className="w-full min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white font-mono text-base sm:text-xs" />
              </div>
            )}
            <div>
              <label htmlFor="treasury-tr-notes" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Notas / Referencia bancaria</label>
              <input id="treasury-tr-notes" value={fNotes} onChange={(e) => setFNotes(e.target.value)} placeholder="Notas / Referencia bancaria" className="w-full min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white text-base sm:text-xs" />
            </div>
            <label htmlFor="treasury-tr-proof" className="flex items-center gap-2 px-3 min-h-11 rounded-xl border border-dashed border-stone-300 dark:border-zinc-700 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />{fProof ? fProof.name : 'Adjuntar comprobante privado (opcional)'}
              <input id="treasury-tr-proof" type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => setFProof(e.target.files?.[0] || null)} />
            </label>
            <button type="submit" disabled={busy} className="w-full min-h-11 sm:min-h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer">{busy ? 'Procesando...' : 'Ejecutar Traslado'}</button>
          </form>
        )}

        {modal?.kind === 'confirm' && (
          <form onSubmit={(e) => onConfirmSubmit(e, modal.tx)} className="space-y-3 text-xs">
            <p className="text-stone-600 dark:text-zinc-400">Enviado: <strong>{Number(modal.tx.sent_amount_original).toFixed(2)} {modal.tx.sent_currency}</strong></p>
            <div>
              <label htmlFor="treasury-confirm-received" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Recibido ({modal.tx.received_currency})</label>
              <input id="treasury-confirm-received" type="number" step="0.01" min="0" required value={fReceived} onChange={(e) => setFReceived(e.target.value)} placeholder={`Recibido (${modal.tx.received_currency})`} className="w-full min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white font-mono text-base sm:text-xs" />
            </div>
            <div>
              <label htmlFor="treasury-confirm-notes" className="block text-[11px] font-bold text-stone-600 dark:text-zinc-300 mb-1">Observaciones</label>
              <input id="treasury-confirm-notes" value={fNotes} onChange={(e) => setFNotes(e.target.value)} placeholder="Observaciones (si hay faltante)" className="w-full min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-xl border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-950 dark:text-white text-base sm:text-xs" />
            </div>
            <button type="submit" disabled={busy} className="w-full min-h-11 sm:min-h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer">{busy ? 'Confirmando...' : 'Confirmar Recepción Física'}</button>
          </form>
        )}

        {modal?.kind === 'ledger' && (
          <div className="space-y-2 max-h-80 overflow-y-auto text-xs">
            {ledger.length === 0 ? <p className="text-stone-500">Sin movimientos en el kardex.</p> : ledger.map((l) => (
              <div key={l.id} className="flex items-center justify-between p-2 rounded-xl bg-stone-50 dark:bg-zinc-900">
                <div>
                  <p className="font-bold">{formatAdminEnum(TREASURY_ENTRY_TYPE_LABELS, l.entry_type)}</p>
                  <p className="text-[11px] text-stone-500">{l.notes}</p>
                </div>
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
  );
}
