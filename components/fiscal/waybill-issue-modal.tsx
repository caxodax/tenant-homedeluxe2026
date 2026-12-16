'use client';

import { useId, useState } from 'react';
import { Truck, X } from 'lucide-react';
import { toast } from 'sonner';
import { ModalPortal } from '@/components/ui/modal-portal';

interface Props {
  slug: string;
  stores?: Array<{ id: string; name: string }>;
  orderId?: string | null;
  stockTransferId?: string | null;
  documentId?: string | null;
  defaultRecipientName?: string;
  defaultDestinationAddress?: string;
  defaultDriverName?: string;
  defaultDriverPlate?: string;
  defaultDriverPhone?: string;
  onClose: () => void;
  onIssued: (waybill: Record<string, unknown>) => void;
}

const INPUT_CLS = 'w-full min-h-11 sm:min-h-0 sm:h-9 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 px-3 text-base sm:text-xs text-stone-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30';

export function WaybillIssueModal({
  slug,
  stores = [],
  orderId,
  stockTransferId,
  documentId,
  defaultRecipientName = '',
  defaultDestinationAddress = '',
  defaultDriverName = '',
  defaultDriverPlate = '',
  defaultDriverPhone = '',
  onClose,
  onIssued,
}: Props) {
  const uid = useId();
  const [reason, setReason] = useState<'SALE' | 'INTER_BRANCH_TRANSFER' | 'CONSIGNMENT' | 'PURCHASE_RETURN' | 'OTHER'>(
    stockTransferId ? 'INTER_BRANCH_TRANSFER' : 'SALE'
  );
  const [originStoreId, setOriginStoreId] = useState(stores[0]?.id || '');
  const [driverName, setDriverName] = useState(defaultDriverName);
  const [driverIdNum, setDriverIdNum] = useState('');
  const [driverLicense, setDriverLicense] = useState('3RA');
  const [driverPhone, setDriverPhone] = useState(defaultDriverPhone);
  const [vehicleType, setVehicleType] = useState('FURGON / UTILITARIO');
  const [vehiclePlate, setVehiclePlate] = useState(defaultDriverPlate);
  const [carrierMode, setCarrierMode] = useState<'OWN_FLEET' | 'EXTERNAL_CARRIER' | 'CUSTOMER_PICKUP'>('OWN_FLEET');
  const [carrierName, setCarrierName] = useState('');
  const [packagesCount, setPackagesCount] = useState('1');
  const [grossWeight, setGrossWeight] = useState('10');
  const [recipientName, setRecipientName] = useState(defaultRecipientName);
  const [destAddress, setDestAddress] = useState(defaultDestinationAddress);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        idempotency_key: crypto.randomUUID(),
        transfer_reason: reason,
        order_id: orderId || null,
        stock_transfer_id: stockTransferId || null,
        document_id: documentId || null,
        origin_store_id: originStoreId || null,
        driver_name: driverName.trim(),
        driver_id_type: 'ID',
        driver_id_number: driverIdNum.trim() || null,
        driver_license_category: driverLicense.trim() || null,
        driver_phone: driverPhone.trim() || null,
        vehicle_type: vehicleType.trim() || null,
        vehicle_unit_number: '01',
        vehicle_plate: vehiclePlate.trim(),
        carrier_mode: carrierMode,
        carrier_name: carrierName.trim() || null,
        packages_count: Number(packagesCount) || 1,
        gross_weight_or_volume: Number(grossWeight) || 0,
        recipient_name: recipientName.trim() || undefined,
        destination_address: destAddress.trim() || undefined,
      };
      if (!orderId && !stockTransferId && !documentId) {
        payload.lines = [{ description: 'Carga de mercancía en tránsito', quantity: Number(packagesCount) || 1, unit_price_primary: 0 }];
      }

      const res = await fetch(`/api/tenant/${slug}/fiscal/waybills`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error emitiendo guía');
      toast.success(`Guía ${json.waybill.waybill_number} emitida`);
      onIssued(json.waybill);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error');
    } finally {
      setBusy(false);
    }
  }

  const isFormDirty = Boolean(
    driverName !== defaultDriverName ||
    vehiclePlate !== defaultDriverPlate ||
    driverPhone !== defaultDriverPhone ||
    driverIdNum.trim() ||
    carrierName.trim() ||
    recipientName !== defaultRecipientName ||
    destAddress !== defaultDestinationAddress
  );

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !busy && onClose()}
      closeOnBackdropClick={!busy}
      closeOnEscape={!busy}
      isDirty={isFormDirty && !busy}
    >
        <form onSubmit={handleSubmit} className="bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 rounded-3xl shadow-2xl w-full max-w-lg p-4 sm:p-6 space-y-3 max-h-[90dvh] overflow-y-auto">
          <div className="flex items-center justify-between border-b border-stone-100 dark:border-zinc-800 pb-3">
            <h2 className="text-base font-black text-stone-950 dark:text-white flex items-center gap-2"><Truck className="w-4 h-4 text-emerald-600" /> Emitir Guía de Despacho</h2>
            <button type="button" onClick={onClose} aria-label="Cerrar guía de despacho" className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-zinc-800 cursor-pointer"><X className="w-4 h-4" /></button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label htmlFor={`${uid}-reason`} className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">Motivo de Traslado</label>
              <select id={`${uid}-reason`} className={`${INPUT_CLS} mt-1`} value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>
                <option value="SALE">Venta / Despacho</option>
                <option value="INTER_BRANCH_TRANSFER">Traslado entre Sedes</option>
                <option value="CONSIGNMENT">Consignación</option>
                <option value="PURCHASE_RETURN">Devolución a Proveedor</option>
              </select>
            </div>
            <div>
              <label htmlFor={`${uid}-carrier`} className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-zinc-400">Transporte</label>
              <select id={`${uid}-carrier`} className={`${INPUT_CLS} mt-1`} value={carrierMode} onChange={(e) => setCarrierMode(e.target.value as typeof carrierMode)}>
                <option value="OWN_FLEET">Flota Propia</option>
                <option value="EXTERNAL_CARRIER">Transportista Externo</option>
                <option value="CUSTOMER_PICKUP">Retira Cliente</option>
              </select>
            </div>
          </div>

          {stores.length > 0 && !orderId && !stockTransferId && (
            <select aria-label="Sede de origen" className={INPUT_CLS} value={originStoreId} onChange={(e) => setOriginStoreId(e.target.value)}>
              {stores.map((s) => <option key={s.id} value={s.id}>Origen: {s.name}</option>)}
            </select>
          )}
          {carrierMode === 'EXTERNAL_CARRIER' && <input aria-label="Empresa transportista" className={INPUT_CLS} placeholder="Empresa Transportista" value={carrierName} onChange={(e) => setCarrierName(e.target.value)} />}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input aria-label="Nombre conductor" className={INPUT_CLS} placeholder="Nombre Conductor *" value={driverName} onChange={(e) => setDriverName(e.target.value)} required />
            <input aria-label="Placa o matrícula" className={`${INPUT_CLS} font-mono`} placeholder="Placa / Matrícula *" value={vehiclePlate} onChange={(e) => setVehiclePlate(e.target.value.toUpperCase())} required />
            <input aria-label="ID conductor" className={INPUT_CLS} placeholder="ID Conductor" value={driverIdNum} onChange={(e) => setDriverIdNum(e.target.value)} />
            <input aria-label="Teléfono conductor" type="tel" inputMode="tel" className={INPUT_CLS} placeholder="Teléfono Conductor" value={driverPhone} onChange={(e) => setDriverPhone(e.target.value)} />
            <input aria-label="Tipo de vehículo" className={INPUT_CLS} placeholder="Tipo Vehículo" value={vehicleType} onChange={(e) => setVehicleType(e.target.value)} />
            <input aria-label="Categoría licencia" className={INPUT_CLS} placeholder="Categoría Licencia (Ej. 5TA)" value={driverLicense} onChange={(e) => setDriverLicense(e.target.value)} />
            <input aria-label="Cantidad de bultos" className={`${INPUT_CLS} font-mono`} type="number" inputMode="numeric" min="1" placeholder="Bultos" value={packagesCount} onChange={(e) => setPackagesCount(e.target.value)} />
            <input aria-label="Peso bruto en kilogramos" className={`${INPUT_CLS} font-mono`} type="number" inputMode="decimal" step="0.01" min="0" placeholder="Peso (KG)" value={grossWeight} onChange={(e) => setGrossWeight(e.target.value)} />
          </div>

          <input aria-label="Destinatario" className={INPUT_CLS} placeholder="Destinatario (si difiere)" value={recipientName} onChange={(e) => setRecipientName(e.target.value)} />
          <input aria-label="Dirección destino" className={INPUT_CLS} placeholder="Dirección Destino" value={destAddress} onChange={(e) => setDestAddress(e.target.value)} />

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-stone-100 dark:border-zinc-800">
            <button type="button" onClick={onClose} className="min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-xl border border-stone-300 dark:border-zinc-700 text-xs font-bold cursor-pointer">Cancelar</button>
            <button type="submit" disabled={busy} className="min-h-11 sm:min-h-0 sm:h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50">{busy ? 'Emitiendo...' : 'Emitir Guía'}</button>
          </div>
        </form>
    </ModalPortal>
  );
}
