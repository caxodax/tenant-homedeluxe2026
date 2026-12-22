'use client';

import { useState, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useParams, useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Loader2,
  Save,
  Store,
  Palette,
  MessageCircle,
  Share2,
  CreditCard,
  Coins,
  Receipt,
  Blocks,
  Tag,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { pickContrast } from '@/components/tenant-theme-injector';
import { TENANT_DEFAULTS } from '@/lib/tenant/defaults';
import { settingsSchema, type SettingsForm } from './settings-schema';
import type { DiscountSettings } from './discounts-tab';
import type { TenantBillingPolicy } from '@/lib/fiscal/types';

const SettingsGeneralTab = dynamic(
  () => import('./settings-general-tab').then((m) => m.SettingsGeneralTab),
  { ssr: false }
);
const SettingsBrandingTab = dynamic(
  () => import('./settings-branding-tab').then((m) => m.SettingsBrandingTab),
  { ssr: false }
);
const SettingsSocialTab = dynamic(
  () => import('./settings-social-tab').then((m) => m.SettingsSocialTab),
  { ssr: false }
);
const PaymentMethodsManager = dynamic(
  () => import('./payment-methods-manager').then((m) => m.PaymentMethodsManager),
  { ssr: false }
);
const BcvRateTab = dynamic(
  () => import('./bcv-rate-tab').then((m) => m.BcvRateTab),
  { ssr: false }
);
const PluginsManager = dynamic(
  () => import('./plugins-manager').then((m) => m.PluginsManager),
  { ssr: false }
);
const DiscountsTab = dynamic(
  () => import('./discounts-tab').then((m) => m.DiscountsTab),
  { ssr: false }
);
const BillingPolicyCard = dynamic(
  () => import('@/components/fiscal/billing-policy-card').then((m) => m.BillingPolicyCard),
  { ssr: false }
);

interface SettingsSection {
  id: string;
  label: string;
  description: string;
  icon: React.ElementType;
  pluginId?: string;
  badge?: string;
}

const FORM_TABS = new Set(['general', 'branding', 'contact', 'social']);

const SETTINGS_SECTIONS: SettingsSection[] = [
  {
    id: 'general',
    label: 'General & Datos Básicos',
    description: 'Nombre comercial, dirección física y moneda principal',
    icon: Store,
  },
  {
    id: 'branding',
    label: 'Marca & Logo',
    description: 'Colores corporativos, logotipo y banner de tienda',
    icon: Palette,
  },
  {
    id: 'payments',
    label: 'Métodos de Pago',
    description: 'Pasarelas, cuentas y formas de cobro habilitadas',
    icon: CreditCard,
  },
  {
    id: 'discounts',
    label: 'Descuentos & Promos',
    description: 'Descuentos porcentuales, montos fijos y políticas de caja',
    icon: Tag,
    badge: 'Core',
  },
  {
    id: 'billing',
    label: 'Facturación & Emisión',
    description: 'Reglas automáticas de Nota de Entrega vs Factura Fiscal en POS y Web',
    icon: Receipt,
    badge: 'ERP',
  },
  {
    id: 'plugins',
    label: 'Plugins & Extensiones',
    description: 'Delivery Fleet, Localización Venezuela y módulos modulares',
    icon: Blocks,
    badge: 'Módulos',
  },
  {
    id: 'bcv',
    label: 'Moneda & BCV',
    description: 'Moneda base de catálogo, regímenes de conversión oficial y simulador en vivo',
    icon: Coins,
    pluginId: 'local_venezuela',
    badge: 'Plugin VE',
  },
  {
    id: 'contact',
    label: 'Contacto & Contingencia',
    description: 'WhatsApp de atención y modo offline de contingencia',
    icon: MessageCircle,
  },
  {
    id: 'social',
    label: 'Redes Sociales',
    description: 'Canales y enlaces directos a perfiles sociales',
    icon: Share2,
  },
];

export default function SettingsPage() {
  const params = useParams() as { slug: string };
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [activePlugins, setActivePlugins] = useState<string[]>([]);
  const [initialDiscounts, setInitialDiscounts] = useState<DiscountSettings | null>(null);
  const [initialBillingPolicy, setInitialBillingPolicy] = useState<TenantBillingPolicy | null>(null);
  const [activeTab, setActiveTab] = useState('general');
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  const hasLocalizationPlugin = activePlugins.includes('local_venezuela');

  const availableSections = SETTINGS_SECTIONS.filter(
    (sec) => !sec.pluginId || activePlugins.includes(sec.pluginId)
  );

  const applyTabChange = (val: string) => {
    setActiveTab(val);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', val);
      window.history.replaceState({}, '', url.toString());
    }
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const tab = new URLSearchParams(window.location.search).get('tab');
      if (tab) setActiveTab(tab);
    }
  }, []);

  const form = useForm<SettingsForm>({
    resolver: zodResolver(settingsSchema),
    defaultValues: {
      business_name: '',
      category: '',
      phone: '',
      whatsapp_number: '',
      address: '',
      business_hours: '',
      logo_url: '',
      banner_url: '',
      primary_color: TENANT_DEFAULTS.PRIMARY_COLOR,
      secondary_color: TENANT_DEFAULTS.SECONDARY_COLOR,
      accent_color: TENANT_DEFAULTS.ACCENT_COLOR,
      font_family: TENANT_DEFAULTS.FONT_FAMILY,
      primary_currency: TENANT_DEFAULTS.BASE_CURRENCY,
      secondary_currency: TENANT_DEFAULTS.BASE_CURRENCY,
      contingency_offline_mode: 'normal',
      offline_safety_buffer: 2,
      social_media: {
        instagram: '',
        facebook: '',
        tiktok: '',
        twitter: '',
        youtube: '',
      },
      taxes: {
        tax_enabled: true,
        tax_rate: 16,
        prices_include_tax: false,
      },
      features: {
        tables_enabled: true,
        recipes_enabled: false,
        banner_style: 'clean',
      },
    },
  });

  useEffect(() => {
    if (params?.slug) {
      fetchSettings();
    }
  }, [params?.slug]);

  async function fetchSettings() {
    try {
      setFetching(true);
      const res = await fetch(`/api/admin/${params.slug}/settings`);
      const data = await res.json();

      if (Array.isArray(data.active_plugins)) {
        setActivePlugins(data.active_plugins);
      }

      if (data.settings) {
        const s = data.settings;
        if (s.discounts) {
          setInitialDiscounts({
            allow_stacked: Boolean(s.discounts.allow_stacked),
            presets: Array.isArray(s.discounts.presets) ? s.discounts.presets : [],
          });
        }
        if (s.billing_policy) {
          setInitialBillingPolicy(s.billing_policy);
        }
        const priCur = s.primary_currency || TENANT_DEFAULTS.BASE_CURRENCY;
        form.reset({
          business_name: s.business_name || '',
          category: s.category || '',
          phone: s.phone || '',
          whatsapp_number: s.whatsapp_number || '',
          address: s.address || '',
          business_hours: s.business_hours || '',
          logo_url: s.logo_url || '',
          banner_url: s.banner_url || '',
          primary_color: s.primary_color || TENANT_DEFAULTS.PRIMARY_COLOR,
          secondary_color: s.secondary_color || TENANT_DEFAULTS.SECONDARY_COLOR,
          accent_color: s.accent_color || TENANT_DEFAULTS.ACCENT_COLOR,
          font_family: s.font_family || TENANT_DEFAULTS.FONT_FAMILY,
          primary_currency: priCur,
          secondary_currency: s.secondary_currency || priCur,
          contingency_offline_mode: s.contingency_offline_mode || 'normal',
          offline_safety_buffer:
            s.offline_safety_buffer !== undefined ? Number(s.offline_safety_buffer) : 2,
          social_media: {
            instagram: s.social_media?.instagram || '',
            facebook: s.social_media?.facebook || '',
            tiktok: s.social_media?.tiktok || '',
            twitter: s.social_media?.twitter || '',
            youtube: s.social_media?.youtube || '',
          },
          taxes: {
            tax_enabled: s.taxes?.tax_enabled ?? true,
            tax_rate: typeof s.taxes?.tax_rate === 'number' ? s.taxes.tax_rate : 16,
            prices_include_tax: s.taxes?.prices_include_tax ?? false,
          },
          features: {
            tables_enabled: s.features?.tables_enabled !== false,
            recipes_enabled: s.features?.recipes_enabled === true,
            banner_style: s.features?.banner_style || 'clean',
          },
        });
      }
    } catch {
      toast.error('Error al cargar la configuración');
    } finally {
      setFetching(false);
    }
  }

  async function onSubmit(data: SettingsForm) {
    setLoading(true);
    try {
      const hasLoc =
        activePlugins.includes('local_venezuela') || activePlugins.includes('multicurrency_fx');
      const payload: SettingsForm = {
        ...data,
        secondary_currency:
          hasLoc && data.secondary_currency ? data.secondary_currency : data.primary_currency,
      };
      const res = await fetch(`/api/admin/${params.slug}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        form.reset(payload);
        toast.success('Configuración y Branding guardados exitosamente', {
          description: 'Los cambios se aplican de inmediato en el catálogo digital.',
        });
        router.refresh();
      } else {
        const err = await res.json();
        toast.error('Error al guardar configuración', { description: err.error });
      }
    } catch {
      toast.error('Error de red al conectar con el servidor');
    } finally {
      setLoading(false);
    }
  }

  const requestTabChange = (val: string) => {
    if (val === activeTab) return;
    if (FORM_TABS.has(activeTab) && form.formState.isDirty) {
      setPendingTab(val);
      return;
    }
    applyTabChange(val);
  };

  if (fetching) {
    return (
      <div
        className="space-y-6 max-w-6xl animate-pulse"
        aria-busy="true"
        aria-label="Cargando configuración del comercio"
      >
        <div className="h-16 rounded-2xl bg-stone-200/80 dark:bg-zinc-800/80" />
        <div className="lg:grid lg:grid-cols-[240px_1fr] lg:gap-6 space-y-4 lg:space-y-0">
          <div className="hidden lg:block h-80 rounded-2xl bg-stone-200/70 dark:bg-zinc-800/70" />
          <div className="h-96 rounded-2xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 p-6 space-y-4">
            <div className="h-6 w-48 rounded bg-stone-200 dark:bg-zinc-800" />
            <div className="h-11 rounded-xl bg-stone-100 dark:bg-zinc-900" />
            <div className="h-11 rounded-xl bg-stone-100 dark:bg-zinc-900" />
            <div className="h-24 rounded-xl bg-stone-100 dark:bg-zinc-900" />
          </div>
        </div>
      </div>
    );
  }

  const watchedPrimary = form.watch('primary_color') || TENANT_DEFAULTS.PRIMARY_COLOR;
  const saveTextColor = pickContrast(watchedPrimary, form.watch('accent_color'));

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="pb-4 border-b border-slate-200/80 dark:border-zinc-800">
        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-950 dark:text-white tracking-tight">
          Configuración del Comercio
        </h1>
        <p className="text-sm text-slate-600 dark:text-zinc-400 font-medium mt-1">
          Personaliza la identidad visual, logo, métodos de pago y módulos del comercio
        </p>
      </div>

      <div className="lg:grid lg:grid-cols-[240px_1fr] lg:gap-6 lg:items-start space-y-4 lg:space-y-0">
        <nav
          aria-label="Secciones de configuración"
          className="flex lg:hidden overflow-x-auto flex-nowrap gap-1.5 pb-1"
        >
          {availableSections.map((sec) => {
            const SecIcon = sec.icon;
            const active = activeTab === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => requestTabChange(sec.id)}
                className={`shrink-0 whitespace-nowrap min-h-11 px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-2 border transition cursor-pointer ${
                  active
                    ? 'bg-stone-900 text-white border-stone-900 dark:bg-white dark:text-stone-950 dark:border-white shadow-xs'
                    : 'bg-white dark:bg-[#121214] text-stone-700 dark:text-zinc-300 border-stone-200 dark:border-zinc-800 hover:bg-stone-50 dark:hover:bg-zinc-900'
                }`}
              >
                <SecIcon className="w-3.5 h-3.5 shrink-0" />
                <span>{sec.label}</span>
              </button>
            );
          })}
        </nav>

        <aside className="hidden lg:block sticky top-20 rounded-2xl border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-[#121214] p-2 shadow-xs">
          <nav aria-label="Menú lateral de configuración" className="flex flex-col gap-1">
            {availableSections.map((sec) => {
              const SecIcon = sec.icon;
              const active = activeTab === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => requestTabChange(sec.id)}
                  className={`w-full text-left px-3 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2.5 transition cursor-pointer ${
                    active
                      ? 'bg-stone-900 text-white dark:bg-white dark:text-stone-950 shadow-xs'
                      : 'text-stone-700 dark:text-zinc-300 hover:bg-stone-100 dark:hover:bg-zinc-900'
                  }`}
                >
                  <SecIcon className="w-4 h-4 shrink-0" />
                  <span className="flex-1 truncate">{sec.label}</span>
                  {sec.badge && (
                    <span
                      className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ${
                        active
                          ? 'bg-white/20 text-white dark:bg-stone-900/15 dark:text-stone-950'
                          : 'bg-lime-500/10 text-lime-700 dark:text-lime-400 border border-lime-500/20'
                      }`}
                    >
                      {sec.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </aside>

        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6 min-w-0">
          <Tabs value={activeTab} onValueChange={requestTabChange} className="space-y-6">
            <TabsContent value="general" className="space-y-4">
              <SettingsGeneralTab
                form={form}
                hasLocalizationPlugin={hasLocalizationPlugin}
                hasFoodServicePlugin={activePlugins.includes('food_service')}
              />
            </TabsContent>

            <TabsContent value="branding" className="space-y-4">
              <SettingsBrandingTab slug={params.slug} form={form} />
            </TabsContent>

            <TabsContent value="contact" className="space-y-4">
              <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-extrabold uppercase tracking-wider text-slate-900 dark:text-white">
                    Canales de Comunicación
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label
                        htmlFor="whatsapp_number"
                        className="text-xs font-bold text-slate-700 dark:text-zinc-300"
                      >
                        WhatsApp Oficial de Pedidos *
                      </Label>
                      <Input
                        id="whatsapp_number"
                        {...form.register('whatsapp_number')}
                        placeholder="+00 000 0000000"
                        className="bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-white sm:text-xs h-10"
                      />
                      <p className="text-[10px] text-slate-400">
                        A este número llegarán las confirmaciones automáticas de pedidos desde la
                        vitrina.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <Label
                        htmlFor="phone"
                        className="text-xs font-bold text-slate-700 dark:text-zinc-300"
                      >
                        Teléfono Fijo o Soporte
                      </Label>
                      <Input
                        id="phone"
                        {...form.register('phone')}
                        placeholder="+00 000 0000000"
                        className="bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-white sm:text-xs h-10"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="bg-white dark:bg-[#121214] border-slate-200 dark:border-zinc-800 shadow-xs">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-extrabold uppercase tracking-wider text-slate-900 dark:text-white">
                    Políticas de Contingencia Eléctrica / Offline
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1.5">
                    <Label
                      htmlFor="contingency_offline_mode"
                      className="text-xs font-bold text-slate-700 dark:text-zinc-300"
                    >
                      Modo ante ausencia de conexión del POS (&gt;15 min)
                    </Label>
                    <Select
                      value={form.watch('contingency_offline_mode')}
                      onValueChange={(value) =>
                        form.setValue(
                          'contingency_offline_mode',
                          value as 'preorder_request' | 'safety_buffer' | 'normal',
                          { shouldDirty: true }
                        )
                      }
                    >
<<<<<<< ours
                      <SelectTrigger className="bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-white sm:text-xs h-10">
=======
                      <SelectTrigger className="bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-white text-base sm:text-xs min-h-11 sm:min-h-0 sm:h-10">
>>>>>>> theirs
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="bg-white dark:bg-[#141416] border-slate-200 dark:border-zinc-800 text-xs">
                        <SelectItem value="normal">
                          Operación Normal (Sin aviso de contingencia)
                        </SelectItem>
                        <SelectItem value="preorder_request">
                          Aceptar Pre-orders de Contingencia (Aviso de corte eléctrico)
                        </SelectItem>
                        <SelectItem value="safety_buffer">
                          Buffer de Seguridad (Descuenta margen de inventario en vitrina)
                        </SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-[10px] text-slate-400">
                      Controla el comportamiento automático cuando la sede física pierde electricidad
                      o conectividad.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label
                      htmlFor="offline_safety_buffer"
                      className="text-xs font-bold text-slate-700 dark:text-zinc-300"
                    >
                      Buffer de Seguridad de Stock (Unidades de Reserva)
                    </Label>
                    <Input
                      id="offline_safety_buffer"
                      type="number"
                      min="0"
                      {...form.register('offline_safety_buffer', { valueAsNumber: true })}
<<<<<<< ours
                      className="bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-white sm:text-xs h-10 w-32 font-mono"
=======
                      className="bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-white text-base sm:text-xs min-h-11 sm:min-h-0 sm:h-10 w-32 font-mono"
>>>>>>> theirs
                    />
                    <p className="text-[10px] text-slate-400">
                      Unidades restadas automáticamente del catálogo web durante contingencia para
                      evitar sobreventa.
                    </p>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="social" className="space-y-4">
              <SettingsSocialTab form={form} onGoToContact={() => requestTabChange('contact')} />
            </TabsContent>

            <TabsContent value="payments" className="space-y-4">
              <PaymentMethodsManager
                slug={params.slug}
                primaryCurrency={form.watch('primary_currency') || 'USD'}
                secondaryCurrency={
                  (activePlugins.includes('local_venezuela') || activePlugins.includes('multicurrency_fx')) &&
                  form.watch('secondary_currency') &&
                  form.watch('secondary_currency') !== (form.watch('primary_currency') || 'USD')
                    ? form.watch('secondary_currency')
                    : ''
                }
                isLocalVenezuela={activePlugins.includes('local_venezuela')}
              />
            </TabsContent>

            <TabsContent value="discounts" className="space-y-4">
              <DiscountsTab
                slug={params.slug}
                initialDiscounts={initialDiscounts}
                primaryCurrency={form.watch('primary_currency') || 'USD'}
              />
            </TabsContent>

            <TabsContent value="billing" className="space-y-4">
              <BillingPolicyCard
                slug={params.slug}
                initialPolicy={initialBillingPolicy}
                showModuleLink
                onSaved={setInitialBillingPolicy}
              />
            </TabsContent>

            <TabsContent value="plugins" className="space-y-4">
              <PluginsManager
                slug={params.slug}
                activePlugins={activePlugins}
                onPluginToggled={(pId, isAct) => {
                  setActivePlugins((prev) =>
                    isAct ? [...prev.filter((x) => x !== pId), pId] : prev.filter((x) => x !== pId)
                  );
                }}
              />
            </TabsContent>

            {hasLocalizationPlugin && (
              <TabsContent value="bcv" className="space-y-4">
                <BcvRateTab slug={params.slug} />
              </TabsContent>
            )}
          </Tabs>

          {FORM_TABS.has(activeTab) && (
            <>
              <div
                className={`sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-4 z-20 ${
                  form.formState.isDirty || loading ? 'flex' : 'hidden md:flex'
                } flex-wrap items-center justify-between gap-3 p-3 sm:p-4 rounded-2xl bg-white/95 dark:bg-[#141416]/95 backdrop-blur border border-stone-200 dark:border-zinc-800 shadow-lg`}
              >
                <span
                  className={`text-xs font-bold ${
                    form.formState.isDirty
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-stone-500 dark:text-zinc-400'
                  }`}
                >
                  {form.formState.isDirty ? '● Cambios sin guardar' : 'Sin cambios pendientes'}
                </span>
                <Button
                  type="submit"
                  disabled={loading}
                  style={{
                    backgroundColor: watchedPrimary,
                    color: saveTextColor,
                  }}
                  className="min-h-11 px-6 rounded-xl font-extrabold shadow-md hover:opacity-90 cursor-pointer disabled:opacity-50 transition-all"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin mr-2" />
                      Guardando Cambios...
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4 mr-2" />
                      Guardar Configuración
                    </>
                  )}
                </Button>
              </div>
              {!(form.formState.isDirty || loading) && (
                <div className="md:hidden flex justify-end pt-2">
                  <Button
                    type="submit"
                    disabled={loading}
                    style={{ backgroundColor: watchedPrimary, color: saveTextColor }}
                    className="w-full min-h-11 px-6 rounded-xl font-extrabold shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-4 h-4 mr-2" />
                    Guardar Configuración
                  </Button>
                </div>
              )}
            </>
          )}
        </form>
      </div>

      <ConfirmDialog
        isOpen={Boolean(pendingTab)}
        title="Tienes cambios sin guardar"
        description="Si cambias de sección ahora se descartarán los cambios pendientes en esta pestaña."
        confirmLabel="Descartar y cambiar"
        cancelLabel="Seguir editando"
        variant="danger"
        onConfirm={() => {
          if (pendingTab) {
            form.reset();
            applyTabChange(pendingTab);
            setPendingTab(null);
          }
        }}
        onCancel={() => setPendingTab(null)}
      />
    </div>
  );
}
