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

export function normalizeAppointmentsConfig(
  raw: Record<string, unknown> | null | undefined
): NormalizedAppointmentsConfig {
  const src = raw && typeof raw === 'object' ? raw : {};
  const modeRaw = String(src.public_landing_mode || '').toUpperCase();
  const mode: PublicLandingMode =
    modeRaw === 'CATALOG' || modeRaw === 'BOOKING' ? modeRaw : 'HYBRID';

  return {
    public_landing_mode: mode,
    specialty_label:
      typeof src.specialty_label === 'string' && src.specialty_label.trim()
        ? src.specialty_label.trim()
        : DEFAULT_APPOINTMENTS_CONFIG.specialty_label,
    specialist_label:
      typeof src.specialist_label === 'string' && src.specialist_label.trim()
        ? src.specialist_label.trim()
        : DEFAULT_APPOINTMENTS_CONFIG.specialist_label,
    default_hold_minutes:
      typeof src.default_hold_minutes === 'number' && src.default_hold_minutes >= 5
        ? Math.min(120, Math.round(src.default_hold_minutes))
        : DEFAULT_APPOINTMENTS_CONFIG.default_hold_minutes,
    default_cancel_window_hours:
      typeof src.default_cancel_window_hours === 'number' && src.default_cancel_window_hours >= 0
        ? Math.min(168, Math.round(src.default_cancel_window_hours))
        : DEFAULT_APPOINTMENTS_CONFIG.default_cancel_window_hours,
    allow_public_cancellation:
      typeof src.allow_public_cancellation === 'boolean'
        ? src.allow_public_cancellation
        : DEFAULT_APPOINTMENTS_CONFIG.allow_public_cancellation,
    public_intro_title:
      typeof src.public_intro_title === 'string' && src.public_intro_title.trim()
        ? src.public_intro_title.trim()
        : DEFAULT_APPOINTMENTS_CONFIG.public_intro_title,
    public_intro_subtitle:
      typeof src.public_intro_subtitle === 'string' && src.public_intro_subtitle.trim()
        ? src.public_intro_subtitle.trim()
        : DEFAULT_APPOINTMENTS_CONFIG.public_intro_subtitle,
    whatsapp_confirmation_template:
      typeof src.whatsapp_confirmation_template === 'string' &&
      src.whatsapp_confirmation_template.trim()
        ? src.whatsapp_confirmation_template.trim()
        : DEFAULT_APPOINTMENTS_CONFIG.whatsapp_confirmation_template,
    whatsapp_reminder_template:
      typeof src.whatsapp_reminder_template === 'string' && src.whatsapp_reminder_template.trim()
        ? src.whatsapp_reminder_template.trim()
        : DEFAULT_APPOINTMENTS_CONFIG.whatsapp_reminder_template,
  };
}

export function normalizeIdDigits(raw: string | null | undefined): string {
  return String(raw || '').replace(/[^0-9]/g, '');
}

export function normalizePhoneDigits(raw: string | null | undefined): string {
  return String(raw || '').replace(/[^0-9]/g, '');
}

export function maskCustomerName(fullName: string | null | undefined): string {
  const parts = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'C***';
  if (parts.length === 1) return `${parts[0].slice(0, 2)}***`;
  return `${parts[0].slice(0, 2)}*** ${parts[1][0]}***`;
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
  const digits = normalizePhoneDigits(opts.phone);
  if (digits.length < 7) return null;
  const text = opts.template
    .replace(/\{customer_name\}/g, opts.vars.customer_name)
    .replace(/\{booking_code\}/g, opts.vars.booking_code)
    .replace(/\{service_name\}/g, opts.vars.service_name)
    .replace(/\{resource_name\}/g, opts.vars.resource_name)
    .replace(/\{store_name\}/g, opts.vars.store_name)
    .replace(/\{status_label\}/g, opts.vars.status_label)
    .replace(/\{date_local\}/g, opts.vars.date_local)
    .replace(/\{time_local\}/g, opts.vars.time_local);
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
