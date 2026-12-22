'use client';

import type { UseFormReturn } from 'react-hook-form';
import { CheckCircle2, Sparkles, Store } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ImageUploader } from '@/components/admin/image-uploader';
import type { SettingsForm } from './settings-schema';

const COLOR_PRESETS = [
  { name: 'Lima Retail (Oficial)', hex: '#84cc16' },
  { name: 'Esmeralda Fresh', hex: '#10b981' },
  { name: 'Azul Market', hex: '#2563eb' },
  { name: 'Violeta Gourmet', hex: '#7c3aed' },
  { name: 'Ámbar Deli', hex: '#f59e0b' },
  { name: 'Rojo Express', hex: '#dc2626' },
  { name: 'Grafito Minimal', hex: '#27272a' },
];

interface SettingsBrandingTabProps {
  slug: string;
  form: UseFormReturn<SettingsForm>;
}

export function SettingsBrandingTab({ slug, form }: SettingsBrandingTabProps) {
  return (
    <div className="space-y-4">
      <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-extrabold uppercase tracking-wider text-slate-900 dark:text-white">
            Logotipo y Banner de la Tienda
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <Label className="text-xs font-bold text-slate-700 dark:text-zinc-300">
                Logotipo del Negocio (Cuadrado 1:1)
              </Label>
              <ImageUploader
                tenantSlug={slug}
                path="logos"
                value={form.watch('logo_url')}
                onChange={(url) => form.setValue('logo_url', url, { shouldDirty: true })}
                aspectRatio="square"
                maxSize={2}
              />
              <p className="text-[10px] text-slate-400">
<<<<<<< ours
                Aparecerá en el encabezado de la vitrina digital, el panel admin y los tickets de
=======
                Aparecerá en el encabezado del catálogo digital, el panel admin y los tickets de
>>>>>>> theirs
                venta.
              </p>
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-bold text-slate-700 dark:text-zinc-300 flex items-center justify-between">
                <span>Banner Promocional de Vitrina (Panorámico 21:9)</span>
                <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 font-bold bg-emerald-500/10 px-2 py-0.5 rounded-md">
                  1920 × 600 px
                </span>
              </Label>
              <ImageUploader
                tenantSlug={slug}
                path="banners"
                value={form.watch('banner_url')}
                onChange={(url) => form.setValue('banner_url', url, { shouldDirty: true })}
                aspectRatio="wide"
                maxSize={5}
              />
              <p className="text-[10px] text-slate-400">
                Recomendado: 1920 × 600 px (21:9). Ocupará el 100% del ancho horizontal sin recortes
                ni barras borrosas.
              </p>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-zinc-800 space-y-3">
            <div className="space-y-1">
              <Label className="text-xs font-bold text-slate-800 dark:text-zinc-200 uppercase tracking-wider">
                Estilo de Visualización del Banner en Vitrina
              </Label>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
<<<<<<< ours
                Define cómo se presentará el banner en la cabecera de la vitrina digital de tus
=======
                Define cómo se presentará el banner en la cabecera del catálogo digital de tus
>>>>>>> theirs
                clientes.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
              <button
                type="button"
                onClick={() =>
                  form.setValue('features.banner_style', 'clean', { shouldDirty: true })
                }
                className={`p-3.5 rounded-xl border text-left transition flex flex-col justify-between cursor-pointer ${
                  form.watch('features.banner_style') !== 'card'
                    ? 'border-emerald-500 bg-emerald-500/10 text-emerald-950 dark:text-emerald-100 ring-1 ring-emerald-500'
                    : 'border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/50 text-slate-700 dark:text-zinc-300 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    Banner Gráfico Protagónico (Recomendado)
                  </span>
                  {form.watch('features.banner_style') !== 'card' && (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 leading-snug">
                  Muestra tu banner al 100% nítido, sin opacidad ni textos encimados. Si no has
                  subido banner, mostrará automáticamente la tarjeta informativa.
                </p>
              </button>

              <button
                type="button"
                onClick={() => form.setValue('features.banner_style', 'card', { shouldDirty: true })}
                className={`p-3.5 rounded-xl border text-left transition flex flex-col justify-between cursor-pointer ${
                  form.watch('features.banner_style') === 'card'
                    ? 'border-emerald-500 bg-emerald-500/10 text-emerald-950 dark:text-emerald-100 ring-1 ring-emerald-500'
                    : 'border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/50 text-slate-700 dark:text-zinc-300 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                    <Store className="w-3.5 h-3.5 text-slate-600 dark:text-zinc-400" />
                    Tarjeta Informativa Tradicional
                  </span>
                  {form.watch('features.banner_style') === 'card' && (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 leading-snug">
                  Muestra la tarjeta blanca con el nombre comercial, badges de servicio y el banner
                  atenuado como fondo decorativo.
                </p>
              </button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-extrabold uppercase tracking-wider text-slate-900 dark:text-white">
            Paleta Cromática de Marca
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2">
            <Label className="text-xs font-semibold text-slate-600 dark:text-zinc-400">
              Estilos Prediseñados
            </Label>
            <div className="flex flex-wrap gap-2">
              {COLOR_PRESETS.map((preset) => (
                <button
                  key={preset.hex}
                  type="button"
                  onClick={() => {
                    form.setValue('primary_color', preset.hex, { shouldDirty: true });
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                    form.watch('primary_color').toLowerCase() === preset.hex.toLowerCase()
                      ? 'border-slate-900 dark:border-white shadow-xs bg-slate-100 dark:bg-zinc-800'
                      : 'border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-850'
                  }`}
                >
                  <span
                    className="w-3.5 h-3.5 rounded-full border border-black/10 shrink-0"
                    style={{ backgroundColor: preset.hex }}
                  />
                  <span className="text-slate-800 dark:text-zinc-200">{preset.name}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
            {[
              {
                field: 'primary_color' as const,
                label: 'Color Primario (Botones & Acentos)',
                fallback: '#10b981',
              },
              {
                field: 'secondary_color' as const,
                label: 'Color Secundario (Fondos / Paneles)',
                fallback: '#09090b',
              },
              { field: 'accent_color' as const, label: 'Color de Contraste', fallback: '#f59e0b' },
            ].map(({ field, label, fallback }) => (
              <div key={field} className="space-y-1.5">
                <Label htmlFor={field} className="text-xs font-bold text-slate-700 dark:text-zinc-300">
                  {label}
                </Label>
                <div className="flex items-center gap-2">
                  <input
                    aria-label={label}
                    type="color"
                    value={form.watch(field) || fallback}
                    onChange={(e) =>
                      form.setValue(field, e.target.value, { shouldDirty: true, shouldValidate: true })
                    }
                    className="w-12 h-10 p-1 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl cursor-pointer shrink-0"
                  />
                  <Input
                    id={field}
                    {...form.register(field)}
                    className="bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-white font-mono sm:text-xs h-10 uppercase"
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="p-4 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/50 space-y-3">
            <p className="text-sm font-bold text-slate-800 dark:text-zinc-200">
              Vista previa integral de tus 3 colores de marca:
            </p>
            <div
              className="p-4 rounded-xl border-b-4 flex flex-wrap items-center justify-between gap-3"
              style={{
                backgroundColor: form.watch('secondary_color') || '#09090b',
                color: form.watch('accent_color') || '#ffffff',
                borderBottomColor: form.watch('primary_color') || '#dc2626',
              }}
            >
              <div className="flex items-center gap-2.5">
                {form.watch('logo_url') && (
                  <div className="w-9 h-9 rounded-lg bg-white p-1 flex items-center justify-center shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={form.watch('logo_url')!}
                      alt="Logo"
                      className="w-full h-full object-contain"
                    />
                  </div>
                )}
                <div>
                  <p className="text-sm font-extrabold leading-tight">
                    {form.watch('business_name') || 'Tu Comercio'}
                  </p>
                  <p className="text-[11px] opacity-80">Panel Secundario + Color Contraste</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  style={{
                    backgroundColor: form.watch('primary_color') || '#dc2626',
                    color: form.watch('accent_color') || '#ffffff',
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-extrabold shadow-sm flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Botón Primario
                </button>
                <div
                  style={{
                    borderColor: form.watch('primary_color') || '#dc2626',
                    color: form.watch('accent_color') || '#ffffff',
                  }}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold border"
                >
                  Badge
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
