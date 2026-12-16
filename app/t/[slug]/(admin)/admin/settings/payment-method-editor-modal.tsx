'use client';

import {
  Coins,
  Loader2,
  Mail,
  Plus,
  Save,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ModalPortal } from '@/components/ui/modal-portal';
import { Textarea } from '@/components/ui/textarea';
import { cn, getCurrencySymbol } from '@/lib/utils';
import { PaymentMethodBankFields } from './payment-method-bank-fields';
import type {
  BankTransferConfig,
  PagoMovilConfig,
  PaymentFieldDetail,
  ZelleConfig,
} from '@/lib/payment-methods';
import { VENEZUELAN_BANKS } from '@/lib/plugins/local-venezuela';

export interface EditingState {
  isNew: boolean;
  code: string;
  name: string;
  currency: string;
  is_active: boolean;
  requires_reference: boolean;
  requires_proof: boolean;
  available_in_storefront: boolean;
  available_in_pos: boolean;
  instructions: string;
  details: PaymentFieldDetail[];
  pago_movil?: PagoMovilConfig;
  bank_transfer?: BankTransferConfig;
  zelle?: ZelleConfig;
}

interface PaymentMethodEditorModalProps {
  editing: EditingState;
  setEditing: React.Dispatch<React.SetStateAction<EditingState | null>>;
  primaryCurrency?: string;
  secondaryCurrency?: string;
  isLocalVenezuela?: boolean;
  saving: boolean;
  onSave: () => void;
  onClose: () => void;
}

const CURRENCY_META: Record<string, { label: string; hint: string }> = {
  USD: { label: 'Dólares', hint: 'Cobro directo en divisa o cuenta exterior' },
  EUR: { label: 'Euros', hint: 'Cobro en euros europeos' },
  VES: { label: 'Bolívares', hint: 'Convierte automáticamente con Tasa Oficial BCV' },
  COP: { label: 'Pesos COP', hint: 'Cobro en moneda local de Colombia' },
  CLP: { label: 'Pesos CLP', hint: 'Cobro en moneda local de Chile' },
};

