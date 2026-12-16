import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { resolveModalDismissAction } from '@/lib/ui/modal-portal-logic';

const APP_ROOT = path.resolve(import.meta.dirname, '../..');

function read(relPath: string): string {
  return fs.readFileSync(path.join(APP_ROOT, relPath), 'utf8');
}

function lineCount(relPath: string): number {
  return read(relPath).split('\n').length;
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

test('R3-19: resolveModalDismissAction protege formularios con cambios sin guardar (isDirty)', () => {
  assert.equal(resolveModalDismissAction({ hasOnClose: false, isDirty: false }), 'none');
  assert.equal(resolveModalDismissAction({ hasOnClose: false, isDirty: true }), 'none');
  assert.equal(resolveModalDismissAction({ hasOnClose: true, isDirty: false }), 'close');
  assert.equal(resolveModalDismissAction({ hasOnClose: true, isDirty: true }), 'confirm');

  const modalPortal = read('components/ui/modal-portal.tsx');
  assert.match(modalPortal, /resolveModalDismissAction/);
  assert.match(modalPortal, /isDirty\?: boolean/);
  assert.match(modalPortal, /confirmingDiscard/);
  assert.doesNotMatch(modalPortal, /\bconfirm\(/);
  assert.doesNotMatch(modalPortal, /confirm-dialog/);
});

test('R3-18: Modales críticos usan grillas apilables 375px, touch 44px, isDirty y res.json seguro', () => {
  const stackedModalFiles = [
    'app/t/[slug]/(admin)/admin/billing/billing-issue-modal.tsx',
    'app/t/[slug]/(admin)/admin/billing/billing-credit-void-modal.tsx',
    'app/t/[slug]/(admin)/admin/billing/billing-withholding-modal.tsx',
    'components/fiscal/waybill-issue-modal.tsx',
    'app/t/[slug]/(pos)/pos/pos-fiscal-modal.tsx',
    'app/t/[slug]/(admin)/admin/inventory/batches/batch-create-modal.tsx',
    'app/t/[slug]/(admin)/admin/cxp/cxp-modals.tsx',
    'app/t/[slug]/(admin)/admin/cxp/modals/new-supplier-modal.tsx',
    'app/t/[slug]/(admin)/admin/cxp/modals/advance-modal.tsx',
    'app/t/[slug]/(admin)/admin/cxp/modals/compensation-modal.tsx',
    'app/t/[slug]/(admin)/admin/cxp/modals/payment-modal.tsx',
    'app/t/[slug]/(admin)/admin/cxc/cxc-modals.tsx',
    'app/t/[slug]/(admin)/admin/cxc/modals/new-account-modal.tsx',
    'app/t/[slug]/(admin)/admin/cxc/modals/payment-modal.tsx',
    'app/t/[slug]/(admin)/admin/appointments/appointments-modals.tsx',
  ];

  for (const rel of stackedModalFiles) {
    const src = read(rel);
    assert.match(src, /min-h-11/, `Falta min-h-11 en ${rel}`);
    assert.doesNotMatch(
      src,
      /\bgrid grid-cols-[234]\b/,
      `Grilla multi-columna sin prefijo sm: en ${rel}`
    );
  }

  const dirtyModalFiles = [
    'app/t/[slug]/(admin)/admin/billing/billing-issue-modal.tsx',
    'app/t/[slug]/(admin)/admin/billing/billing-credit-void-modal.tsx',
    'app/t/[slug]/(admin)/admin/billing/billing-withholding-modal.tsx',
    'components/fiscal/waybill-issue-modal.tsx',
    'app/t/[slug]/(admin)/admin/inventory/batches/batch-create-modal.tsx',
    'app/t/[slug]/(admin)/admin/cxp/cxp-modals.tsx',
    'app/t/[slug]/(admin)/admin/cxp/modals/new-supplier-modal.tsx',
    'app/t/[slug]/(admin)/admin/cxp/modals/advance-modal.tsx',
    'app/t/[slug]/(admin)/admin/cxp/modals/compensation-modal.tsx',
    'app/t/[slug]/(admin)/admin/cxp/modals/payment-modal.tsx',
    'app/t/[slug]/(admin)/admin/cxc/modals/new-account-modal.tsx',
    'app/t/[slug]/(admin)/admin/cxc/modals/payment-modal.tsx',
    'app/t/[slug]/(admin)/admin/appointments/appointments-modals.tsx',
    'app/t/[slug]/(admin)/admin/food-service/food-service-pay-modal.tsx',
  ];

  for (const rel of dirtyModalFiles) {
    assert.match(read(rel), /isDirty=\{/, `Falta prop isDirty en ModalPortal de ${rel}`);
  }
});

test('R3-19: Eliminación de errores silenciosos, spinner infinito y UI Reintentar sin pasar 800 líneas', () => {
  const cxcModal = read('app/t/[slug]/(admin)/admin/cxc/cxc-modals.tsx');
  assert.match(cxcModal, /loadError/);
  assert.match(cxcModal, /!res\.ok \|\| !resData\.success/);
  assert.match(cxcModal, /Reintentar/);
  assert.match(cxcModal, /Custodia Física del Producto/);
  assert.match(cxcModal, /Confirmar Cancelación y Devolver Stock/);

  const errorRetryScreens = [
    'app/t/[slug]/(admin)/admin/cxc/cxc-manager.tsx',
    'app/t/[slug]/(admin)/admin/cxp/cxp-manager.tsx',
    'app/t/[slug]/(admin)/admin/food-service/page.tsx',
    'app/t/[slug]/(admin)/admin/food-service/food-service-86-tab.tsx',
    'app/t/[slug]/(admin)/admin/inventory/[id]/page.tsx',
    'app/t/[slug]/(admin)/admin/orders/[id]/page.tsx',
    'app/t/[slug]/(admin)/admin/orders/[id]/order-control-sidebar.tsx',
    'components/admin/low-stock-notification.tsx',
  ];

  for (const rel of errorRetryScreens) {
    const src = read(rel);
    assert.match(src, /Reintentar/, `Falta botón Reintentar en ${rel}`);
    assert.match(src, /toast\.error\(/, `Falta toast.error en ${rel}`);
  }

  assert.match(read('app/t/[slug]/(admin)/admin/cxp/modals/payment-modal.tsx'), /if \(withholdingConcepts !== undefined\) return;/);
  assert.match(read('app/t/[slug]/(admin)/admin/cxc/modals/payment-modal.tsx'), /if \(receiptSuccess\) onSuccess\(\)/);

  const lineCappedFiles = [
    'app/t/[slug]/(admin)/admin/orders/[id]/page.tsx',
    'app/t/[slug]/(admin)/admin/cxp/cxp-manager.tsx',
    'app/t/[slug]/(admin)/admin/cxc/cxc-manager.tsx',
    'app/t/[slug]/(admin)/admin/cxc/cxc-modals.tsx',
    'app/t/[slug]/(admin)/admin/cxp/cxp-modals.tsx',
    'app/t/[slug]/(admin)/admin/food-service/page.tsx',
  ];
  for (const rel of lineCappedFiles) {
    assert.ok(lineCount(rel) <= 800, `${rel} excede 800 líneas (${lineCount(rel)})`);
  }
});

test('R3-20: Tabs 44px, switches 44px, cero max-h-[*vh] en JSX y fix CommandPalette / Delivery / POS', () => {
  const tabs = read('components/ui/tabs.tsx');
  assert.match(tabs, /min-h-11/);
  assert.match(tabs, /overflow-x-auto/);
  assert.match(tabs, /max-w-full/);

  for (const swFile of [
    'app/t/[slug]/(admin)/admin/settings/discounts-tab.tsx',
    'app/t/[slug]/(admin)/admin/settings/plugins-manager.tsx',
    'components/fiscal/billing-policy-card.tsx',
  ]) {
    assert.match(read(swFile), /role="switch"[\s\S]*min-w-11 min-h-11|min-w-11 min-h-11[\s\S]*role="switch"/, `Switch < 44px en ${swFile}`);
  }

  const palette = read('app/t/[slug]/(admin)/components/admin-command-palette.tsx');
  assert.match(palette, /<ModalPortal[\s\S]*mobileSheet=\{false\}/);
  assert.match(palette, /my-0 sm:my-auto/);
  assert.match(palette, /max-h-\[60dvh\]/);
  assert.match(palette, /min-w-11 min-h-11/);

  const delivery = read('app/t/[slug]/(admin)/admin/delivery/page.tsx');
  assert.match(delivery, /overflow-x-auto/);
  assert.match(delivery, /min-h-11/);
  assert.doesNotMatch(delivery, /p-4 sm:p-6 md:p-8 max-w-7xl mx-auto space-y-6/);

  const allTsx = [...walkTsxFiles('app'), ...walkTsxFiles('components')];
  for (const absPath of allTsx) {
    const src = fs.readFileSync(absPath, 'utf8');
    const rel = path.relative(APP_ROOT, absPath);
    assert.doesNotMatch(src, /max-h-\[[^\]]*\dvh\]/, `Todavía queda max-h-[*vh] sin dvh en ${rel}`);
  }

  const batchModal = read('app/t/[slug]/(admin)/admin/inventory/batches/batch-create-modal.tsx');
  assert.match(batchModal, /htmlFor=/);
  assert.match(batchModal, /inputMode="decimal"/);
});
