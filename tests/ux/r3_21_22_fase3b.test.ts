import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  paginateRows,
  sortRows,
  toggleAllRowIds,
  toggleRowId,
  toggleSort,
} from '@/lib/ui/table-helpers';
import { getCurrencySymbol } from '@/lib/utils';

const ROOT = path.resolve(import.meta.dirname, '../..');

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function walkTsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsxFiles(full));
    else if (entry.name.endsWith('.tsx')) out.push(full);
  }
  return out.sort();
}

test('R3-22 Unit: toggleSort, sortRows, paginateRows, toggleRowId y toggleAllRowIds', () => {
  type Row = { id: string; name: string | null; amount: number | null };

  // toggleSort: null -> asc -> desc -> null; cambio de columna reinicia a asc
  let sort = toggleSort<'name' | 'amount'>(null, 'name');
  assert.deepEqual(sort, { key: 'name', dir: 'asc' });
  sort = toggleSort(sort, 'name');
  assert.deepEqual(sort, { key: 'name', dir: 'desc' });
  sort = toggleSort(sort, 'name');
  assert.equal(sort, null);
  sort = toggleSort({ key: 'name', dir: 'desc' }, 'amount');
  assert.deepEqual(sort, { key: 'amount', dir: 'asc' });

  // sortRows: inmutable, orden numérico, locale español y nulos siempre al final
  const rows: Row[] = [
    { id: '1', name: 'Zapato', amount: 30 },
    { id: '2', name: null, amount: null },
    { id: '3', name: 'Árbol', amount: 10 },
    { id: '4', name: 'Bolso', amount: 20 },
  ];
  const getters: Partial<Record<'name' | 'amount', (r: Row) => string | number | null | undefined>> = {
    name: (r) => r.name,
    amount: (r) => r.amount,
  };
  const snapshot = rows.map((r) => r.id);
  const byAmountDesc = sortRows<Row, 'name' | 'amount'>(
    rows,
    { key: 'amount', dir: 'desc' },
    getters
  );
  assert.deepEqual(rows.map((r) => r.id), snapshot);
  assert.deepEqual(
    byAmountDesc.map((r) => r.id),
    ['1', '4', '3', '2']
  );

  const byNameAsc = sortRows<Row, 'name' | 'amount'>(
    rows,
    { key: 'name', dir: 'asc' },
    getters
  );
  assert.deepEqual(
    byNameAsc.map((r) => r.id),
    ['3', '4', '1', '2']
  );

  // paginateRows: recorte y clamp seguro de safePage
  const emptyPage = paginateRows([] as Row[], 4, 15);
  assert.deepEqual(emptyPage, { items: [], safePage: 1, totalPages: 1 });

  const paged = paginateRows(byAmountDesc, 99, 2);
  assert.equal(paged.totalPages, 2);
  assert.equal(paged.safePage, 2);
  assert.deepEqual(
    paged.items.map((r) => r.id),
    ['3', '2']
  );

  // toggleRowId & toggleAllRowIds conservan selecciones de otras páginas
  const s1 = toggleRowId(new Set(['99']), '1');
  assert.deepEqual([...s1].sort(), ['1', '99']);
  const s2 = toggleRowId(s1, '1');
  assert.deepEqual([...s2], ['99']);

  const allSelected = toggleAllRowIds(new Set(['99']), ['1', '3']);
  assert.deepEqual([...allSelected].sort(), ['1', '3', '99']);
  const deselectedVisible = toggleAllRowIds(allSelected, ['1', '3']);
  assert.deepEqual([...deselectedVisible], ['99']);
});

