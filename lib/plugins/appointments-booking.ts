import { z } from 'zod';

export type PublicLandingMode = 'CATALOG' | 'HYBRID' | 'BOOKING';

export const AppointmentsBookingConfigSchema = z
  .object({
    public_landing_mode: z.enum(['CATALOG', 'HYBRID', 'BOOKING']).optional(),
    specialty_label: z.string().trim().min(2).max(40).optional(),
    specialist_label: z.string().trim().min(2).max(40).optional(),
    default_hold_minutes: z.number().int().min(5).max(120).optional(),
    default_cancel_window_hours: z.number().int().min(0).max(168).optional(),
    allow_public_cancellation: z.boolean().optional(),
    public_intro_title: z.string().trim().max(120).optional(),
    public_intro_subtitle: z.string().trim().max(240).optional(),
    whatsapp_confirmation_template: z.string().trim().max(500).optional(),
    whatsapp_reminder_template: z.string().trim().max(500).optional(),
  })
  .catchall(z.unknown());

export interface NormalizedAppointmentsConfig {
  public_landing_mode: PublicLandingMode;
  specialty_label: string;
  specialist_label: string;
  default_hold_minutes: number;
  default_cancel_window_hours: number;
  allow_public_cancellation: boolean;
  public_intro_title: string;
  public_intro_subtitle: string;
  whatsapp_confirmation_template: string;
  whatsapp_reminder_template: string;
}

export const DEFAULT_APPOINTMENTS_CONFIG: NormalizedAppointmentsConfig = {
  public_landing_mode: 'HYBRID',
  specialty_label: 'Especialidad',
  specialist_label: 'Especialista',
  default_hold_minutes: 15,
  default_cancel_window_hours: 12,
  allow_public_cancellation: true,
  public_intro_title: 'Agenda tu cita en línea',
  public_intro_subtitle:
    'Selecciona el servicio, horario disponible y verifica tu cita con tu cédula.',
  whatsapp_confirmation_template:
    'Hola {customer_name}, tu cita ({booking_code}) para {service_name} con {resource_name} quedó {status_label} para el {date_local} a las {time_local} en {store_name}.',
  whatsapp_reminder_template:
    'Recordatorio de cita ({booking_code}): te esperamos el {date_local} a las {time_local} en {store_name} para {service_name} con {resource_name}.',
};

const nonEmptyStr = (v: unknown, fallback: string): string =>
  typeof v === 'string' && v.trim() ? v.trim() : fallback;

const clampedInt = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.max(min, Math.min(max, Math.round(v)))
    : fallback;

export function normalizeAppointmentsConfig(
  raw: Record<string, unknown> | null | undefined
): NormalizedAppointmentsConfig {
  const src = raw && typeof raw === 'object' ? raw : {};
  const modeRaw = String(src.public_landing_mode || '').toUpperCase();
  const mode: PublicLandingMode =
    modeRaw === 'CATALOG' || modeRaw === 'BOOKING' ? modeRaw : 'HYBRID';
  const D = DEFAULT_APPOINTMENTS_CONFIG;

  return {
    public_landing_mode: mode,
    specialty_label: nonEmptyStr(src.specialty_label, D.specialty_label),
    specialist_label: nonEmptyStr(src.specialist_label, D.specialist_label),
    default_hold_minutes: clampedInt(src.default_hold_minutes, 5, 120, D.default_hold_minutes),
    default_cancel_window_hours: clampedInt(src.default_cancel_window_hours, 0, 168, D.default_cancel_window_hours),
    allow_public_cancellation:
      typeof src.allow_public_cancellation === 'boolean'
        ? src.allow_public_cancellation
        : D.allow_public_cancellation,
    public_intro_title: nonEmptyStr(src.public_intro_title, D.public_intro_title),
    public_intro_subtitle: nonEmptyStr(src.public_intro_subtitle, D.public_intro_subtitle),
    whatsapp_confirmation_template: nonEmptyStr(
      src.whatsapp_confirmation_template,
      D.whatsapp_confirmation_template
    ),
    whatsapp_reminder_template: nonEmptyStr(
      src.whatsapp_reminder_template,
      D.whatsapp_reminder_template
    ),
  };
}

export function normalizeDigits(raw: string | null | undefined): string {
  return String(raw || '').replace(/\D/g, '');
}

export const APPOINTMENT_STATUS_META: Record<
  string,
  { label: string; colorClass: string }
> = {
  HOLD: {
    label: 'Reserva Temporal',
    colorClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  },
  PENDING_DEPOSIT: {
    label: 'Por Verificar Abono',
    colorClass: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30',
  },
  CONFIRMED: {
    label: 'Confirmada',
    colorClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  },
  CHECKED_IN: {
    label: 'En Sala de Espera',
    colorClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
  },
  IN_PROGRESS: {
    label: 'En Atención',
    colorClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
  },
  COMPLETED: {
    label: 'Completada',
    colorClass: 'bg-stone-500/15 text-stone-700 dark:text-zinc-300 border-stone-400/30',
  },
  NO_SHOW: {
    label: 'No Asistió',
    colorClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  },
  CANCELLED: {
    label: 'Cancelada',
    colorClass: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20',
  },
};

