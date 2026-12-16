import { z } from 'zod';

export const settingsSchema = z.object({
  business_name: z.string().min(2, 'Nombre requerido').max(200),
  category: z.string().optional(),
  phone: z.string().optional().nullable(),
  whatsapp_number: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  business_hours: z.string().optional().nullable(),
  logo_url: z.string().optional().nullable(),
  banner_url: z.string().optional().nullable(),
  primary_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Color hexadecimal inválido'),
  secondary_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Color hexadecimal inválido'),
  accent_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Color hexadecimal inválido'),
  font_family: z.string(),
  primary_currency: z.string(),
  secondary_currency: z.string(),
  contingency_offline_mode: z.enum(['preorder_request', 'safety_buffer', 'normal']),
  offline_safety_buffer: z.number().min(0),
  social_media: z
    .object({
      instagram: z.string().optional(),
      facebook: z.string().optional(),
      tiktok: z.string().optional(),
      twitter: z.string().optional(),
      youtube: z.string().optional(),
    })
    .optional(),
  taxes: z.object({
    tax_enabled: z.boolean(),
    tax_rate: z.number().min(0).max(100),
    prices_include_tax: z.boolean(),
  }),
  features: z.object({
    tables_enabled: z.boolean(),
    recipes_enabled: z.boolean(),
    banner_style: z.enum(['clean', 'card']),
  }),
});

export type SettingsForm = z.infer<typeof settingsSchema>;
