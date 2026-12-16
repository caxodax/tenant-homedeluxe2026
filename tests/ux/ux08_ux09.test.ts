import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BATCH_ORIGIN_LABELS,
  BATCH_STATUS_LABELS,
  EDI_STATUS_LABELS,
  INVENTORY_MOVEMENT_LABELS,
  TREASURY_ACCOUNT_TYPE_LABELS,
  TREASURY_ENTRY_TYPE_LABELS,
  TREASURY_STATUS_LABELS,
  formatAdminEnum,
  formatCompactChartTick,
} from '@/lib/admin/enum-labels';

const ROOT = path.resolve(import.meta.dirname, '../..');

function read(rel: string): string {
  const full = path.join(ROOT, rel);
  if (fs.statSync(full).isDirectory()) {
    return fs
      .readdirSync(full)
      .filter((name) => /\.(ts|tsx)$/.test(name))
      .map((name) => fs.readFileSync(path.join(full, name), 'utf8'))
      .join('\n');
  }
  return fs.readFileSync(full, 'utf8');
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

test('UX-08/09 (1): formatAdminEnum traduce enums conocidos y formatea fallbacks en español legible', () => {
  assert.equal(formatAdminEnum(TREASURY_STATUS_LABELS, 'IN_TRANSIT'), 'En tránsito');
  assert.equal(formatAdminEnum(TREASURY_ACCOUNT_TYPE_LABELS, 'PAGO_MOVIL'), 'Pago Móvil');
  assert.equal(formatAdminEnum(TREASURY_ENTRY_TYPE_LABELS, 'POS_REMITTANCE'), 'Remesa de caja POS');
  assert.equal(formatAdminEnum(BATCH_STATUS_LABELS, 'quarantine'), 'En cuarentena');
  assert.equal(formatAdminEnum(BATCH_ORIGIN_LABELS, 'GOODS_RECEIPT'), 'Recepción de compra');
  assert.equal(formatAdminEnum(INVENTORY_MOVEMENT_LABELS, 'ORDER_DEDUCTION'), 'Despacho de pedido');
  assert.equal(formatAdminEnum(EDI_STATUS_LABELS, 'ACCEPTED'), 'Aceptado');
  assert.equal(formatAdminEnum({}, 'SOME_NEW_FLAG'), 'Some new flag');
  assert.equal(formatAdminEnum({}, ''), '—');
});

test('UX-08 (2): formatCompactChartTick formatea ejes de VES y USD de forma compacta', () => {
  assert.equal(formatCompactChartTick(0, '$'), '$0');
  assert.equal(formatCompactChartTick(450, '$'), '$450');
  assert.equal(formatCompactChartTick(5000, '$'), '$5.0k');
  assert.equal(formatCompactChartTick(1_350_000, 'Bs.'), 'Bs.1.4M');
  assert.equal(formatCompactChartTick(-2500, '$'), '-$2.5k');
  assert.equal(formatCompactChartTick(Number.NaN, 'Bs.'), 'Bs.0');
});

test('UX-08 (3): Dashboard, Ventas Charts, TenantThemeInjector y Pedidos cumplen rediseño móvil-first', () => {
  const injector = read('components/tenant-theme-injector.tsx');
  assert.match(injector, /--tenant-primary-fg:/);

  const dashboard = read('app/t/[slug]/(admin)/admin/page.tsx');
  assert.match(dashboard, /grid-cols-2 lg:grid-cols-4/);
  assert.match(dashboard, /\/reports/);
  assert.match(dashboard, /\/orders/);
  assert.match(dashboard, /\/inventory/);
  assert.match(dashboard, /\/customers/);
  assert.match(dashboard, /metrics\.lowStock === 0/);
  assert.match(dashboard, /ChevronRight/);

  const chart = read('app/t/[slug]/(admin)/admin/components/sales-chart-canvas.tsx');
  assert.match(chart, /width=\{64\}/);
  assert.match(chart, /formatCompactChartTick/);

  const ordersRoute = read('app/api/admin/[slug]/orders/route.ts');
  assert.match(ordersRoute, /status === 'IN_PROGRESS'/);

  const ordersPage = read('app/t/[slug]/(admin)/admin/orders/page.tsx');
  assert.match(ordersPage, /value="IN_PROGRESS"/);
  assert.match(ordersPage, /aria-busy="true"/);
  assert.match(ordersPage, /min-h-11/);

  const orderDetail = read('app/t/[slug]/(admin)/admin/orders/[id]/page.tsx');
  assert.match(orderDetail, /INVENTORY_MOVEMENT_LABELS/);
  assert.match(orderDetail, /text-\[var\(--tenant-contrast\)\]/);
  assert.match(orderDetail, /<ResponsiveDataView/);
  assert.match(orderDetail, /min-h-11/);
});

test('UX-09 (4): ResponsiveDataView es compatible con Server Components y cubre todas las vistas tabulares', () => {
  const rdv = read('components/ui/responsive-data-view.tsx');
  assert.doesNotMatch(rdv, /'use client'|"use client"/);
  assert.match(rdv, /export function ResponsiveDataView/);

  const minCounts: Array<[string, number]> = [
    ['app/t/[slug]/(admin)/admin/orders/[id]/page.tsx', 1],
    ['app/t/[slug]/(admin)/admin/customers/page.tsx', 1],
    ['app/t/[slug]/(admin)/admin/pos/shifts-history-table.tsx', 1],
    ['app/t/[slug]/(admin)/admin/treasury/page.tsx', 1],
    ['app/t/[slug]/(admin)/admin/inventory/batches/batches-tables.tsx', 5],
    ['app/t/[slug]/(admin)/admin/inventory/[id]/product-batches-tab.tsx', 1],
    ['app/t/[slug]/(admin)/admin/billing/billing-tables.tsx', 3],
    ['app/t/[slug]/(admin)/admin/payroll', 5],
    ['app/t/[slug]/(admin)/admin/cxp', 2],
    ['components/admin/delivery/drivers-manager.tsx', 1],
    ['app/t/[slug]/(admin)/admin/rates/page.tsx', 1],
    ['app/t/[slug]/(admin)/admin/sales/quotes/[id]/quote-detail-view.tsx', 1],
  ];

  for (const [rel, expectedMin] of minCounts) {
    const src = read(rel);
    const count = countOccurrences(src, '<ResponsiveDataView');
    assert.ok(
      count >= expectedMin,
      `${rel}: esperaba >= ${expectedMin} <ResponsiveDataView>, encontré ${count}`
    );
  }
});

test('UX-09 (5): Clientes, Delivery, KDS, Tesorería, Tasas, Lotes, Facturación y Cotizaciones mantienen contratos UX', () => {
  const customers = read('app/t/[slug]/(admin)/admin/customers/page.tsx');
  assert.match(customers, /href=\{`tel:/);
  assert.match(customers, /https:\/\/wa\.me\//);

  const delivery = read('app/t/[slug]/(admin)/admin/delivery/page.tsx');
  assert.match(delivery, /overflow-x-auto/);
  assert.match(delivery, /min-h-11/);

  const kds = read('app/t/[slug]/(admin)/admin/kds/kds-client.tsx');
  assert.match(kds, /overflow-x-auto/);
  assert.match(kds, /min-h-11/);

  const treasury =
    read('app/t/[slug]/(admin)/admin/treasury/page.tsx') +
    '\n' +
    read('app/t/[slug]/(admin)/admin/treasury/treasury-modals.tsx');
  assert.match(treasury, /TREASURY_STATUS_LABELS/);
  assert.match(treasury, /TREASURY_ACCOUNT_TYPE_LABELS/);
  assert.match(treasury, /TREASURY_ENTRY_TYPE_LABELS/);
  assert.match(treasury, /<label htmlFor="/);
  assert.doesNotMatch(treasury, /border-zinc-700 bg-transparent/);

  const batches = read('app/t/[slug]/(admin)/admin/inventory/batches/batches-tables.tsx');
  assert.match(batches, /BATCH_ORIGIN_LABELS/);
  assert.match(batches, /BATCH_STATUS_LABELS/);

  const productBatches = read('app/t/[slug]/(admin)/admin/inventory/[id]/product-batches-tab.tsx');
  assert.match(productBatches, /BATCH_STATUS_LABELS/);

  const billing = read('app/t/[slug]/(admin)/admin/billing/billing-tables.tsx');
  assert.match(billing, /EDI_STATUS_LABELS/);

  const rates = read('app/t/[slug]/(admin)/admin/rates/page.tsx');
  assert.match(rates, /hidden lg:flex items-center rounded-xl/);

  const quote = read('app/t/[slug]/(admin)/admin/sales/quotes/[id]/quote-detail-view.tsx');
  assert.match(quote, /desktopClassName="print:block"/);
  assert.match(quote, /mobileClassName="print:hidden"/);
});
