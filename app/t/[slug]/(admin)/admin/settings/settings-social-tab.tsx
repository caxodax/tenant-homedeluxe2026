'use client';

import type { UseFormReturn } from 'react-hook-form';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { SettingsForm } from './settings-schema';

interface SettingsSocialTabProps {
  form: UseFormReturn<SettingsForm>;
  onGoToContact: () => void;
}

export function SettingsSocialTab({ form, onGoToContact }: SettingsSocialTabProps) {
  return (
    <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-extrabold uppercase tracking-wider text-slate-900 dark:text-white">
          Presencia Digital & Redes Sociales
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1">
            <Label className="text-xs font-bold text-slate-700 dark:text-zinc-300">Instagram</Label>
            <Input
              placeholder="@tu_negocio"
              {...form.register('social_media.instagram')}
              className="bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-white sm:text-xs h-10"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-bold text-slate-700 dark:text-zinc-300">Facebook</Label>
            <Input
              placeholder="facebook.com/tu_negocio"
              {...form.register('social_media.facebook')}
              className="bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-white sm:text-xs h-10"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-bold text-slate-700 dark:text-zinc-300">TikTok</Label>
            <Input
              placeholder="@tu_negocio"
              {...form.register('social_media.tiktok')}
              className="bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-white sm:text-xs h-10"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-bold text-slate-700 dark:text-zinc-300">Twitter / X</Label>
            <Input
              placeholder="@tu_negocio"
              {...form.register('social_media.twitter')}
              className="bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-white sm:text-xs h-10"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-bold text-slate-700 dark:text-zinc-300">YouTube</Label>
            <Input
              placeholder="youtube.com/@tu_negocio"
              {...form.register('social_media.youtube')}
              className="bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-white sm:text-xs h-10"
            />
          </div>

          <div className="space-y-1 flex flex-col justify-end">
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              El número oficial de WhatsApp se administra de forma unificada en{' '}
              <strong>Contacto & Contingencia</strong>.
            </p>
            <button
              type="button"
              onClick={onGoToContact}
              className="min-h-11 sm:min-h-9 self-start px-3 rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-900 text-xs font-bold text-stone-800 dark:text-zinc-200 hover:bg-stone-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              Ir a Contacto & Contingencia
            </button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
