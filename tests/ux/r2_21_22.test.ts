import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';
import {
  buildNextUrlWithParams,
  parseEnumParam,
  parsePositiveIntParam,
} from '@/lib/ui/use-url-query-state';

const APP_ROOT = path.resolve(import.meta.dirname, '../..');

function read(relPath: string): string {
  return fs.readFileSync(path.join(APP_ROOT, relPath), 'utf8');
}

function walkTsxFiles(dirRel: string, out: string[] = []): string[] {
  const fullDir = path.join(APP_ROOT, dirRel);
  for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
    const abs = path.join(fullDir, entry.name);
    if (entry.isDirectory()) {
      walkTsxFiles(path.join(dirRel, entry.name), out);
    } else if (entry.name.endsWith('.tsx')) {
      out.push(abs);
    }
  }
  return out;
}

test('R2-21: 375px layout, responsive grids, min-h-11 touch targets y ConfirmDialog', () => {
  const quotesManager = read('app/t/[slug]/(admin)/admin/sales/quotes/quotes-manager.tsx');
  assert.match(quotesManager, /flex flex-wrap items-center gap-1\.5 pt-2\.5/);
  assert.match(quotesManager, /min-h-11 sm:min-h-8/);

  const quoteDetail = read('app/t/[slug]/(admin)/admin/sales/quotes/[id]/quote-detail-view.tsx');
  assert.match(quoteDetail, /<span>Convertir a Pedido<\/span>/);
  assert.doesNotMatch(quoteDetail, /flex-nowrap shrink-0/);

  const dispatchBoard = read('components/admin/delivery/dispatch-board.tsx');
  assert.match(dispatchBoard, /role="tablist" aria-label="Columnas de despacho"/);
  assert.match(dispatchBoard, /mobileCol === 'PENDING' \? 'flex' : 'hidden'/);
  assert.doesNotMatch(dispatchBoard, /setLoading\(true\)/);

  const apptSettings = read('app/t/[slug]/(admin)/admin/appointments/settings/appointments-settings.tsx');
  assert.match(apptSettings, /<ConfirmDialog/);
  assert.doesNotMatch(apptSettings, /onClick=\{\(\)\s*=>\s*deleteEntity\(/);
  assert.match(apptSettings, /grid-cols-1 sm:grid-cols-2/);
  assert.match(apptSettings, /grid-cols-1 sm:grid-cols-4/);

  const billingSettings = read('app/t/[slug]/(admin)/admin/billing/billing-settings-tab.tsx');
  assert.match(billingSettings, /grid-cols-1 sm:grid-cols-3/);
  assert.match(billingSettings, /<label className="block">/);
  assert.doesNotMatch(billingSettings, /"grid grid-cols-3/);

  const printDrawer = read('app/t/[slug]/(admin)/admin/billing/billing-print-drawer.tsx');
  assert.match(printDrawer, /overflow-x-auto/);
  assert.match(printDrawer, /aria-label="Cerrar vista de impresión"/);

  const bulkModals = read('app/t/[slug]/(admin)/admin/inventory/inventory-bulk-modals.tsx');
  assert.match(bulkModals, /overflow-x-auto/);
  assert.match(bulkModals, /aria-label="Cerrar previsualización de importación"/);

  const bookingPortal = read('app/t/[slug]/(storefront)/book/public-booking-portal.tsx');
  assert.match(bookingPortal, /grid-cols-2 sm:grid-cols-4 md:grid-cols-6/);
  assert.doesNotMatch(bookingPortal, /\bxs:/);

  const posModal = read('app/t/[slug]/(pos)/pos/pos-checkout-modal.tsx');
  assert.match(posModal, /grid-cols-1 sm:grid-cols-3/);
  assert.match(posModal, /min-h-11/);

  const foodService = [
    read('app/t/[slug]/(admin)/admin/food-service/page.tsx'),
    read('app/t/[slug]/(admin)/admin/food-service/food-service-pay-modal.tsx'),
  ].join('\n');
  assert.match(foodService, /grid-cols-1 sm:grid-cols-3/);
  assert.match(foodService, /aria-label="Incluir propina voluntaria"/);

  const adminDash = read('app/t/[slug]/(admin)/admin/page.tsx');
  assert.doesNotMatch(adminDash, /canSelectStore/);
  assert.doesNotMatch(adminDash, /Todas las sedes/);

  const apptCatalogApi = read('app/api/admin/[slug]/appointments/catalog/route.ts');
  assert.doesNotMatch(apptCatalogApi, /direction\s*=\s*'SALE'/);
  assert.match(apptCatalogApi, /code AS series_code/);
});

test('R2-21: Skeletons con aria-busy="true", copy neutral entre rubros y sticky barra ajustada', () => {
  for (const rel of [
    'app/t/[slug]/(admin)/admin/rates/page.tsx',
    'app/t/[slug]/(admin)/admin/treasury/page.tsx',
    'app/t/[slug]/(admin)/admin/billing/page.tsx',
    'app/t/[slug]/(admin)/admin/inventory/batches/page.tsx',
  ]) {
    const src = read(rel);
    assert.match(src, /aria-busy="true"/, `${rel} debe tener skeleton con aria-busy="true"`);
  }

  const batches = read('app/t/[slug]/(admin)/admin/inventory/batches/page.tsx');
  assert.doesNotMatch(batches, /Fase 22/i);

  const cxcMgr = read('app/t/[slug]/(admin)/admin/cxc/cxc-manager.tsx');
  assert.match(cxcMgr, />apartados</);
  assert.doesNotMatch(cxcMgr, />muebles</);
  assert.match(cxcMgr, /activeTab === 'OVERDUE' \? 'text-white' : 'text-rose-500'/);

  const cxpModals = read('app/t/[slug]/(admin)/admin/cxp/cxp-modals.tsx');
  assert.match(cxpModals, /Productos \/ Ítems a Ingresar al Kardex/);
  assert.doesNotMatch(cxpModals, /Productos \/ Muebles/);

  const cxcModals = read('app/t/[slug]/(admin)/admin/cxc/cxc-modals.tsx');
  assert.match(cxcModals, /Custodia Física del Producto/);
  assert.match(cxcModals, /Confirmar Cancelación y Devolver Stock/);
  assert.doesNotMatch(cxcModals, /David Torrealba|Muebles El Roble|Devolver Mueble/);

  const settingsPage = read('app/t/[slug]/(admin)/admin/settings/page.tsx');
  assert.match(settingsPage, /sticky bottom-\[calc\(4\.5rem\+env\(safe-area-inset-bottom\)\)\] md:bottom-4/);
});

test('R2-21 AST A11y: cero botones solo-icono ni role="switch" sin aria-label en app/t y components', () => {
  const files = [...walkTsxFiles('app/t'), ...walkTsxFiles('components')];
  const offenders: string[] = [];

  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

    const hasVisibleText = (node: ts.Node): boolean => {
      if (ts.isJsxText(node)) return node.text.trim().length > 0;
      if (ts.isJsxFragment(node)) return node.children.some(hasVisibleText);
      if (ts.isJsxExpression(node)) {
        if (!node.expression) return false;
        const expr = node.expression;
        if (ts.isConditionalExpression(expr)) {
          const raw = src.slice(expr.pos, expr.end);
          return !(
            /\b(Icon|Spinner)\b/.test(raw) &&
            !/['"`A-Za-z]{3,}/.test(raw.replace(/className|<[^>]+>/g, ''))
          );
        }
        if (ts.isJsxElement(expr) || ts.isJsxSelfClosingElement(expr)) return hasVisibleText(expr);
        if (ts.isBinaryExpression(expr)) return hasVisibleText(expr.right);
        const raw = src.slice(expr.pos, expr.end);
        if (/\.icon\b/.test(raw)) return false;
        return true;
      }
      if (ts.isJsxSelfClosingElement(node)) return false;
      if (ts.isJsxElement(node)) {
        const tag = node.openingElement.tagName.getText(sf);
        if (tag === 'svg') return false;
        if (node.children.length === 0) return false;
        return node.children.some(hasVisibleText);
      }
      return false;
    };

    const hasAttr = (attrs: ts.JsxAttributes, name: string) =>
      attrs.properties.some(
        (p): p is ts.JsxAttribute =>
          ts.isJsxAttribute(p) && ts.isIdentifier(p.name) && p.name.text === name
      );

    const getAttrVal = (attrs: ts.JsxAttributes, name: string) => {
      const a = attrs.properties.find(
        (p): p is ts.JsxAttribute =>
          ts.isJsxAttribute(p) && ts.isIdentifier(p.name) && p.name.text === name
      );
      if (!a || !a.initializer) return '';
      if (ts.isStringLiteral(a.initializer)) return a.initializer.text;
      return src.slice(a.initializer.pos, a.initializer.end);
    };

    const visit = (n: ts.Node) => {
      if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) {
        const op = ts.isJsxElement(n) ? n.openingElement : n;
        const tag = op.tagName.getText(sf);
        if (tag === 'button' || tag === 'Button') {
          const role = getAttrVal(op.attributes, 'role');
          const hasLabel =
            hasAttr(op.attributes, 'aria-label') || hasAttr(op.attributes, 'aria-labelledby');
          if (role === 'switch' && !hasLabel) {
            const ln = sf.getLineAndCharacterOfPosition(op.getStart(sf)).line + 1;
            offenders.push(`${path.relative(APP_ROOT, file)}:${ln} [switch]`);
          } else if (ts.isJsxElement(n) && !hasLabel && !n.children.some(hasVisibleText)) {
            const ln = sf.getLineAndCharacterOfPosition(op.getStart(sf)).line + 1;
            offenders.push(`${path.relative(APP_ROOT, file)}:${ln} [icon-button]`);
          } else if (ts.isJsxSelfClosingElement(n) && !hasLabel) {
            const ln = sf.getLineAndCharacterOfPosition(op.getStart(sf)).line + 1;
            offenders.push(`${path.relative(APP_ROOT, file)}:${ln} [self-closing-button]`);
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }

  assert.deepEqual(offenders, []);
});

test('R2-22 Unit: parsePositiveIntParam, parseEnumParam y buildNextUrlWithParams preservan query params', () => {
  assert.equal(parsePositiveIntParam('3', 1), 3);
  assert.equal(parsePositiveIntParam('0', 1), 1);
  assert.equal(parsePositiveIntParam('-4', 1), 1);
  assert.equal(parsePositiveIntParam('abc', 1), 1);
  assert.equal(parsePositiveIntParam(null, 2), 2);

  const tabs = ['BILLS', 'ADVANCES', 'SUPPLIERS'] as const;
  assert.equal(parseEnumParam('ADVANCES', tabs, 'BILLS'), 'ADVANCES');
  assert.equal(parseEnumParam('INVALID', tabs, 'BILLS'), 'BILLS');
  assert.equal(parseEnumParam(null, tabs, 'BILLS'), 'BILLS');

  assert.equal(
    buildNextUrlWithParams(
      '/t/demo/admin/orders',
      '?store_id=st-1&page=1',
      { status: 'ALL', payment: 'VERIFIED', q: '', page: 2 },
      { status: 'ALL', payment: 'ALL', q: '', page: 1 }
    ),
    '/t/demo/admin/orders?store_id=st-1&page=2&payment=VERIFIED'
  );

  assert.equal(
    buildNextUrlWithParams(
      '/t/demo/admin/orders',
      '?status=CONFIRMED&page=2',
      { status: 'ALL', page: 1 },
      { status: 'ALL', page: 1 }
    ),
    '/t/demo/admin/orders'
  );

  assert.equal(
    buildNextUrlWithParams(
      '/t/demo/admin/appointments',
      '',
      { status: 'ALL', date: 'all', q: '' },
      { status: 'ALL', date: '2026-12-14', q: '' }
    ),
    '/t/demo/admin/appointments?date=all'
  );
});

test('R2-22 Contratos: 8 módulos con useSearchParams, useUrlQuerySync, Suspense, guard debounce y <=800 líneas', () => {
  const clientModules = [
    { rel: 'app/t/[slug]/(admin)/admin/orders/page.tsx', guard: /trimmed === debouncedSearch/ },
    { rel: 'app/t/[slug]/(admin)/admin/inventory/page.tsx', guard: null },
    { rel: 'app/t/[slug]/(admin)/admin/payroll/payroll-manager.tsx', guard: null },
    { rel: 'app/t/[slug]/(admin)/admin/cxc/cxc-manager.tsx', guard: /trimmed === debouncedSearch/ },
    { rel: 'app/t/[slug]/(admin)/admin/cxp/cxp-manager.tsx', guard: /trimmed === debouncedSearch/ },
    { rel: 'app/t/[slug]/(admin)/admin/sales/quotes/quotes-manager.tsx', guard: /trimmed === debouncedSearch/ },
    { rel: 'app/t/[slug]/(admin)/admin/appointments/appointments-console.tsx', guard: /trimmed === debouncedSearchQ/ },
    { rel: 'app/t/[slug]/(admin)/admin/billing/page.tsx', guard: /trimmed === debouncedSearch/ },
  ];

  for (const mod of clientModules) {
    const src = read(mod.rel);
    assert.match(src, /useSearchParams\(/, `${mod.rel} debe usar useSearchParams`);
    assert.match(src, /useUrlQuerySync\(/, `${mod.rel} debe usar useUrlQuerySync`);
    if (mod.guard) {
      assert.match(src, mod.guard, `${mod.rel} debe proteger page al montar con guard debounce`);
    }
  }

  for (const pageWithSuspense of [
    'app/t/[slug]/(admin)/admin/orders/page.tsx',
    'app/t/[slug]/(admin)/admin/inventory/page.tsx',
    'app/t/[slug]/(admin)/admin/billing/page.tsx',
    'app/t/[slug]/(admin)/admin/payroll/page.tsx',
    'app/t/[slug]/(admin)/admin/cxc/page.tsx',
    'app/t/[slug]/(admin)/admin/cxp/page.tsx',
    'app/t/[slug]/(admin)/admin/sales/quotes/page.tsx',
    'app/t/[slug]/(admin)/admin/appointments/page.tsx',
  ]) {
    const src = read(pageWithSuspense);
    assert.match(src, /<Suspense fallback=\{null\}>/, `${pageWithSuspense} debe envolver en <Suspense>`);
  }

  const lineCapped = [
    'app/t/[slug]/(admin)/admin/inventory/page.tsx',
    'app/t/[slug]/(admin)/admin/payroll/payroll-manager.tsx',
    'app/t/[slug]/(admin)/admin/cxc/cxc-manager.tsx',
    'app/t/[slug]/(admin)/admin/cxp/cxp-manager.tsx',
    'app/t/[slug]/(pos)/pos/page.tsx',
  ];
  for (const rel of lineCapped) {
    const lines = read(rel).split('\n').length;
    assert.ok(lines <= 800, `${rel} excede 800 líneas (${lines})`);
  }
});