export function PaymentMethodEditorModal({
  editing,
  setEditing,
  primaryCurrency = 'USD',
  secondaryCurrency = '',
  isLocalVenezuela = false,
  saving,
  onSave,
  onClose,
}: PaymentMethodEditorModalProps) {
  const isVeActive = Boolean(
    isLocalVenezuela ||
      secondaryCurrency.toUpperCase() === 'VES' ||
      primaryCurrency.toUpperCase() === 'VES'
  );
  const currencyCodes = Array.from(
    new Set(
      [
        primaryCurrency,
        secondaryCurrency,
        'USD',
        'EUR',
        ...(isVeActive ? ['VES'] : []),
        'COP',
        'CLP',
      ]
        .map((c) => c.toUpperCase())
        .filter(Boolean)
    )
  );
  const currentCurrencySymbol = getCurrencySymbol(editing.currency);
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  return (
    <ModalPortal
      isOpen
      onClose={onClose}
      backdropClassName="bg-black/65 backdrop-blur-xs"
    >
      <div className="bg-white dark:bg-[#121214] border border-slate-200 dark:border-zinc-800 rounded-t-3xl sm:rounded-3xl max-w-2xl w-full p-6 shadow-2xl space-y-5 max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-zinc-800">
          <div>
            <h3 className="text-lg font-extrabold text-slate-950 dark:text-white">
              {editing.isNew ? `Nuevo Método de Pago (${primaryCurrency})` : `Configurar: ${editing.name}`}
            </h3>
            <p className="text-xs text-slate-700 dark:text-zinc-400">
              Define los datos bancarios o de cuenta que verá el comprador en el checkout.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar edición de método de pago"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label className="text-sm font-bold text-slate-800 dark:text-zinc-200">
              Nombre Visible *
            </Label>
            <Input
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              placeholder={`Ej. Zelle, Transferencia ${primaryCurrency} (${primarySymbol}), Binance Pay`}
              className="h-10 bg-slate-50 dark:bg-zinc-900 border-slate-300 dark:border-zinc-800"
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-sm font-bold text-slate-800 dark:text-zinc-200">
              Código Interno {editing.isNew ? '(Auto o manual)' : '(Fijo)'}
            </Label>
            <Input
              disabled={!editing.isNew}
              value={editing.code}
              onChange={(e) => setEditing({ ...editing, code: e.target.value.toUpperCase() })}
              placeholder="Ej. ZELLE o BINANCE_PAY"
              className="h-10 font-mono uppercase bg-slate-50 dark:bg-zinc-900 border-slate-300 dark:border-zinc-800"
            />
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-slate-100 dark:bg-zinc-800/70 border border-slate-200 dark:border-zinc-700 space-y-2.5">
          <div className="flex items-center justify-between">
            <Label className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
              <Coins className="w-4 h-4 text-amber-500" />
              Moneda de Cobro del Método *
            </Label>
            <Badge
              variant="outline"
              className={cn(
                'text-[10px] font-mono font-bold',
                editing.currency === 'VES'
                  ? 'border-amber-500/50 text-amber-700 dark:text-amber-400 bg-amber-500/10'
                  : 'border-emerald-500/50 text-emerald-700 dark:text-emerald-400 bg-emerald-500/10'
              )}
            >
              {editing.currency === 'VES'
                ? 'Bolívares (Tasa BCV)'
                : `${CURRENCY_META[editing.currency]?.label || editing.currency} (${currentCurrencySymbol})`}
            </Badge>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {currencyCodes.map((code) => {
              const selected = editing.currency.toUpperCase() === code;
              const sym = getCurrencySymbol(code);
              const meta = CURRENCY_META[code] || { label: code, hint: 'Moneda configurada' };
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => setEditing({ ...editing, currency: code })}
                  className={cn(
                    'p-2.5 rounded-xl border text-left flex items-start gap-2 transition cursor-pointer',
                    selected
                      ? 'bg-white dark:bg-zinc-900 border-emerald-500 ring-2 ring-emerald-500/20 shadow-xs'
                      : 'bg-slate-50 dark:bg-zinc-900/40 border-slate-200 dark:border-zinc-800 opacity-75 hover:opacity-100'
                  )}
                >
                  <div className={cn('w-3.5 h-3.5 rounded-full border mt-0.5 flex items-center justify-center shrink-0', selected ? 'border-emerald-500 bg-emerald-500' : 'border-slate-400')}>
                    {selected && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                  </div>
                  <div className="min-w-0">
                    <span className="font-extrabold text-xs text-slate-950 dark:text-white block truncate">
                      {code} ({sym})
                    </span>
                    <span className="text-[10px] text-slate-500 dark:text-zinc-400 block leading-tight truncate">
                      {meta.label}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { key: 'available_in_storefront', label: 'Vitrina Online' },
            { key: 'available_in_pos', label: 'Terminal POS' },
            { key: 'requires_reference', label: 'Exigir Referencia' },
            { key: 'requires_proof', label: 'Exigir Comprobante' },
          ].map((opt) => {
            const checked = editing[opt.key as keyof EditingState] as boolean;
            return (
              <label
                key={opt.key}
                className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 cursor-pointer transition ${
                  checked
                    ? 'bg-lime-500/15 border-lime-500 text-slate-950 dark:text-white'
                    : 'bg-slate-50 dark:bg-zinc-900 border-slate-300 dark:border-zinc-800 text-slate-700 dark:text-zinc-300'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => setEditing({ ...editing, [opt.key]: e.target.checked })}
                  className="rounded accent-red-600 w-4 h-4"
                />
                <span>{opt.label}</span>
              </label>
            );
          })}
        </div>

        {editing.code === 'PAGO_MOVIL' ? (
          <div className="p-4 rounded-2xl bg-lime-500/10 border-2 border-lime-500/30 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-lime-600 dark:text-lime-400" />
                <span className="text-xs font-black uppercase tracking-wider text-slate-950 dark:text-white">
                  Datos de Cuenta para Pago Móvil (Venezuela)
                </span>
              </div>
              <Badge
                variant="outline"
                className="text-[10px] border-lime-500/50 text-lime-700 dark:text-lime-400 font-bold"
              >
                SUDEBAN C2P / P2P
              </Badge>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-bold text-slate-800 dark:text-zinc-200">
                  Banco Receptor *
                </Label>
                <select
                  value={editing.pago_movil?.bank_code || ''}
                  onChange={(e) => {
                    const selectedCode = e.target.value;
                    const bank = VENEZUELAN_BANKS.find((b) => b.code === selectedCode);
                    setEditing({
                      ...editing,
                      pago_movil: {
                        ...(editing.pago_movil || {
                          bank_code: '',
                          bank_name: '',
                          phone: '',
                          id_doc: '',
                          beneficiary: '',
                        }),
                        bank_code: selectedCode,
                        bank_name: bank ? bank.shortName : '',
                      },
                    });
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-base sm:text-xs font-semibold text-slate-950 dark:text-white focus:ring-2 focus:ring-lime-500 focus:outline-none"
                >
                  <option value="">Selecciona el banco del comercio...</option>
                  {VENEZUELAN_BANKS.map((b) => (
                    <option key={b.code} value={b.code}>
                      {b.code} - {b.shortName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-800 dark:text-zinc-200">
                  Documento de Identidad (Cédula / RIF) *
                </Label>
                <div className="flex gap-2">
                  <select
                    value={(() => {
                      const doc = editing.pago_movil?.id_doc || '';
                      const match = doc.match(/^([VEJG])/i);
                      return match ? match[1].toUpperCase() : 'V';
                    })()}
                    onChange={(e) => {
                      const prefix = e.target.value;
                      const currentNum = (editing.pago_movil?.id_doc || '').replace(
                        /^[VEJG]-?/i,
                        ''
                      );
                      setEditing({
                        ...editing,
                        pago_movil: {
                          ...(editing.pago_movil || {
                            bank_code: '',
                            bank_name: '',
                            phone: '',
                            id_doc: '',
                            beneficiary: '',
                          }),
                          id_doc: currentNum ? `${prefix}-${currentNum}` : prefix,
                        },
                      });
                    }}
                    className="w-16 h-10 px-2 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-base sm:text-xs font-black text-slate-950 dark:text-white focus:ring-2 focus:ring-lime-500 focus:outline-none text-center"
                  >
                    <option value="V">V-</option>
                    <option value="J">J-</option>
                    <option value="E">E-</option>
                    <option value="G">G-</option>
                  </select>
                  <Input
                    value={(editing.pago_movil?.id_doc || '').replace(/^[VEJG]-?/i, '')}
                    onChange={(e) => {
                      const numOnly = e.target.value.replace(/\D/g, '').slice(0, 9);
                      const currentDoc = editing.pago_movil?.id_doc || '';
                      const prefix = currentDoc.match(/^([VEJG])/i)?.[1]?.toUpperCase() || 'V';
                      setEditing({
                        ...editing,
                        pago_movil: {
                          ...(editing.pago_movil || {
                            bank_code: '',
                            bank_name: '',
                            phone: '',
                            id_doc: '',
                            beneficiary: '',
                          }),
                          id_doc: numOnly ? `${prefix}-${numOnly}` : '',
                        },
                      });
                    }}
                    placeholder="Ej: 21276890"
                    className="flex-1 sm:text-xs font-mono font-bold h-10 bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-800"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-800 dark:text-zinc-200">
                  Teléfono Celular Afiliado *
                </Label>
                <div className="flex gap-2">
                  <select
                    value={(() => {
                      const p = editing.pago_movil?.phone || '';
                      const clean = p.replace(/\D/g, '');
                      const pref = clean.startsWith('58')
                        ? '0' + clean.slice(2, 5)
                        : clean.slice(0, 4);
                      return ['0412', '0414', '0424', '0416', '0426'].includes(pref)
                        ? pref
                        : '0414';
                    })()}
                    onChange={(e) => {
                      const pref = e.target.value;
                      const clean = (editing.pago_movil?.phone || '').replace(/\D/g, '');
                      const numPart = clean.startsWith('58') ? clean.slice(5) : clean.slice(4);
                      setEditing({
                        ...editing,
                        pago_movil: {
                          ...(editing.pago_movil || {
                            bank_code: '',
                            bank_name: '',
                            phone: '',
                            id_doc: '',
                            beneficiary: '',
                          }),
                          phone: `${pref}${numPart.slice(0, 7)}`,
                        },
                      });
                    }}
                    className="w-24 h-10 px-2 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-base sm:text-xs font-mono font-bold text-slate-950 dark:text-white focus:ring-2 focus:ring-lime-500 focus:outline-none text-center"
                  >
                    <option value="0414">0414</option>
                    <option value="0424">0424</option>
                    <option value="0412">0412</option>
                    <option value="0416">0416</option>
                    <option value="0426">0426</option>
                  </select>
                  <Input
                    value={(() => {
                      const clean = (editing.pago_movil?.phone || '').replace(/\D/g, '');
                      return clean.startsWith('58') ? clean.slice(5) : clean.slice(4);
                    })()}
                    onChange={(e) => {
                      const numPart = e.target.value.replace(/\D/g, '').slice(0, 7);
                      const clean = (editing.pago_movil?.phone || '').replace(/\D/g, '');
                      const currentPref = clean.startsWith('58')
                        ? '0' + clean.slice(2, 5)
                        : clean.slice(0, 4);
                      const validPref = ['0412', '0414', '0424', '0416', '0426'].includes(
                        currentPref
                      )
                        ? currentPref
                        : '0414';
                      setEditing({
                        ...editing,
                        pago_movil: {
                          ...(editing.pago_movil || {
                            bank_code: '',
                            bank_name: '',
                            phone: '',
                            id_doc: '',
                            beneficiary: '',
                          }),
                          phone: numPart ? `${validPref}${numPart}` : '',
                        },
                      });
                    }}
                    placeholder="1234567"
                    className="flex-1 sm:text-xs font-mono font-bold h-10 bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-800"
                  />
                </div>
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-bold text-slate-800 dark:text-zinc-200">
                  Nombre del Titular / Comercio *
                </Label>
                <Input
                  value={editing.pago_movil?.beneficiary || ''}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      pago_movil: {
                        ...(editing.pago_movil || {
                          bank_code: '',
                          bank_name: '',
                          phone: '',
                          id_doc: '',
                          beneficiary: '',
                        }),
                        beneficiary: e.target.value,
                      },
                    })
                  }
                  placeholder="Ej: Shop Market C.A. o Nombre del Propietario"
                  className="sm:text-xs h-10 bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-800 font-semibold"
                />
              </div>
            </div>
          </div>
        ) : editing.code === 'BANK_TRANSFER' ? (
          <PaymentMethodBankFields
            editing={editing}
            setEditing={setEditing}
            currentCurrencySymbol={currentCurrencySymbol}
            isVeBank={Boolean(isLocalVenezuela || editing.currency.toUpperCase() === 'VES')}
          />
        ) : editing.code === 'ZELLE' ? (
          <div className="p-4 rounded-2xl bg-purple-500/10 border-2 border-purple-500/30 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                <span className="text-xs font-black uppercase tracking-wider text-slate-950 dark:text-white">
                  Datos de Cuenta Zelle (USD)
                </span>
              </div>
              <Badge
                variant="outline"
                className="text-[10px] border-purple-500/50 text-purple-700 dark:text-purple-400 font-bold"
              >
                Internacional
              </Badge>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-bold text-slate-800 dark:text-zinc-200">
                  Correo Electrónico o Teléfono Zelle *
                </Label>
                <Input
                  value={editing.zelle?.email || ''}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      zelle: {
                        ...(editing.zelle || { email: '', beneficiary: '' }),
                        email: e.target.value.trim(),
                      },
                    })
                  }
                  placeholder="pagos@micomercio.com ó +1 555 123 4567"
                  className="sm:text-xs font-mono font-bold h-10 bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-800"
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-bold text-slate-800 dark:text-zinc-200">
                  Nombre del Titular Zelle *
                </Label>
                <Input
                  value={editing.zelle?.beneficiary || ''}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      zelle: {
                        ...(editing.zelle || { email: '', beneficiary: '' }),
                        beneficiary: e.target.value,
                      },
                    })
                  }
                  placeholder="Ej: Shop Market LLC"
                  className="sm:text-xs h-10 bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-800 font-semibold"
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <Label className="text-sm font-bold text-slate-800 dark:text-zinc-200">
                Datos de Cuenta / Recepción (Visible al Cliente)
              </Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setEditing({
                    ...editing,
                    details: [...editing.details, { label: '', value: '' }],
                  })
                }
                className="text-xs font-bold h-8 rounded-lg cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 mr-1" />
                Agregar Campo
              </Button>
            </div>

            <div className="space-y-2">
              {editing.details.map((detail, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <Input
                    value={detail.label}
                    onChange={(e) => {
                      const next = [...editing.details];
                      next[idx] = { ...next[idx], label: e.target.value };
                      setEditing({ ...editing, details: next });
                    }}
                    placeholder="Etiqueta (Ej. Banco, Titular, Correo)"
                    className="flex-1 h-9 bg-slate-50 dark:bg-zinc-900 border-slate-300 dark:border-zinc-800"
                  />
                  <Input
                    value={detail.value}
                    onChange={(e) => {
                      const next = [...editing.details];
                      next[idx] = { ...next[idx], value: e.target.value };
                      setEditing({ ...editing, details: next });
                    }}
                    placeholder="Dato (Ej. pagos@micomercio.com)"
                    className="flex-1 font-mono h-9 bg-slate-50 dark:bg-zinc-900 border-slate-300 dark:border-zinc-800"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const next = editing.details.filter((_, i) => i !== idx);
                      setEditing({ ...editing, details: next });
                    }}
                    className="p-2 text-rose-600 hover:bg-rose-500/10 rounded-lg cursor-pointer"
                    title="Quitar fila"
                    aria-label="Quitar fila"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <Label className="text-sm font-bold text-slate-800 dark:text-zinc-200">
            Instrucciones para el Cliente
          </Label>
          <Textarea
            rows={2}
            value={editing.instructions}
            onChange={(e) => setEditing({ ...editing, instructions: e.target.value })}
            placeholder={`Ej. Envía el pago exacto en ${editing.currency || primaryCurrency} y adjunta el comprobante junto al número de confirmación.`}
            className="bg-slate-50 dark:bg-zinc-900 border-slate-300 dark:border-zinc-800"
          />
        </div>

        <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200 dark:border-zinc-800">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="rounded-xl text-sm font-bold cursor-pointer"
          >
            Cancelar
          </Button>
          <Button
            type="button"
            disabled={saving}
            onClick={onSave}
            className="bg-lime-500 hover:bg-lime-600 text-black font-extrabold text-sm rounded-xl px-5 cursor-pointer"
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                Guardando...
              </>
            ) : (
              <>
                <Save className="w-4 h-4 mr-1.5" />
                Guardar Método
              </>
            )}
          </Button>
        </div>
      </div>
    </ModalPortal>
  );
}
