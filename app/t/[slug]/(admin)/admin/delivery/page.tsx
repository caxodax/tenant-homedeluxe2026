'use client';

import React, { Suspense, useState, useEffect } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { parseEnumParam, useUrlQuerySync } from '@/lib/ui/use-url-query-state';
import {
  Bike,
  Compass,
  UserCheck,
  Send,
} from 'lucide-react';
import { DeliveryZonesManager } from '@/components/admin/delivery/delivery-zones-manager';
import { DriversManager } from '@/components/admin/delivery/drivers-manager';
import { DispatchesManager } from '@/components/admin/delivery/dispatches-manager';

function DeliveryAdminInner() {
  const params = useParams();
  const slug = (params?.slug as string) || '';
  const searchParams = useSearchParams();

  const [activeTab, setActiveTab] = useState<'dispatches' | 'zones' | 'drivers'>(() =>
    parseEnumParam(searchParams.get('tab'), ['dispatches', 'zones', 'drivers'] as const, 'dispatches')
  );
  useUrlQuerySync({ tab: activeTab }, { tab: 'dispatches' });
  const [storeName, setStoreName] = useState('MarketOS Store');
  const [currencySymbol, setCurrencySymbol] = useState('$');
  const [secondaryCurrencySymbol, setSecondaryCurrencySymbol] = useState('');
  const [loadingSettings, setLoadingSettings] = useState(true);

  useEffect(() => {
    async function loadSettings() {
      if (!slug) return;
      try {
        const res = await fetch(`/api/admin/${slug}/settings`);
        const data = await res.json();
        if (data.success && data.settings) {
          if (data.settings.business_name) setStoreName(data.settings.business_name);
          const prim = String(data.settings.primary_currency || 'USD').toUpperCase();
          if (prim === 'EUR') setCurrencySymbol('€');
          else if (prim === 'VES') setCurrencySymbol('Bs.');
          else setCurrencySymbol('$');

          const sec = data.settings.secondary_currency
            ? String(data.settings.secondary_currency).toUpperCase()
            : '';
          if (!sec || sec === prim) setSecondaryCurrencySymbol('');
          else if (sec === 'EUR') setSecondaryCurrencySymbol('€');
          else if (sec === 'VES') setSecondaryCurrencySymbol('Bs.');
          else setSecondaryCurrencySymbol('$');
        }
      } catch (err) {
        console.error('Error loading settings:', err);
      } finally {
        setLoadingSettings(false);
      }
    }

    loadSettings();
  }, [slug]);

  return (
    <div className="space-y-6">
      {/* Barra de Título Superior */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-200/60 dark:border-emerald-800/60">
              <Bike className="w-5 h-5" />
            </span>
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-stone-950 dark:text-white tracking-tight">
                Gestión de Delivery & Repartidores
              </h1>
              <p className="text-xs text-stone-500 dark:text-zinc-400">
                Configuración de zonas de cobertura, tarifas de despacho y flota de motorizados.
              </p>
            </div>
          </div>
        </div>

        {/* Pestañas de Navegación Limpias y Scrollables en Móvil */}
        <div className="flex w-full sm:w-auto items-center bg-stone-100 dark:bg-zinc-900 p-1 rounded-2xl border border-stone-200 dark:border-zinc-800 text-xs font-semibold overflow-x-auto flex-nowrap gap-1">
          <button
            onClick={() => setActiveTab('dispatches')}
            className={`shrink-0 whitespace-nowrap min-h-11 sm:min-h-0 flex items-center gap-1.5 px-4 py-2 rounded-xl transition-all cursor-pointer ${
              activeTab === 'dispatches'
                ? 'bg-white dark:bg-[#141416] text-stone-950 dark:text-white shadow-xs font-bold'
                : 'text-stone-500 hover:text-stone-900 dark:hover:text-zinc-200'
            }`}
          >
            <Send className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            Despachos en Vivo
          </button>
          <button
            onClick={() => setActiveTab('zones')}
            className={`shrink-0 whitespace-nowrap min-h-11 sm:min-h-0 flex items-center gap-1.5 px-4 py-2 rounded-xl transition-all cursor-pointer ${
              activeTab === 'zones'
                ? 'bg-white dark:bg-[#141416] text-stone-950 dark:text-white shadow-xs font-bold'
                : 'text-stone-500 hover:text-stone-900 dark:hover:text-zinc-200'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            Zonas & Tarifas
          </button>
          <button
            onClick={() => setActiveTab('drivers')}
            className={`shrink-0 whitespace-nowrap min-h-11 sm:min-h-0 flex items-center gap-1.5 px-4 py-2 rounded-xl transition-all cursor-pointer ${
              activeTab === 'drivers'
                ? 'bg-white dark:bg-[#141416] text-stone-950 dark:text-white shadow-xs font-bold'
                : 'text-stone-500 hover:text-stone-900 dark:hover:text-zinc-200'
            }`}
          >
            <UserCheck className="w-3.5 h-3.5" />
            Repartidores
          </button>
        </div>
      </div>

      {/* Contenido de la Pestaña Activa */}
      {activeTab === 'dispatches' && (
        <DispatchesManager
          slug={slug}
          storeName={storeName}
          currencySymbol={currencySymbol}
          secondaryCurrencySymbol={secondaryCurrencySymbol}
        />
      )}

      {activeTab === 'zones' && (
        <DeliveryZonesManager slug={slug} currencySymbol={currencySymbol} />
      )}

      {activeTab === 'drivers' && <DriversManager slug={slug} />}
    </div>
  );
}

export default function DeliveryAdminPage() {
  return (
    <Suspense fallback={null}>
      <DeliveryAdminInner />
    </Suspense>
  );
}
