'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Bike,
  Briefcase,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChefHat,
  Coins,
  CreditCard,
  Layers,
  Loader2,
  Users,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  normalizePluginList,
  PLUGIN_LIST,
  type PluginDefinition,
  type PluginId,
} from '@/lib/plugins/registry';

interface PluginsManagerProps {
  slug: string;
  activePlugins: string[];
  onPluginToggled?: (pluginId: string, isActive: boolean) => void;
}

const PLUGIN_ICONS: Record<PluginId, LucideIcon> = {
  delivery_fleet: Bike,
  local_venezuela: Coins,
  food_service: UtensilsCrossed,
  sales_team: Briefcase,
  credit_cxc: CreditCard,
  payables_cxp: Building2,
  payroll_hr: Users,
  inventory_batches: Layers,
  appointments_booking: CalendarClock,
};

export function PluginsManager({
  slug,
  activePlugins: initialActive,
  onPluginToggled,
}: PluginsManagerProps) {
  const initialList = normalizePluginList(initialActive);
  const propKey = initialList.join(',');
  const [pluginOverride, setPluginOverride] = useState<{
    propKey: string;
    plugins: PluginId[];
  } | null>(null);
  const activePlugins =
    pluginOverride && pluginOverride.propKey === propKey ? pluginOverride.plugins : initialList;
  const [loadingPlugin, setLoadingPlugin] = useState<PluginId | null>(null);

  const handleToggle = async (plugin: PluginDefinition) => {
    const isCurrentlyActive = activePlugins.includes(plugin.id);
    const nextState = !isCurrentlyActive;
    setLoadingPlugin(plugin.id);

    try {
      const res = await fetch(`/api/admin/${slug}/plugins/${plugin.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: nextState }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo actualizar el estado del módulo');
      }

      setPluginOverride((prev) => {
        const current = prev && prev.propKey === propKey ? prev.plugins : initialList;
        return {
          propKey,
          plugins: nextState
            ? [...current.filter((p) => p !== plugin.id), plugin.id]
            : current.filter((p) => p !== plugin.id),
        };
      });

      if (nextState) {
        toast.success(`${plugin.name} activado`);
      } else {
        toast.info(`${plugin.name} desactivado`);
      }

      onPluginToggled?.(plugin.id, nextState);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al actualizar el módulo');
    } finally {
      setLoadingPlugin(null);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div className="border-b border-stone-200 dark:border-zinc-800 pb-4">
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 text-[10px] font-mono font-black uppercase rounded-md bg-stone-900 text-white dark:bg-white dark:text-black">
            Capa 2 · Arquitectura Modular
          </span>
          <span className="text-xs text-stone-500 dark:text-zinc-400">
            {activePlugins.length} / {PLUGIN_LIST.length} activos
          </span>
        </div>
        <h2 className="text-lg sm:text-xl font-black text-stone-950 dark:text-white mt-1">
          Plugins & Módulos del Comercio
        </h2>
        <p className="text-xs sm:text-sm text-stone-600 dark:text-zinc-400 mt-0.5">
          Extensiones modulares aisladas del Core. Los módulos incluidos en tu plan pueden gestionarse aquí; los complementos comerciales se habilitan desde Plataforma.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {PLUGIN_LIST.map((plugin) => {
          const Icon = PLUGIN_ICONS[plugin.id];
          const isActive = activePlugins.includes(plugin.id);
          const isBusy = loadingPlugin === plugin.id;

          return (
            <div
              key={plugin.id}
              className={`p-5 rounded-2xl border transition-all duration-200 flex flex-col justify-between ${
                isActive
                  ? 'bg-white dark:bg-zinc-900 border-emerald-500/40 shadow-sm ring-1 ring-emerald-500/20'
                  : 'bg-stone-50/60 dark:bg-zinc-900/40 border-stone-200 dark:border-zinc-800'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 shadow-xs ${
                        isActive
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-stone-200 dark:bg-zinc-800 text-stone-500 dark:text-zinc-400'
                      }`}
                    >
                      <Icon className="w-6 h-6 stroke-[2.2]" />
                    </div>
                    <div>
                      <h3 className="text-sm sm:text-base font-extrabold text-stone-950 dark:text-white">
                        {plugin.name}
                      </h3>
                      <span className="text-[10px] font-mono font-bold text-stone-400 uppercase">
                        plugin_id: {plugin.id}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={isActive}
                    aria-label={`Activar o desactivar módulo ${plugin.name}`}
                    disabled={isBusy}
                    onClick={() => handleToggle(plugin)}
                    className="min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center shrink-0 cursor-pointer focus:outline-none disabled:opacity-50"
                  >
                    <span
                      className={`relative inline-flex h-6 w-11 rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                        isActive ? 'bg-emerald-500' : 'bg-stone-300 dark:bg-zinc-700'
                      }`}
                    >
                      {isBusy ? (
                        <span className="absolute inset-0 flex items-center justify-center text-white">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        </span>
                      ) : (
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                            isActive ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      )}
                    </span>
                  </button>
                </div>

                <p className="text-xs text-stone-600 dark:text-zinc-400 leading-relaxed mb-4">
                  {plugin.description}
                </p>

                <div className="space-y-1.5 pt-2 border-t border-stone-100 dark:border-zinc-800/80 text-[11px] text-stone-600 dark:text-zinc-400">
                  {plugin.highlights.map((item) => (
                    <div key={item} className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>{item}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-5 pt-3 border-t border-stone-200/80 dark:border-zinc-800 flex items-center justify-between gap-2">
                <span
                  className={`text-xs font-bold font-mono px-2.5 py-1 rounded-lg ${
                    isActive
                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20'
                      : 'bg-stone-200/70 text-stone-600 dark:bg-zinc-800 dark:text-zinc-400'
                  }`}
                >
                  {isActive ? '● Activo en Tienda' : '○ Desactivado'}
                </span>

                {isActive && plugin.adminPath && (
                  <div className="flex items-center gap-2">
                    {plugin.id === 'food_service' && (
                      <Link
                        href={`/t/${slug}/admin/kds`}
                        className="min-h-11 sm:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-extrabold text-xs transition-all shadow-xs active:scale-95"
                      >
                        <ChefHat className="w-3.5 h-3.5" />
                        <span>KDS</span>
                      </Link>
                    )}
                    <Link
                      href={`/t/${slug}${plugin.adminPath}`}
                      className="min-h-11 sm:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-stone-900 hover:bg-stone-800 dark:bg-white dark:hover:bg-stone-100 text-white dark:text-black font-extrabold text-xs transition-all shadow-xs active:scale-95"
                    >
                      <span>{plugin.adminLabel || 'Abrir'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
