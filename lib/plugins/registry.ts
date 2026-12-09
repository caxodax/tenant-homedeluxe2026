import { z } from 'zod';
import { DeliveryFleetConfigSchema } from './delivery-fleet';
import { FoodServiceConfigSchema } from './food-service-shared';
import { AppointmentsBookingConfigSchema } from './appointments-booking';

export const CANONICAL_PLUGIN_IDS = [
  'delivery_fleet',
  'local_venezuela',
  'food_service',
  'sales_team',
  'credit_cxc',
  'payables_cxp',
  'payroll_hr',
  'inventory_batches',
  'appointments_booking',
] as const;

export type PluginId = (typeof CANONICAL_PLUGIN_IDS)[number];

const CANONICAL_SET = new Set<string>(CANONICAL_PLUGIN_IDS);

export const PLUGIN_ID_ALIASES: Record<string, PluginId> = {
  'delivery-fleet': 'delivery_fleet',
  'local-venezuela': 'local_venezuela',
  'food-service': 'food_service',
  'sales-team': 'sales_team',
  sales_commission: 'sales_team',
  'sales-commission': 'sales_team',
  'credit-cxc': 'credit_cxc',
  credit: 'credit_cxc',
  'payables-cxp': 'payables_cxp',
  supplier_cxp: 'payables_cxp',
  'supplier-cxp': 'payables_cxp',
  'payroll-hr': 'payroll_hr',
  payroll_personal: 'payroll_hr',
  'payroll-personal': 'payroll_hr',
  'inventory-batches': 'inventory_batches',
  batches: 'inventory_batches',
  'appointments-booking': 'appointments_booking',
  appointments: 'appointments_booking',
  booking: 'appointments_booking',
};

export function normalizePluginId(raw: string | null | undefined): PluginId | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase();
  if (CANONICAL_SET.has(key)) return key as PluginId;
  return PLUGIN_ID_ALIASES[key] ?? null;
}

export function normalizePluginList(rawIds: Iterable<string> | null | undefined): PluginId[] {
  if (!rawIds) return [];
  const out = new Set<PluginId>();
  for (const raw of rawIds) {
    const normalized = normalizePluginId(raw);
    if (normalized) out.add(normalized);
  }
  return Array.from(out);
}

export function hasActivePlugin(
  activePlugins: Iterable<string> | null | undefined,
  required: PluginId
): boolean {
  if (!activePlugins) return false;
  for (const raw of activePlugins) {
    if (normalizePluginId(raw) === required) return true;
  }
  return false;
}

const GenericRecordSchema = z.object({}).catchall(z.unknown());

export interface PluginDefinition {
  id: PluginId;
  name: string;
  category: 'logistics' | 'localization' | 'vertical' | 'fintech';
  description: string;
  highlights: [string, string, string];
  adminPath?: string;
  adminLabel?: string;
  configSchema: z.ZodType<Record<string, unknown>>;
}

