import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  sanitizeDecimalInput,
  parseDecimalForDb,
  sanitizeIntegerInput,
  sanitizePhoneInput,
  sanitizeDocNumberInput,
} from '@/lib/utils/input-sanitizers';
import {
  buildTicketQtyMap,
  calculatePosTaxTotals,
  deriveAvailableCategories,
  filterPosProducts,
  findPosEnterMatch,
  type Product,
} from '@/app/t/[slug]/(pos)/pos/pos-types';

const ROOT = path.resolve(import.meta.dirname, '../..');

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function lineCount(rel: string): number {
  return read(rel).split('\n').length;
}

const SAMPLE_TAXABLE: Product = {
  id: 'p-tax',
  name: 'Aceite de Oliva',
  sku: 'OLI-1',
  price_usd: '10.00',
  current_stock: '20',
  min_stock_alert: '2',
  category_id: 'c1',
  is_tax_exempt: false,
};

const SAMPLE_EXEMPT: Product = {
  id: 'p-ex',
  name: 'Harina de Maíz',
  sku: 'HAR-1',
  price_usd: '5.00',
  current_stock: '30',
  min_stock_alert: '5',
  category_id: 'c1',
  is_tax_exempt: true,
};

test('UX-12 (1): los 5 monolitos raíz no superan 800 líneas y cargan modales con next/dynamic (ssr: false)', () => {
  const roots = [
    'app/t/[slug]/(admin)/admin/cxc/cxc-manager.tsx',
    'app/t/[slug]/(admin)/admin/cxp/cxp-manager.tsx',
    'app/t/[slug]/(admin)/admin/payroll/payroll-manager.tsx',
    'app/t/[slug]/(admin)/admin/inventory/page.tsx',
    'app/t/[slug]/(pos)/pos/page.tsx',
  ];

  for (const rel of roots) {
    const lines = lineCount(rel);
    assert.ok(lines <= 800, `${rel} tiene ${lines} líneas (máximo permitido: 800)`);

    const src = read(rel);
    assert.match(src, /from\s+'next\/dynamic'/, `${rel} debe importar next/dynamic`);
    assert.match(src, /ssr:\s*false/, `${rel} debe diferir modales cliente con ssr: false`);
  }
});