test('R3-21 Unit: getCurrencySymbol soporta USD, EUR, VES/BS, PEN, GBP, BRL y fallback', () => {
  assert.equal(getCurrencySymbol('USD'), '$');
  assert.equal(getCurrencySymbol('EUR'), '€');
  assert.equal(getCurrencySymbol('VES'), 'Bs.');
  assert.equal(getCurrencySymbol('bs.'), 'Bs.');
  assert.equal(getCurrencySymbol('PEN'), 'S/');
  assert.equal(getCurrencySymbol('GBP'), '£');
  assert.equal(getCurrencySymbol('BRL'), 'R$');
  assert.equal(getCurrencySymbol('COP'), '$');
  assert.equal(getCurrencySymbol(), '$');
});

test('R3-21 Contratos: multimoneda en UI, breadcrumbs clickeables, deep-link alertas, dark: CxP y URL state en 11 módulos', () => {
  // 1. Moneda dinámica cableada en recibos, CxC, CxP, Nómina y POS
  for (const rel of [
    'app/t/[slug]/(admin)/admin/orders/page.tsx',
    'app/t/[slug]/(admin)/admin/cxc/cxc-accounts-list.tsx',
    'app/t/[slug]/(admin)/admin/cxp/modals/payment-modal.tsx',
    'app/t/[slug]/(admin)/admin/payroll/payroll-tabs-views.tsx',
    'app/t/[slug]/(pos)/pos/pos-completed-sale-modal.tsx',
  ]) {
    assert.match(read(rel), /getCurrencySymbol\(/, `${rel} debe usar getCurrencySymbol()`);
  }
  assert.match(
    read('app/t/[slug]/(admin)/admin/cxp/cxp-tabs-views.tsx'),
    /Total \(\{currencySymbol\}\)/
  );
  assert.match(
    read('app/t/[slug]/(pos)/pos/pos-checkout-credit-section.tsx'),
    /currencySymbol:\s*string/
  );

  // 2. Navegación, breadcrumbs clickeables y deep-link directo de alerta bajo stock
  const headerTitle = read('app/t/[slug]/(admin)/components/admin-header-title.tsx');
  assert.match(headerTitle, /<Link[\s\S]{0,120}href=\{basePath\}/);
  assert.match(
    read('components/admin/low-stock-notification.tsx'),
    /href=\{`\/t\/\$\{slug\}\/admin\/inventory\/\$\{prod\.id\}(?:\?tab=inventory)?`\}/
  );

  // 3. Contraste dark: en modales CxP
  assert.match(read('app/t/[slug]/(admin)/admin/cxp/cxp-modals.tsx'), /dark:text-white/);

  // 4. Persistencia de filtros en URL + Suspense en los 11 módulos restantes
  const urlModules: Array<[clientRel: string, suspenseRel?: string]> = [
    ['app/t/[slug]/(admin)/admin/delivery/page.tsx'],
    ['components/admin/delivery/dispatches-manager.tsx', 'app/t/[slug]/(admin)/admin/delivery/page.tsx'],
    ['app/t/[slug]/(admin)/admin/food-service/page.tsx'],
    ['app/t/[slug]/(admin)/admin/food-service/food-service-86-tab.tsx', 'app/t/[slug]/(admin)/admin/food-service/page.tsx'],
    ['app/t/[slug]/(admin)/admin/inventory/batches/page.tsx'],
    ['app/t/[slug]/(admin)/admin/kds/kds-client.tsx', 'app/t/[slug]/(admin)/admin/kds/page.tsx'],
    ['app/t/[slug]/(admin)/admin/pos/shifts-history-table.tsx', 'app/t/[slug]/(admin)/admin/pos/page.tsx'],
    ['app/t/[slug]/(admin)/admin/treasury/page.tsx'],
    ['app/t/[slug]/(admin)/admin/staff/staff-manager.tsx', 'app/t/[slug]/(admin)/admin/staff/page.tsx'],
    ['app/t/[slug]/(admin)/admin/categories/CategoriesClientView.tsx', 'app/t/[slug]/(admin)/admin/categories/page.tsx'],
    ['app/t/[slug]/(admin)/admin/appointments/settings/appointments-settings.tsx', 'app/t/[slug]/(admin)/admin/appointments/settings/page.tsx'],
    ['app/t/[slug]/(admin)/admin/rates/page.tsx'],
  ];

  for (const [clientRel, suspenseRel] of urlModules) {
    const src = read(clientRel);
    assert.match(src, /useSearchParams\(/, `${clientRel} debe leer useSearchParams()`);
    assert.match(src, /useUrlQuerySync\(/, `${clientRel} debe sincronizar URL con useUrlQuerySync()`);
    const susSrc = read(suspenseRel ?? clientRel);
    assert.match(susSrc, /<Suspense\b/, `${suspenseRel ?? clientRel} debe envolver en <Suspense>`);
  }
});

test('R3-22 Contratos: Power Tables en 9 vistas core y ningún .tsx en app/ ni components/ supera 800 líneas', () => {
  for (const rel of [
    'app/t/[slug]/(admin)/admin/orders/orders-table.tsx',
    'app/t/[slug]/(admin)/admin/inventory/inventory-product-list.tsx',
    'app/t/[slug]/(admin)/admin/cxc/cxc-accounts-list.tsx',
    'app/t/[slug]/(admin)/admin/cxp/cxp-tabs-views.tsx',
    'app/t/[slug]/(admin)/admin/billing/billing-tables.tsx',
    'app/t/[slug]/(admin)/admin/inventory/batches/batches-tables.tsx',
    'app/t/[slug]/(admin)/admin/payroll/payroll-tabs-views.tsx',
    'app/t/[slug]/(admin)/admin/treasury/page.tsx',
    'components/admin/delivery/drivers-manager.tsx',
  ]) {
    assert.match(read(rel), /TableSortHeader/, `${rel} debe usar TableSortHeader`);
  }

  for (const rel of [
    'app/t/[slug]/(admin)/admin/orders/page.tsx',
    'app/t/[slug]/(admin)/admin/inventory/inventory-product-list.tsx',
    'app/t/[slug]/(admin)/admin/cxc/cxc-accounts-list.tsx',
    'app/t/[slug]/(admin)/admin/cxp/cxp-tabs-views.tsx',
    'app/t/[slug]/(admin)/admin/billing/billing-tables.tsx',
    'app/t/[slug]/(admin)/admin/inventory/batches/batches-tables.tsx',
    'app/t/[slug]/(admin)/admin/payroll/payroll-tabs-views.tsx',
    'app/t/[slug]/(admin)/admin/treasury/page.tsx',
    'components/admin/delivery/drivers-manager.tsx',
  ]) {
    assert.match(read(rel), /TableSelectionBar/, `${rel} debe usar TableSelectionBar`);
  }

  for (const rel of [
    'app/t/[slug]/(admin)/admin/orders/page.tsx',
    'app/t/[slug]/(admin)/admin/inventory/inventory-catalog-controls.tsx',
    'app/t/[slug]/(admin)/admin/cxc/cxc-accounts-list.tsx',
    'app/t/[slug]/(admin)/admin/cxp/cxp-tabs-views.tsx',
    'app/t/[slug]/(admin)/admin/billing/billing-tables.tsx',
    'app/t/[slug]/(admin)/admin/inventory/batches/batches-tables.tsx',
    'app/t/[slug]/(admin)/admin/payroll/payroll-tabs-views.tsx',
    'app/t/[slug]/(admin)/admin/treasury/page.tsx',
    'components/admin/delivery/drivers-manager.tsx',
  ]) {
    assert.match(read(rel), /TablePaginationBar/, `${rel} debe usar TablePaginationBar`);
  }

  const allTsx = [
    ...walkTsxFiles(path.join(ROOT, 'app')),
    ...walkTsxFiles(path.join(ROOT, 'components')),
  ];
  const offenders = allTsx
    .map((file) => ({
      rel: path.relative(ROOT, file),
      lines: fs.readFileSync(file, 'utf8').split('\n').length,
    }))
    .filter((entry) => entry.lines > 800);

  assert.deepEqual(offenders, []);
});