export const PLUGIN_REGISTRY: Record<PluginId, PluginDefinition> = {
  delivery_fleet: {
    id: 'delivery_fleet',
    name: 'Delivery & Flota',
    category: 'logistics',
    description:
      'Gestión de zonas con tarifa fija, geocálculo GPS por Haversine, comanda WhatsApp para motorizados y tablero de despachos.',
    highlights: [
      'Cálculo de flete en moneda primaria del comercio',
      'Geolocalización con selector manual en Vitrina y POS',
      'Asignación de motorizado y trazabilidad de ruta',
    ],
    adminPath: '/admin/delivery',
    adminLabel: 'Centro de Control',
    configSchema: DeliveryFleetConfigSchema as unknown as z.ZodType<Record<string, unknown>>,
  },
  local_venezuela: {
    id: 'local_venezuela',
    name: 'Localización Venezuela',
    category: 'localization',
    description:
      'Sincronización con tasa referencial BCV (USD/EUR), recargo fiscal IGTF 3%, validación Cédula/RIF, Pago Móvil y Libro SENIAT.',
    highlights: [
      'Actualización automática diaria de tasa referencial BCV',
      'Pago Móvil interbancario y recargo IGTF opcional',
      'Exportación CSV de Libro de Ventas SENIAT',
    ],
    adminPath: '/admin/rates',
    adminLabel: 'Tasas (BCV)',
    configSchema: z
      .object({
        bcv_auto_sync: z.boolean().optional(),
        igtf_enabled: z.boolean().optional(),
        igtf_rate: z.number().min(0).max(100).optional(),
      })
      .catchall(z.unknown()),
  },
  food_service: {
    id: 'food_service',
    name: 'Restaurantes & Cocina (KDS)',
    category: 'vertical',
    description:
      'Mapa de zonas y mesas, comandas en tiempo real para cocina (KDS), división de cuentas, validación de pagos y agotados 86.',
    highlights: [
      'Plano interactivo de salón, rondas y traslado de mesas',
      'Pantalla KDS por sucursal con semáforo y recall',
      'Escandallo de recetas e insumos con merma',
    ],
    adminPath: '/admin/food-service',
    adminLabel: 'Salón & Mesas',
    configSchema: FoodServiceConfigSchema as unknown as z.ZodType<Record<string, unknown>>,
  },
  sales_team: {
    id: 'sales_team',
    name: 'Fuerza de Ventas & Cotizaciones',
    category: 'vertical',
    description:
      'Perfiles de vendedores, metas mensuales, cotizador formal convertible a pedido con descuento atómico de stock y comisiones.',
    highlights: [
      'Cotizaciones numeradas con vigencia y conversión en 1 clic',
      'Cálculo automático de comisiones en POS y cotizaciones',
      'Reporte consolidado de efectividad y ticket promedio',
    ],
    adminPath: '/admin/sales/quotes',
    adminLabel: 'Cotizaciones',
    configSchema: GenericRecordSchema,
  },
  credit_cxc: {
    id: 'credit_cxc',
    name: 'Cuentas por Cobrar (CxC)',
    category: 'fintech',
    description:
      'Cartera de clientes para Crédito Directo, Sistema de Apartado con custodia de inventario y financiamiento en tramos BNPL.',
    highlights: [
      'Crédito directo, apartados y conciliación de cuotas',
      'Abonos multimoneda sobre saldo en moneda primaria',
      'Reintegro automático a Kardex al anular apartados',
    ],
    adminPath: '/admin/cxc',
    adminLabel: 'Cartera CxC',
    configSchema: GenericRecordSchema,
  },
  payables_cxp: {
    id: 'payables_cxp',
    name: 'Cuentas por Pagar (CxP)',
    category: 'fintech',
    description:
      'Directorio de proveedores, recepciones de mercancía conectadas al Kardex, facturas por pagar, anticipos y cruces.',
    highlights: [
      'Recepción física con entrada directa a inventario por sede',
      'Anticipos a proveedores y aplicación parcial o total',
      'Control de vencimientos, abonos y cuentas de tesorería',
    ],
    adminPath: '/admin/cxp',
    adminLabel: 'Pasivos CxP',
    configSchema: GenericRecordSchema,
  },
  payroll_hr: {
    id: 'payroll_hr',
    name: 'Nómina & Talento Humano',
    category: 'fintech',
    description:
      'Expediente de colaboradores, períodos de pago, importación de comisiones de venta, adelantos, aprobación y dispersión.',
    highlights: [
      'Corridas semanales, quincenales o mensuales bimoneda',
      'Integración directa con comisiones y préstamos al personal',
      'Recibos individuales y dispersión por cuenta de tesorería',
    ],
    adminPath: '/admin/payroll',
    adminLabel: 'Nómina',
    configSchema: GenericRecordSchema,
  },
  inventory_batches: {
    id: 'inventory_batches',
    name: 'Lotes, Vencimientos y Costeo PEPS',
    category: 'logistics',
    description:
      'Trazabilidad por lotes y variantes, vencimientos FIFO/FEFO, cuarentena parcial 3D, valuación histórica multimoneda y margen bruto real.',
    highlights: [
      'Asignación FIFO, FEFO o selección manual en POS y Facturación',
      'Kardex valorizado histórico, cuarentena 3D y mermas por lote',
      'Trazabilidad inversa proveedor-lote-cliente y regularización offline',
    ],
    adminPath: '/admin/inventory/batches',
    adminLabel: 'Lotes y Costos',
    configSchema: z
      .object({
        default_strategy: z.enum(['FIFO', 'FEFO']).optional(),
        default_alert_days: z.number().int().min(0).optional(),
        block_expired_by_default: z.boolean().optional(),
      })
      .catchall(z.unknown()),
  },
  appointments_booking: {
    id: 'appointments_booking',
    name: 'Agenda & Citas Multi-Rubro',
    category: 'vertical',
    description:
      'Motor universal de agenda pública/interna, sala de espera Realtime, señas/abonos (Pay to Book), consulta pública por cédula y doble bloqueo anti-choque.',
    highlights: [
      'Disponibilidad multi-sucursal y doble bloqueo anti-choque',
      'Sala de espera en tiempo real y confirmación WhatsApp 1 clic',
      'Señas/abonos configurables y portal público sin registro',
    ],
    adminPath: '/admin/appointments',
    adminLabel: 'Agenda & Citas',
    configSchema: AppointmentsBookingConfigSchema as unknown as z.ZodType<Record<string, unknown>>,
  },
};

export const PLUGIN_LIST: PluginDefinition[] = CANONICAL_PLUGIN_IDS.map((id) => PLUGIN_REGISTRY[id]);
