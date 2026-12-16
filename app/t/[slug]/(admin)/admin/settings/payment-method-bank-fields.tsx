'use client';

import { Building2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { VENEZUELAN_BANKS } from '@/lib/plugins/local-venezuela';
import { cn } from '@/lib/utils';
import type { BankTransferConfig } from '@/lib/payment-methods';
import type { EditingState } from './payment-method-editor-modal';

interface PaymentMethodBankFieldsProps {
  editing: EditingState;
  setEditing: React.Dispatch<React.SetStateAction<EditingState | null>>;
  currentCurrencySymbol: string;
  isVeBank: boolean;
}

const EMPTY_BANK: BankTransferConfig = {
  bank_code: '',
  bank_name: '',
  account_number: '',
  account_type: 'Corriente',
  id_doc: '',
  beneficiary: '',
};

export function PaymentMethodBankFields({
  editing,
  setEditing,
  currentCurrencySymbol,
  isVeBank,
}: PaymentMethodBankFieldsProps) {
  const bankState = editing.bank_transfer || EMPTY_BANK;

  const updateBank = (patch: Partial<typeof EMPTY_BANK>) => {
    setEditing({
      ...editing,
      bank_transfer: {
        ...bankState,
        ...patch,
      },
    });
  };

  return (
    <div className="p-4 rounded-2xl bg-blue-500/10 border-2 border-blue-500/30 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Building2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          <span className="text-xs font-black uppercase tracking-wider text-slate-950 dark:text-white truncate">
            {editing.currency === 'VES'
              ? 'Datos de Cuenta Bancaria en Bolívares (Transferencia VES)'
              : `Datos de Cuenta Bancaria (Transferencia ${editing.currency})`}
          </span>
        </div>
        <Badge
          variant="outline"
          className={cn(
            'text-[10px] font-mono font-bold shrink-0',
            editing.currency === 'VES'
              ? 'border-amber-500/50 text-amber-700 dark:text-amber-400 bg-amber-500/10'
              : 'border-blue-500/50 text-blue-700 dark:text-blue-400 bg-blue-500/10'
          )}
        >
          {editing.currency === 'VES' ? 'VES (Tasa BCV)' : `${editing.currency} (${currentCurrencySymbol})`}
        </Badge>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div className="space-y-1.5 sm:col-span-2">
          <Label className="text-xs font-bold text-slate-800 dark:text-zinc-200">
            Banco de la Cuenta *
          </Label>
          {isVeBank ? (
            <select
              value={bankState.bank_code || ''}
              onChange={(e) => {
                const selectedCode = e.target.value;
                const bank = VENEZUELAN_BANKS.find((b) => b.code === selectedCode);
                const currentAcc = bankState.account_number || '';
                const nextAcc =
                  currentAcc.length >= 4 && /^\d{4}/.test(currentAcc)
                    ? `${selectedCode}${currentAcc.slice(4)}`
                    : selectedCode || currentAcc;
                updateBank({
                  bank_code: selectedCode,
                  bank_name: bank ? bank.shortName : '',
                  account_number: nextAcc,
                });
              }}
              className="w-full min-h-11 sm:min-h-0 sm:h-10 px-3 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-base sm:text-xs font-semibold text-slate-950 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
            >
              <option value="">Selecciona el banco...</option>
              {VENEZUELAN_BANKS.map((b) => (
                <option key={b.code} value={b.code}>
                  {b.code} - {b.shortName}
                </option>
              ))}
            </select>
          ) : (
            <Input
              value={bankState.bank_name || ''}
              onChange={(e) => updateBank({ bank_code: '', bank_name: e.target.value })}
              placeholder="Ej: Bancolombia, BBVA, Chase, Banco de Chile..."
              className="min-h-11 sm:min-h-0 sm:h-10 sm:text-xs font-semibold bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-800"
            />
          )}
        </div>

        <div className="space-y-1.5 sm:col-span-2">
          <Label className="text-xs font-bold text-slate-800 dark:text-zinc-200 flex items-center justify-between">
            <span>
              {isVeBank
                ? 'Número de Cuenta Bancaria (20 dígitos) *'
                : 'Número de Cuenta / IBAN / CLABE *'}
            </span>
            {isVeBank && (
              <span className="font-mono text-[10px] text-slate-500">
                {(bankState.account_number || '').replace(/\D/g, '').length} / 20 dígitos
              </span>
            )}
          </Label>
          <Input
            value={bankState.account_number || ''}
            onChange={(e) => {
              const raw = e.target.value;
              const nextVal = isVeBank
                ? raw.replace(/\D/g, '').slice(0, 20)
                : raw.replace(/[^A-Za-z0-9 -]/g, '').slice(0, 34);
              updateBank({ account_number: nextVal });
            }}
            placeholder={isVeBank ? '01080123450100123456' : 'Ej: ES9121000418450200051332'}
            className="min-h-11 sm:min-h-0 sm:h-10 sm:text-xs font-mono font-bold bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-800"
          />
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs font-bold text-slate-800 dark:text-zinc-200">
            Tipo de Cuenta *
          </Label>
          <select
            value={bankState.account_type || 'Corriente'}
            onChange={(e) =>
              updateBank({ account_type: e.target.value as 'Corriente' | 'Ahorro' })
            }
            className="w-full min-h-11 sm:min-h-0 sm:h-10 px-3 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-base sm:text-xs font-semibold text-slate-950 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
          >
            <option value="Corriente">Cuenta Corriente / Checking</option>
            <option value="Ahorro">Cuenta de Ahorro / Savings</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs font-bold text-slate-800 dark:text-zinc-200">
            {isVeBank ? 'Cédula o RIF del Titular *' : 'Documento / ID Fiscal del Titular *'}
          </Label>
          <Input
            value={bankState.id_doc || ''}
            onChange={(e) => updateBank({ id_doc: e.target.value.toUpperCase() })}
            placeholder={isVeBank ? 'J-50123456-7 ó V-12345678' : 'Tax ID / NIT / RUT / DNI'}
            className="min-h-11 sm:min-h-0 sm:h-10 sm:text-xs font-mono font-bold bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-800"
          />
        </div>

        <div className="space-y-1.5 sm:col-span-2">
          <Label className="text-xs font-bold text-slate-800 dark:text-zinc-200">
            Nombre del Titular / Razón Social *
          </Label>
          <Input
            value={bankState.beneficiary || ''}
            onChange={(e) => updateBank({ beneficiary: e.target.value })}
            placeholder="Ej: Nombre del Titular o Empresa"
            className="min-h-11 sm:min-h-0 sm:h-10 sm:text-xs bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-800 font-semibold"
          />
        </div>
      </div>
    </div>
  );
}