function formatIcsUtc(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function escapeIcsText(text: string): string {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Genera un archivo de calendario estándar RFC 5545 (.ics) sin dependencias ni OAuth externo. */
export function buildAppointmentIcs(opts: {
  bookingCode: string;
  businessName: string;
  serviceName: string;
  resourceName: string;
  storeName: string;
  storeAddress?: string | null;
  startsAt: Date | string;
  endsAt: Date | string;
  modality?: string | null;
  meetingUrl?: string | null;
}): string {
  const nowStr = formatIcsUtc(new Date());
  const startStr = formatIcsUtc(opts.startsAt);
  const endStr = formatIcsUtc(opts.endsAt);
  const location =
    opts.modality === 'VIDEO' && opts.meetingUrl
      ? opts.meetingUrl
      : `${opts.storeName}${opts.storeAddress ? ` - ${opts.storeAddress}` : ''}`;
  const description = [
    `Codigo: ${opts.bookingCode}`,
    `Servicio: ${opts.serviceName}`,
    `Profesional: ${opts.resourceName}`,
    `Sede: ${opts.storeName}`,
    opts.meetingUrl ? `Enlace: ${opts.meetingUrl}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MarketOS//Appointments Booking//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${opts.bookingCode}@marketos.app`,
    `DTSTAMP:${nowStr}`,
    `DTSTART:${startStr}`,
    `DTEND:${endStr}`,
    `SUMMARY:${escapeIcsText(`${opts.serviceName} - ${opts.businessName}`)}`,
    `LOCATION:${escapeIcsText(location)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

export function buildAppointmentWhatsAppUrl(opts: {
  phone: string;
  template: string;
  vars: {
    customer_name: string;
    booking_code: string;
    service_name: string;
    resource_name: string;
    store_name: string;
    status_label: string;
    date_local: string;
    time_local: string;
  };
}): string | null {
  const digits = normalizeDigits(opts.phone);
  if (digits.length < 7) return null;
  const text = opts.template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.hasOwn(opts.vars, key) ? opts.vars[key as keyof typeof opts.vars] : match
  );
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export interface ApptStoreDTO {
  id: string;
  name: string;
}

export interface ApptSpecialtyDTO {
  id: string;
  slug?: string;
  name: string;
  color_hex?: string;
  enforce_one_active_per_customer?: boolean;
}

export interface ApptServiceDTO {
  id: string;
  slug?: string;
  specialty_id: string;
  name: string;
  duration_minutes: number;
  buffer_after_min?: number;
  price_primary: number | string;
  deposit_mode: 'NONE' | 'FIXED' | 'PERCENT';
  deposit_value: number | string;
}

export interface ApptResourceDTO {
  id: string;
  display_name: string;
  resource_type?: 'STAFF' | 'ROOM' | 'EQUIPMENT';
  title_or_role?: string | null;
}

export interface ApptResourceServiceDTO {
  resource_id: string;
  service_id: string;
}

export interface ApptScheduleDTO {
  id: string;
  resource_id: string;
  store_id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
}

export interface ApptBlackoutDTO {
  id: string;
  reason?: string | null;
  starts_at: string;
}

export interface ApptQuestionDTO {
  id: string;
  service_id?: string | null;
  specialty_id?: string | null;
  question_text: string;
  field_type?: 'TEXT' | 'TEXTAREA' | 'BOOLEAN';
  is_required?: boolean;
}

export interface ApptStaffDTO {
  id: string;
  full_name: string;
  role: string;
}

export interface ApptTaxRateDTO {
  id: string;
  name: string;
  rate_percent: number | string;
}

export interface ApptPaymentAccountDTO {
  id: string;
  name: string;
  currency: string;
}

export interface ApptPaymentMethodDTO {
  code: string;
  name: string;
}

export interface ApptPaymentRecordDTO {
  id: string;
  status: string;
  method: string;
  currency: string;
  amount_original: number | string;
  reference_number?: string | null;
  proof_r2_key?: string | null;
}

export interface ApptBookingDTO {
  id: string;
  booking_code: string;
  status: string;
  local_date?: string;
  local_time?: string;
  starts_at?: string;
  store_name?: string;
  customer_name?: string;
  customer_name_masked?: string;
  customer_id_number_raw?: string;
  customer_phone?: string;
  specialty_name?: string;
  service_name?: string;
  resource_name?: string;
  primary_resource_name?: string;
  service_price_primary?: number | string;
  total_paid_primary?: number | string;
  deposit_required_primary?: number | string | null;
  hold_expires_at?: string | null;
  ics_url?: string | null;
  can_cancel?: boolean;
  payments?: ApptPaymentRecordDTO[];
}

export interface ApptSlotDTO {
  starts_at: string;
  local_time: string;
  resources?: Array<{ resource_id: string; display_name: string }>;
}

export interface ApptSettingsSummaryDTO {
  primary_currency: string;
  secondary_currency?: string;
  exchange_rate?: number | string;
  whatsapp_number?: string | null;
}

export interface ApptPublicCatalogDTO {
  proof_upload_token?: string;
  stores: ApptStoreDTO[];
  specialties: ApptSpecialtyDTO[];
  services: ApptServiceDTO[];
  resources: ApptResourceDTO[];
  resource_services: ApptResourceServiceDTO[];
  questions: ApptQuestionDTO[];
  payment_methods: ApptPaymentMethodDTO[];
  settings: ApptSettingsSummaryDTO;
  config: NormalizedAppointmentsConfig;
}
