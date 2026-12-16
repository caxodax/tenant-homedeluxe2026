'use client';

import type { UseFormReturn } from 'react-hook-form';
import { Ban, CheckCircle2, Receipt, UtensilsCrossed } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { SettingsForm } from './settings-schema';

interface SettingsGeneralTabProps {
  form: UseFormReturn<SettingsForm>;
  hasLocalizationPlugin: boolean;
  hasFoodServicePlugin: boolean;
}

export function SettingsGeneralTab({
  form,
  hasLocalizationPlugin,
  hasFoodServicePlugin,
}: SettingsGeneralTabProps) {
  return (
    <div className="space-y-4">
      <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-extrabold uppercase tracking-wider text-slate-950 dark:text-white">
            Identidad Comercial
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label
              htmlFor="business_name"
              className="text-sm font-bold text-slate-800 dark:text-zinc-200"
            >
              Nombre Comercial *
            </Label>
            <Input
              id="business_name"
              {...form.register('business_name')}
              placeholder="Ej. Mi Comercio C.A."
              className="bg-slate-50 dark:bg-zinc-900 border-slate-300 dark:border-zinc-800 text-slate-950 dark:text-white font-medium h-11"
            />
            {form.formState.errors.business_name && (
              <p className="text-xs text-red-600 font-semibold">
                {form.formState.errors.business_name.message}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="category" className="text-sm font-bold text-slate-800 dark:text-zinc-200">
              Rubro o Categoría Comercial
            </Label>
            <Input
              id="category"
              {...form.register('category')}
              placeholder="Ej. Supermercado & Delicatessen"
              className="bg-slate-50 dark:bg-zinc-900 border-slate-300 dark:border-zinc-800 text-slate-950 dark:text-white font-medium h-11"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="address" className="text-sm font-bold text-slate-800 dark:text-zinc-200">
              Dirección Física (Punto de Retiro Pick-up)
            </Label>
            <Textarea
              id="address"
              {...form.register('address')}
              rows={2}
              placeholder="Ej. Dirección física para retiro en tienda"
              className="bg-slate-50 dark:bg-zinc-900 border-slate-300 dark:border-zinc-800 text-slate-950 dark:text-white font-medium"
            />
          </div>

          <div className="space-y-1.5">
            <Label
              htmlFor="business_hours"
              className="text-sm font-bold text-slate-800 dark:text-zinc-200"
            >
              Horario de Atención / Trabajo
            </Label>
            <Input
              id="business_hours"
              {...form.register('business_hours')}
              placeholder="Ej. Lunes a Sábado: 8:00 AM - 6:00 PM · Domingos: 9:00 AM - 2:00 PM"
              className="bg-slate-50 dark:bg-zinc-900 border-slate-300 dark:border-zinc-800 text-slate-950 dark:text-white font-medium h-11"
            />
            <p className="text-xs text-slate-700 dark:text-zinc-400">
              Se reflejará en el pie de página y secciones informativas de tu tienda web.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div className="space-y-1.5">
              <Label
                htmlFor="primary_currency"
                className="text-sm font-bold text-slate-800 dark:text-zinc-200"
              >
                Moneda Principal (Precios de Productos)
              </Label>
              <Select
                value={form.watch('primary_currency') || 'USD'}
                onValueChange={(val) =>
                  form.setValue('primary_currency', val, { shouldDirty: true })
                }
              >
                <SelectTrigger className="bg-slate-50 dark:bg-zinc-900 border-slate-300 dark:border-zinc-800 text-slate-950 dark:text-white h-11 font-mono font-bold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-white dark:bg-[#141416] border-slate-200 dark:border-zinc-800 text-sm">
                  <SelectItem value="USD">USD ($) - Dólares Americanos</SelectItem>
                  <SelectItem value="VES">VES (Bs.) - Bolívares</SelectItem>
                  <SelectItem value="COP">COP ($) - Pesos Colombianos</SelectItem>
                  <SelectItem value="CLP">CLP ($) - Pesos Chilenos</SelectItem>
                  <SelectItem value="EUR">EUR (€) - Euros Unión Europea</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-slate-700 dark:text-zinc-400">
                Moneda principal en la que fijas los precios en inventario y catálogo.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label
                htmlFor="secondary_currency"
                className="text-sm font-bold text-slate-800 dark:text-zinc-200"
              >
                Moneda Secundaria (Multimoneda / Localización)
              </Label>
              {hasLocalizationPlugin ? (
                <Select
                  value={form.watch('secondary_currency')}
                  onValueChange={(value) =>
                    form.setValue('secondary_currency', value, { shouldDirty: true })
                  }
                >
                  <SelectTrigger className="bg-slate-50 dark:bg-zinc-900 border-slate-300 dark:border-zinc-800 text-slate-950 dark:text-white h-11">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-white dark:bg-[#141416] border-slate-200 dark:border-zinc-800 text-sm">
                    <SelectItem value="VES">VES - Bolívares (Plugin Venezuela)</SelectItem>
                    <SelectItem value="COP">COP - Pesos Colombianos</SelectItem>
                    <SelectItem value="EUR">EUR - Euros</SelectItem>
                    <SelectItem value="USD">USD - Solo Dólares</SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <div className="h-11 px-3.5 rounded-xl bg-slate-100 dark:bg-zinc-900/60 border border-slate-300 dark:border-zinc-800 flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-800 dark:text-zinc-300 truncate">
                    Solo {form.watch('primary_currency') || 'USD'} activo (Sin plugin de localización)
                  </span>
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-mono font-bold tenant-secondary-badge border shrink-0">
                    MONEDA ÚNICA
                  </span>
                </div>
              )}
              <p className="text-xs text-slate-700 dark:text-zinc-400">
                {hasLocalizationPlugin
                  ? 'Plugin de localización activo para conversión bimonetaria.'
                  : 'Requiere activar el plugin de localización/multimoneda para habilitar conversiones.'}
              </p>
            </div>
          </div>

          <div className="pt-5 border-t border-slate-200 dark:border-zinc-800 space-y-4">
            <div>
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-900 dark:text-white flex items-center gap-2">
                <Receipt className="w-4 h-4 text-red-600 dark:text-red-500" />
                Régimen Tributario del Comercio
              </h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                Define si el comercio opera con desglose fiscal (IVA) o en modalidad no fiscal (venta
                plana directa).
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => form.setValue('taxes.tax_enabled', false, { shouldDirty: true })}
                className={`p-3.5 rounded-xl border text-left transition flex flex-col justify-between cursor-pointer ${
                  !form.watch('taxes.tax_enabled')
                    ? 'border-emerald-500 bg-emerald-500/10 text-emerald-950 dark:text-emerald-100 ring-1 ring-emerald-500'
                    : 'border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/50 text-slate-700 dark:text-zinc-300 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                    <Ban className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    Modo No Fiscal (Sin Impuestos)
                  </span>
                  {!form.watch('taxes.tax_enabled') && (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 leading-snug">
                  Precios planos. Sin desglose de IVA ni recargos cambiarios en mostrador ni vitrina.
                  Subtotal = Total.
                </p>
              </button>

              <button
                type="button"
                onClick={() => form.setValue('taxes.tax_enabled', true, { shouldDirty: true })}
                className={`p-3.5 rounded-xl border text-left transition flex flex-col justify-between cursor-pointer ${
                  form.watch('taxes.tax_enabled')
                    ? 'border-red-500 bg-red-500/10 text-red-950 dark:text-red-100 ring-1 ring-red-500'
                    : 'border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/50 text-slate-700 dark:text-zinc-300 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                    <Receipt className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                    Modo Fiscal (Con IVA / Alícuotas)
                  </span>
                  {form.watch('taxes.tax_enabled') && (
                    <CheckCircle2 className="w-4 h-4 text-red-600 dark:text-red-400" />
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 leading-snug">
                  Cálculo tributario con desglose de base gravada/exenta y recargos fiscales
                  aplicables.
                </p>
              </button>
            </div>

            {form.watch('taxes.tax_enabled') ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-3.5 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
                <div className="space-y-1.5">
                  <Label
                    htmlFor="tax_rate"
                    className="text-xs font-bold text-slate-800 dark:text-zinc-200"
                  >
                    Alícuota General de Impuesto (%)
                  </Label>
                  <Input
                    id="tax_rate"
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    {...form.register('taxes.tax_rate', { valueAsNumber: true })}
                    className="bg-white dark:bg-zinc-950 border-slate-300 dark:border-zinc-800 text-slate-950 dark:text-white font-mono font-bold h-10"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Porcentaje de IVA general (ej. 16.00% en Venezuela, 19.00% en Colombia).
                  </p>
                </div>

                <div className="space-y-2 pt-2">
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      {...form.register('taxes.prices_include_tax')}
                      className="w-4 h-4 rounded text-red-600 cursor-pointer"
                    />
                    <div className="flex flex-col">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        Precios de catálogo ya incluyen impuesto (PVP neto)
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                        Si está activo, el IVA se desglosa del precio sin aumentarlo al cliente.
                      </span>
                    </div>
                  </label>
                </div>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/40 text-emerald-800 dark:text-emerald-300 text-xs flex items-center gap-2 font-medium">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  Modo No Fiscal activo: El POS y la Vitrina operarán de forma plana sin IVA ni recargos cambiarios.
                </span>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {hasFoodServicePlugin && (
        <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-extrabold uppercase tracking-wider text-slate-950 dark:text-white flex items-center gap-2">
              <UtensilsCrossed className="w-4 h-4 text-orange-600 dark:text-orange-500" />
              Modalidades de Operación Gastronómica
            </CardTitle>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              Adapta MarketOS a la tipología de tu comercio (Restaurante con salón vs. Feria de
              comida / Takeout / Delivery).
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/50 space-y-3">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.watch('features.tables_enabled') !== false}
                  onChange={(e) => {
                    form.setValue('features.tables_enabled', e.target.checked, {
                      shouldDirty: true,
                    });
                  }}
                  className="w-4 h-4 mt-0.5 rounded text-orange-600 cursor-pointer"
                />
                <div className="flex flex-col">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">
                    Servicio en Salón & Mesas de Sala
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Activa la gestión de mesas, comensales y cuentas divididas. Desmárcalo para
                    comercios en ferias de centro comercial, comida rápida o dark kitchens.
                  </span>
                </div>
              </label>

              <div className="border-t border-slate-200 dark:border-zinc-800 pt-3">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.watch('features.recipes_enabled') === true}
                    onChange={(e) => {
                      form.setValue('features.recipes_enabled', e.target.checked, {
                        shouldDirty: true,
                      });
                    }}
                    className="w-4 h-4 mt-0.5 rounded text-orange-600 cursor-pointer"
                  />
                  <div className="flex flex-col">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      Gestión Avanzada de Escandallo y Deducción de Recetas Técnicas
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                      Descuenta materias primas por gramajes exactos según receta. Si se desmarca, la
                      cocina opera de forma ágil y visual por plato y adicionales.
                    </span>
                  </div>
                </label>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
