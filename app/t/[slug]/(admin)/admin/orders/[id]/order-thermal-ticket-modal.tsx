'use client';

import { Printer, FileDown, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ModalPortal } from '@/components/ui/modal-portal';
import { getCurrencySymbol } from '@/lib/utils';
import {
  formatDateTime,
  ORDER_STATUS_META,
  type OrderDetail,
  type OrderItemRow,
  type PaymentRow,
  type TenantOrderSettings,
} from './order-detail-types';

interface OrderThermalTicketModalProps {
  order: OrderDetail;
  items: OrderItemRow[];
  payments: PaymentRow[];
  tenantSettings: TenantOrderSettings | null;
  onClose: () => void;
}

export function OrderThermalTicketModal({
  order,
  items,
  payments,
  tenantSettings,
  onClose,
}: OrderThermalTicketModalProps) {
  const primaryPayment = payments[0] || null;
  const primaryCurrency = tenantSettings?.primary_currency || 'USD';
  const secondaryCurrency = tenantSettings?.secondary_currency || '';
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const secondarySymbol = secondaryCurrency ? getCurrencySymbol(secondaryCurrency) : '';
  const appliedRate = parseFloat(order.exchange_rate_applied || '0');
  const showSecondary = Boolean(
    secondaryCurrency &&
      secondaryCurrency !== primaryCurrency &&
      ((order.total_secondary && parseFloat(order.total_secondary) > 0) || appliedRate > 0)
  );

  const handlePrintTicket = () => {
    const ticketElem = document.getElementById('pos-thermal-ticket-content');
    if (!ticketElem) return;

    let printFrame = document.getElementById('pos-print-iframe') as HTMLIFrameElement | null;
    if (!printFrame) {
      printFrame = document.createElement('iframe');
      printFrame.id = 'pos-print-iframe';
      printFrame.style.position = 'fixed';
      printFrame.style.right = '0';
      printFrame.style.bottom = '0';
      printFrame.style.width = '0';
      printFrame.style.height = '0';
      printFrame.style.border = '0';
      document.body.appendChild(printFrame);
    }

    const doc = printFrame.contentWindow?.document;
    if (!doc) {
      window.print();
      return;
    }

    doc.open();
    doc.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Ticket_${String(order.order_number || 'POS')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;')}</title>
          <style>
            @page { size: 80mm auto; margin: 2mm; }
            * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            body {
              font-family: 'Courier New', Courier, monospace, system-ui;
              font-size: 11px; color: #000; background: #fff; margin: 0; padding: 4px;
              line-height: 1.35; width: 100%; max-width: 78mm;
            }
            .text-center { text-align: center; }
            .text-right { text-align: right; }
            .text-left { text-align: left; }
            .font-bold { font-weight: bold; }
            .font-black { font-weight: 900; }
            .uppercase { text-transform: uppercase; }
            .border-b { border-bottom: 1px solid #000; }
            .border-t { border-top: 1px solid #000; }
            .border-dashed { border-bottom: 1px dashed #000; }
            .py-1 { padding-top: 3px; padding-bottom: 3px; }
            .py-1\\.5 { padding-top: 4px; padding-bottom: 4px; }
            .py-2 { padding-top: 6px; padding-bottom: 6px; }
            .pb-2\\.5 { padding-bottom: 8px; }
            .pt-1 { padding-top: 3px; }
            .pt-3 { padding-top: 8px; }
            .my-1 { margin-top: 3px; margin-bottom: 3px; }
            .mt-1 { margin-top: 3px; }
            .space-y-0\\.5 > * + * { margin-top: 2px; }
            .space-y-1 > * + * { margin-top: 4px; }
            .flex { display: flex; justify-content: space-between; }
            .justify-between { justify-content: space-between; }
            table { width: 100%; border-collapse: collapse; margin-top: 4px; }
            th { border-bottom: 1px solid #000; text-align: left; font-size: 10px; padding: 2px 0; }
            td { padding: 3px 0; vertical-align: top; }
            .whitespace-nowrap { white-space: nowrap; }
            .break-all { word-break: break-all; }
            @media print { body { margin: 0; padding: 2mm; width: 100%; } }
          </style>
        </head>
        <body>${ticketElem.innerHTML}</body>
      </html>
    `);
    doc.close();

    setTimeout(() => {
      try {
        printFrame?.contentWindow?.focus();
        printFrame?.contentWindow?.print();
      } catch (e) {
        console.error('Error invocando iframe print:', e);
        window.print();
      }
    }, 250);
  };

  return (
    <ModalPortal
      isOpen
      onClose={onClose}
      backdropClassName="bg-black/80 backdrop-blur-sm print:hidden"
      dialogClassName="print:static print:overflow-visible print:bg-white"
      containerClassName="p-0 sm:p-4 print:p-0"
    >
      <div className="relative max-w-md w-full bg-slate-900 text-white rounded-2xl border border-zinc-800 shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] print:max-w-none print:w-full print:border-none print:shadow-none print:p-0 print:bg-white print:text-black">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800 bg-zinc-950/70 print:hidden">
          <div className="flex items-center gap-2">
            <Printer className="w-4 h-4 text-[var(--tenant-primary)]" />
            <span className="text-sm font-extrabold tracking-tight">
              Ticket de Venta Oficial (80mm)
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar vista de ticket"
            className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-6 overflow-y-auto flex-1 bg-zinc-950/40 flex justify-center print:p-0 print:overflow-visible print:bg-white">
          <div
            id="pos-thermal-ticket-content"
            className="w-full max-w-[360px] bg-white text-black p-5 shadow-2xl rounded-sm font-mono text-[11px] leading-relaxed border border-zinc-200 print:shadow-none print:border-none print:max-w-none print:p-0"
          >
            <div className="text-center pb-2.5 border-b border-black">
              <h2 className="text-sm font-black uppercase tracking-wider">
                {tenantSettings?.business_name || order.store_name || 'Comercio'}
              </h2>
              {tenantSettings?.tax_id && (
                <p className="text-[10px] text-zinc-700">
                  {secondaryCurrency === 'VES' ? 'RIF' : 'ID FISCAL'}: {tenantSettings.tax_id}
                </p>
              )}
              <p className="text-[10px] text-zinc-700">{order.store_name || 'Sede Principal'}</p>
              <p className="text-[10px] font-bold mt-1 text-black">
                COMPROBANTE DE VENTA{' '}
                {order.is_offline_sale || order.delivery_type === 'POS_DESK'
                  ? '(MOSTRADOR / POS)'
<<<<<<< ours
                  : '(VITRINA DIGITAL)'}
=======
                  : '(CATÁLOGO DIGITAL)'}
>>>>>>> theirs
              </p>
            </div>

            <div className="py-2 border-b border-dashed border-black text-[10px] space-y-0.5">
              <div className="flex justify-between">
                <span className="font-bold">Nº DE ORDEN:</span>
                <span className="font-bold">{order.order_number}</span>
              </div>
              {order.offline_ticket_ref && (
                <div className="flex justify-between">
                  <span className="font-bold">TICKET POS:</span>
                  <span className="font-bold">{order.offline_ticket_ref}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span>FECHA / HORA:</span>
                <span>{formatDateTime(order.created_at)}</span>
              </div>
              <div className="flex justify-between">
                <span>CLIENTE:</span>
                <span className="font-bold">{order.customer_name}</span>
              </div>
              {order.customer_phone && order.customer_phone !== '0000000000' && (
                <div className="flex justify-between">
                  <span>TELÉFONO:</span>
                  <span>{order.customer_phone}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span>CANAL / ENTREGA:</span>
                <span>
                  {order.delivery_type === 'POS_DESK'
                    ? 'VENTA EN TIENDA / POS'
                    : order.delivery_type === 'DELIVERY'
                      ? 'DELIVERY / ENVÍO'
                      : 'RETIRO EN TIENDA'}
                </span>
              </div>
              <div className="flex justify-between">
                <span>ESTADO:</span>
                <span className="font-bold uppercase">
                  {ORDER_STATUS_META[order.status]?.label || order.status}
                </span>
              </div>
            </div>

            <div className="py-2 border-b border-black">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-black text-[10px]">
                    <th className="py-1">CANT</th>
                    <th className="py-1">DESCRIPCIÓN</th>
                    <th className="py-1 text-right">TOTAL</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-dotted divide-zinc-400">
                  {items.map((it) => {
                    const hasSecondaryRate = showSecondary && appliedRate > 0;
                    const totalUsd = parseFloat(it.total_price_usd);
                    const totalBs = hasSecondaryRate ? totalUsd * appliedRate : 0;
                    const unitPriceUsd = parseFloat(it.unit_price_usd);
                    const unitPriceBs = hasSecondaryRate ? unitPriceUsd * appliedRate : 0;

                    return (
                      <tr key={it.id}>
                        <td className="py-1.5 align-top font-bold">
                          {Number(it.quantity).toFixed(0)}x
                        </td>
                        <td className="py-1.5 align-top">
                          <div className="font-semibold text-black">{it.product_name}</div>
                          {it.metadata?.modifiers && it.metadata.modifiers.length > 0 && (
                            <div className="text-[9px] font-medium text-black pl-1">
                              {it.metadata.modifiers.map((m, mIdx) => (
                                <div key={mIdx}>
                                  + {m.name || m.option_name || (typeof m === 'string' ? m : '')}
                                </div>
                              ))}
                            </div>
                          )}
                          <div className="text-[9px] text-zinc-600">
                            @ {primarySymbol}
                            {unitPriceUsd.toFixed(2)} {primaryCurrency}
                            {hasSecondaryRate &&
                              ` (${secondarySymbol} ${unitPriceBs.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`}
                          </div>
                        </td>
                        <td className="py-1.5 align-top text-right font-bold whitespace-nowrap">
                          <div>
                            {primarySymbol}
                            {totalUsd.toFixed(2)}
                          </div>
                          {hasSecondaryRate && (
                            <div className="text-[9px] text-zinc-600 font-normal">
                              {secondarySymbol}{' '}
                              {totalBs.toLocaleString('es-ES', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="py-2 border-b border-dashed border-black text-[11px] space-y-1">
              <div className="flex justify-between text-[10px]">
                <span>SUBTOTAL {primaryCurrency}:</span>
                <span>
                  {primarySymbol}
                  {parseFloat(order.subtotal_usd || '0').toFixed(2)}
                </span>
              </div>
              {parseFloat(order.discount_primary || order.discount_usd || '0') > 0 && (
                <div className="flex justify-between text-[10px]">
                  <span>DESCUENTO:</span>
                  <span>
                    -{primarySymbol}
                    {parseFloat(order.discount_primary || order.discount_usd).toFixed(2)}
                  </span>
                </div>
              )}
              {parseFloat(order.tax_usd || '0') > 0 && (
                <div className="flex justify-between text-[10px]">
                  <span>IMPUESTO / IVA:</span>
                  <span>
                    {primarySymbol}
                    {parseFloat(order.tax_usd).toFixed(2)}
                  </span>
                </div>
              )}
              <div className="flex justify-between font-black text-sm pt-1 border-t border-black">
                <span>TOTAL A PAGAR:</span>
                <span>
                  {primarySymbol}
                  {parseFloat(order.total_usd).toFixed(2)} {primaryCurrency}
                </span>
              </div>
              {showSecondary && (
                <div className="flex justify-between font-black text-sm text-black">
                  <span>TOTAL EN {secondaryCurrency}:</span>
                  <span>
                    {secondarySymbol}{' '}
                    {(parseFloat(order.total_secondary || '0') > 0
                      ? parseFloat(order.total_secondary || '0')
                      : parseFloat(order.total_usd) * appliedRate
                    ).toLocaleString('es-ES', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                </div>
              )}
              {showSecondary && appliedRate > 0 && (
                <div className="text-right text-[9px] text-zinc-600">
                  Tasa Aplicada: {secondarySymbol}{' '}
                  {appliedRate.toLocaleString('es-ES', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 4,
                  })}{' '}
                  / {primaryCurrency}
                </div>
              )}
            </div>

            <div className="py-2 border-b border-black text-[10px] space-y-1">
              <p className="font-bold">MÉTODO DE PAGO:</p>
              {payments.length > 0 ? (
                payments.map((p) => (
                  <div key={p.id} className="flex justify-between text-zinc-800">
                    <span>
                      {p.method} {p.reference_number ? `(Ref: ${p.reference_number})` : ''}:
                    </span>
                    <span className="font-bold">
                      {p.currency} {parseFloat(p.amount).toFixed(2)} [{p.status}]
                    </span>
                  </div>
                ))
              ) : (
                <div className="flex justify-between text-zinc-800">
                  <span>EFECTIVO / CAJA POS:</span>
                  <span className="font-bold">
                    {primarySymbol}
                    {parseFloat(order.total_usd).toFixed(2)} {primaryCurrency}
                  </span>
                </div>
              )}
              {primaryPayment?.proof_file_hash && (
                <p className="text-[8px] text-zinc-500 break-all pt-1">
                  HUELLA SEGURIDAD SHA-256: {primaryPayment.proof_file_hash}
                </p>
              )}
            </div>

            <div className="pt-3 text-center text-[9px] text-zinc-700 space-y-0.5">
              <p className="font-bold">¡GRACIAS POR SU COMPRA!</p>
              <p>Conserve este comprobante para cualquier cambio o garantía.</p>
              <p className="font-mono text-[8px] text-zinc-500 mt-1">
                MarketOS Retail Core v4.1.2 · Verificado Inmutable
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-zinc-800 bg-zinc-950/70 print:hidden">
          <Button
            variant="outline"
            onClick={onClose}
            className="bg-transparent border-zinc-700 text-zinc-300 hover:text-white"
          >
            Cerrar
          </Button>
          <Button
            onClick={handlePrintTicket}
            className="bg-[var(--tenant-primary)] hover:opacity-90 text-[var(--tenant-contrast)] font-bold gap-2"
          >
            <Printer className="w-4 h-4" />
            <FileDown className="w-4 h-4" />
            Imprimir / Guardar PDF
          </Button>
        </div>
      </div>
    </ModalPortal>
  );
}
