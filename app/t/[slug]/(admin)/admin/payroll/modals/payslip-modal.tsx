'use client';

import { MessageCircle, FileText, X, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ModalPortal } from '@/components/ui/modal-portal';
import { getCurrencySymbol, getRateLabel } from '@/lib/utils';
import { type Run, type RunLine, formatPrimary, formatSecondary } from '../payroll-types';

export function PayslipModal({
  line,
  run,
  businessName,
  primaryCurrency = 'USD',
  secondaryCurrency = '',
  onClose,
}: {
  line: RunLine;
  run: Run;
  businessName: string;
  primaryCurrency?: string;
  secondaryCurrency?: string;
  onClose: () => void;
}) {
  const showSecondaryCurrency = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency);
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const secondarySymbol = showSecondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';
  const handlePrint = () => {
    window.print();
  };

  const isVe = secondaryCurrency === 'VES';
  const whatsappText = encodeURIComponent(
    `📄 *RECIBO DE PAGO — ${businessName} (${run.period_code})*\n` +
    `🔖 *Nº Recibo:* ${line.receipt_number || 'N/A'}\n` +
    `👤 *Colaborador:* ${line.first_name} ${line.last_name} (${line.id_document})\n` +
    `💼 *Cargo:* ${line.job_title}\n` +
    `📅 *Días laborados:* ${line.days_worked}\n` +
    `💵 *Sueldo Base:* ${formatPrimary(line.base_salary_primary, primarySymbol)}\n` +
    (line.commissions_primary > 0 ? `📈 *Comisiones:* ${formatPrimary(line.commissions_primary, primarySymbol)}\n` : '') +
    (line.deductions_primary > 0 ? `🔻 *Deducciones (Ley/Adelantos):* -${formatPrimary(line.deductions_primary, primarySymbol)}\n` : '') +
    `💰 *NETO A COBRAR:* ${formatPrimary(line.net_salary_primary, primarySymbol)}${showSecondaryCurrency ? ` (${formatSecondary(line.net_salary_secondary, secondarySymbol)})` : ''}\n` +
    (showSecondaryCurrency ? `🏛️ *${getRateLabel(isVe)} Aplicada:* ${line.exchange_rate_snapshot.toFixed(4)} ${secondarySymbol}/${primarySymbol}\n` : '') +
    `\n_Gracias por su valioso compromiso._`
  );

  const phoneClean = line.phone ? line.phone.replace(/[^0-9]/g, '') : '';
  const waUrl = phoneClean.length >= 10
    ? `https://wa.me/${phoneClean}?text=${whatsappText}`
    : `https://wa.me/?text=${whatsappText}`;

  return (
    <ModalPortal
      isOpen={true}
      onClose={onClose}
      backdropClassName="bg-black/50 backdrop-blur-sm print:hidden"
      dialogClassName="print:static print:overflow-visible print:bg-white"
    >
      <div className="bg-white dark:bg-[#18181b] rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-stone-200 dark:border-zinc-800 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-stone-200 dark:border-zinc-800">
          <h3 className="font-bold text-lg text-stone-900 dark:text-white flex items-center gap-2">
            <FileText className="w-5 h-5 text-rose-600" />
            Recibo Digital de Pago
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar recibo"
            className="text-stone-400 hover:text-stone-700 dark:hover:text-zinc-200 min-w-11 min-h-11 -mr-2 flex items-center justify-center rounded-xl shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div id="printable-payslip" className="p-4 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50/50 dark:bg-zinc-900/50 space-y-3 font-sans text-xs">
          <div className="flex justify-between gap-2 border-b pb-2 border-stone-200 dark:border-zinc-800">
            <div className="min-w-0">
              <div className="font-bold text-stone-900 dark:text-white text-sm truncate">{businessName}</div>
              <div className="text-stone-400">Comprobante de Pago de Nómina</div>
            </div>
            <div className="text-right shrink-0">
              <div className="font-mono font-bold text-rose-600">{line.receipt_number || 'BORRADOR'}</div>
              <div className="font-mono text-stone-700 dark:text-zinc-300 font-semibold">{run.period_code}</div>
              <div className="text-stone-400">Corrida {run.run_number}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-2 text-stone-600 dark:text-zinc-300">
            <div>Colaborador: <strong>{line.first_name} {line.last_name}</strong></div>
            <div>Documento / ID: <strong className="font-mono">{line.id_document}</strong></div>
            <div>Cargo: <strong>{line.job_title}</strong></div>
            <div>Departamento: <strong>{line.department}</strong></div>
            <div>Días trabajados: <strong>{line.days_worked} días</strong></div>
            {showSecondaryCurrency && (
              <div>
                {getRateLabel(isVe)}:{' '}
                <strong className="font-mono">
                  {line.exchange_rate_snapshot.toFixed(4)} {secondarySymbol}/{primarySymbol}
                </strong>
              </div>
            )}
          </div>

          <div className="border-t border-b py-2 border-stone-200 dark:border-zinc-800 space-y-1">
            <div className="font-bold text-stone-700 dark:text-zinc-300 uppercase text-[10px] tracking-wider mb-1">
              Desglose de Liquidación
            </div>
            {line.concepts_breakdown && line.concepts_breakdown.map((c, idx) => (
              <div key={idx} className="flex justify-between items-center text-xs">
                <span className={c.type === 'DEDUCTION' || c.type === 'RETENTION' ? 'text-rose-600' : 'text-stone-700 dark:text-zinc-300'}>
                  {c.name}
                </span>
                <span className="font-mono font-semibold">
                  {c.type === 'DEDUCTION' || c.type === 'RETENTION' ? '-' : '+'}
                  {formatPrimary(c.amount_primary, primarySymbol)}
                  {showSecondaryCurrency && c.amount_secondary ? ` (${formatSecondary(c.amount_secondary, secondarySymbol)})` : ''}
                </span>
              </div>
            ))}
          </div>

          <div className="flex justify-between items-center pt-1 font-bold text-sm">
            <span className="text-stone-900 dark:text-white">NETO A COBRAR:</span>
            <div className="text-right">
              <div className="text-emerald-600 dark:text-emerald-400 text-base font-extrabold font-mono">
                {formatPrimary(line.net_salary_primary, primarySymbol)}
              </div>
              {showSecondaryCurrency && (
                <div className="text-xs text-stone-500 font-mono">
                  {formatSecondary(line.net_salary_secondary, secondarySymbol)}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap justify-between items-center gap-2 pt-2">
          <Button variant="outline" size="sm" onClick={onClose} className="rounded-xl text-xs">
            Cerrar
          </Button>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handlePrint}
              className="rounded-xl text-xs border-stone-300"
            >
              <Printer className="w-3.5 h-3.5 mr-1" />
              Imprimir
            </Button>

            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center min-h-11 sm:min-h-8 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-medium text-xs shadow-sm transition"
            >
              <MessageCircle className="w-4 h-4 mr-1.5" />
              WhatsApp
            </a>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