test('UX-12 (2): listas/tarjetas usan React.memo y búsquedas de POS e Inventario usan useDeferredValue', () => {
  const memoizedSubmodules = [
    'app/t/[slug]/(admin)/admin/cxc/cxc-accounts-list.tsx',
    'app/t/[slug]/(admin)/admin/cxp/cxp-tabs-views.tsx',
    'app/t/[slug]/(admin)/admin/payroll/payroll-tabs-views.tsx',
    'app/t/[slug]/(admin)/admin/inventory/inventory-product-list.tsx',
    'app/t/[slug]/(pos)/pos/pos-header.tsx',
    'app/t/[slug]/(pos)/pos/pos-catalog-grid.tsx',
    'app/t/[slug]/(pos)/pos/pos-ticket-panel.tsx',
  ];

  for (const rel of memoizedSubmodules) {
    const src = read(rel);
    assert.match(src, /\bmemo\(/, `${rel} debe memorizar componentes/filas con memo(...)`);
  }

  for (const rel of [
    'app/t/[slug]/(admin)/admin/inventory/page.tsx',
    'app/t/[slug]/(pos)/pos/page.tsx',
  ]) {
    const src = read(rel);
    assert.match(src, /useDeferredValue\(/, `${rel} debe diferir filtrado de búsqueda con useDeferredValue`);
  }
});

test('UX-12 (3): calculatePosTaxTotals respeta Nota de Entrega 0%, Factura IVA gravado/exento, IGTF 3% solo en divisas y prices_include_tax', () => {
  const baseTicket = [
    { product: SAMPLE_TAXABLE, quantity: 1 },
    { product: SAMPLE_EXEMPT, quantity: 2 },
  ];

  const deliveryNote = calculatePosTaxTotals({
    ticket: baseTicket,
    settings: { tax_enabled: true, tax_rate: 16, prices_include_tax: false },
    paymentMethod: 'CASH_USD',
    posDeliveryRate: 2,
    appliedDiscounts: [],
    saleCategory: 'IMMEDIATE',
    cxcDocumentType: 'COMMERCIAL_NOTE',
    posDocType: 'DELIVERY_NOTE',
  });
  assert.equal(deliveryNote.isTaxActive, false);
  assert.equal(deliveryNote.vatAmount, 0);
  assert.equal(deliveryNote.igtfAmount, 0);
  assert.equal(deliveryNote.finalTotal, 22);

  const fiscalCash = calculatePosTaxTotals({
    ticket: [{ product: SAMPLE_TAXABLE, quantity: 1 }],
    settings: { tax_enabled: true, tax_rate: 16, prices_include_tax: false },
    paymentMethod: 'CASH_USD',
    posDeliveryRate: 0,
    appliedDiscounts: [],
    saleCategory: 'IMMEDIATE',
    cxcDocumentType: 'COMMERCIAL_NOTE',
    posDocType: 'INVOICE',
  });
  assert.equal(fiscalCash.isTaxActive, true);
  assert.equal(fiscalCash.vatAmount, 1.6);
  assert.equal(fiscalCash.igtfAmount, 0.35);
  assert.equal(fiscalCash.finalTotal, 11.95);

  const fiscalCard = calculatePosTaxTotals({
    ticket: [{ product: SAMPLE_TAXABLE, quantity: 1 }],
    settings: { tax_enabled: true, tax_rate: 16, prices_include_tax: true },
    paymentMethod: 'CARD',
    posDeliveryRate: 1.5,
    appliedDiscounts: [],
    saleCategory: 'CREDIT_CARTERA',
    cxcDocumentType: 'FISCAL_INVOICE',
    posDocType: 'DELIVERY_NOTE',
  });
  assert.equal(fiscalCard.isTaxActive, true);
  assert.equal(fiscalCard.vatAmount, 1.38);
  assert.equal(fiscalCard.igtfAmount, 0);
  assert.equal(fiscalCard.finalTotal, 11.5);
});

test('UX-12 (4): input-sanitizers compartidos normalizan decimales, enteros, teléfonos y documentos', () => {
  assert.equal(sanitizeDecimalInput('12,34.56', 2), '12.34');
  assert.equal(sanitizeDecimalInput('abc-99,5'), '99.5');
  assert.equal(parseDecimalForDb('42,509'), 42.51);
  assert.equal(parseDecimalForDb('invalido'), 0);
  assert.equal(sanitizeIntegerInput('a1b2c3'), '123');
  assert.equal(sanitizePhoneInput('+58 (412)-123-4567'), '584121234567');
  assert.equal(sanitizeDocNumberInput('V-18.291.029'), '18291029');
});

test('UX-12 (5): benchmark de filtrado POS sobre 1,000 productos mantiene mediana y p95 < 16ms por tecleo', () => {
  const catalog: Product[] = Array.from({ length: 1000 }, (_, i) => ({
    id: `prod-${i}`,
    name: `Producto Catálogo ${i % 2 === 0 ? 'Agua Mineral' : 'Harina'} #${i}`,
    sku: `SKU-${String(i).padStart(4, '0')}`,
    barcode: `7591000${String(i).padStart(5, '0')}`,
    price_usd: (1.5 + (i % 10)).toFixed(2),
    current_stock: '25',
    min_stock_alert: '5',
    category_id: `cat-${i % 12}`,
    category_name: `Categoría ${i % 12}`,
    is_tax_exempt: i % 3 === 0,
  }));

  const ticket = catalog.slice(0, 10).map((product, idx) => ({
    product,
    quantity: idx + 1,
  }));

  const queries = [
    'a', 'ag', 'agu', 'agua', 'agua ', 'agua m', 'agua mi', 'agua min', 'agua mine', 'agua miner',
    'h', 'ha', 'har', 'hari', 'harin', 'harina', 'sku-04', '759100000123', '999', 'inexistente',
  ];

  // Calentamiento JIT
  filterPosProducts(catalog, 'agua', 'ALL');
  buildTicketQtyMap(ticket);
  deriveAvailableCategories([], catalog);

  const timingsMs: number[] = [];
  for (const q of queries) {
    const t0 = performance.now();
    const filtered = filterPosProducts(catalog, q, 'ALL');
    const qtyMap = buildTicketQtyMap(ticket);
    const cats = deriveAvailableCategories([], catalog);
    const elapsed = performance.now() - t0;
    timingsMs.push(elapsed);
    assert.ok(filtered.length >= 0 && qtyMap.size === 10 && cats.length === 12);
  }

  const sorted = [...timingsMs].sort((a, b) => a - b);
  const medianMs = sorted[Math.floor(sorted.length / 2)];
  const p95Ms = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)];

  assert.ok(medianMs < 16, `Mediana ${medianMs.toFixed(2)}ms supera presupuesto de 16ms`);
  assert.ok(p95Ms < 16, `p95 ${p95Ms.toFixed(2)}ms supera presupuesto de 16ms`);

  const barcodeHit = findPosEnterMatch(catalog, '759100000123', 'ALL');
  assert.equal(barcodeHit?.id, 'prod-123');
  const skuHit = findPosEnterMatch(catalog, 'sku-0500', 'ALL');
  assert.equal(skuHit?.id, 'prod-500');
  const uniqueHit = findPosEnterMatch(catalog, 'Harina #777', 'ALL');
  assert.equal(uniqueHit?.id, 'prod-777');
});
