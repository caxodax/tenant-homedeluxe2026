import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { hasPermission } from '@/lib/auth/rbac';

const ROOT = path.resolve(import.meta.dirname, '../..');

test('UX-01: las 5 tablas y pestañas de Nómina permiten scroll horizontal sin recorte overflow-hidden directo', () => {
  const payrollDir = path.join(ROOT, 'app/t/[slug]/(admin)/admin/payroll');
  const src = fs
    .readdirSync(payrollDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx)$/.test(entry.name))
    .map((entry) => fs.readFileSync(path.join(payrollDir, entry.name), 'utf8'))
    .join('\n');

  // Barra de pestañas móvil con scroll horizontal sin wrapping
  assert.match(src, /border-b border-stone-200 dark:border-zinc-800 overflow-x-auto flex-nowrap/);
  const tabMatches = src.match(/shrink-0 whitespace-nowrap/g) ?? [];
  assert.equal(tabMatches.length, 4, 'Los 4 botones de pestañas deben evitar wrap en móvil');

  // Ninguna <table> debe quedar directamente bajo overflow-hidden sin wrapper overflow-x-auto
  const tableBlocks = src.match(/overflow-hidden[\s\S]{0,160}<table/g) ?? [];
  assert.equal(tableBlocks.length, 5, 'Deben existir exactamente 5 tablas de Nómina');
  for (const block of tableBlocks) {
    assert.match(block, /overflow-x-auto/, 'Cada tabla debe estar envuelta en overflow-x-auto');
  }
});

test('UX-01: popover de LowStockNotification queda contenido dentro de viewport móvil 375px y respetando permiso inventory', () => {
  const popoverSrc = fs.readFileSync(path.join(ROOT, 'components/admin/low-stock-notification.tsx'), 'utf8');
  assert.match(
    popoverSrc,
    /fixed inset-x-3 top-\[calc\(4rem\+env\(safe-area-inset-top\)\)\] w-auto sm:absolute sm:inset-auto sm:right-0 sm:mt-2 sm:w-96/
  );

  const layoutSrc = fs.readFileSync(path.join(ROOT, 'app/t/[slug]/(admin)/layout.tsx'), 'utf8');
  assert.match(
    layoutSrc,
    /hasPermission\(staff\.role,\s*'inventory',\s*staff\.custom_permissions\)\s*&&\s*\(\s*<LowStockNotification/
  );

  // Verificación RBAC: KITCHEN y CASHIER sin acceso inventory; OWNER/INVENTORY con acceso
  assert.equal(hasPermission('KITCHEN', 'inventory', null), false);
  assert.equal(hasPermission('CASHIER', 'inventory', null), false);
  assert.equal(hasPermission('INVENTORY', 'inventory', null), true);
  assert.equal(hasPermission('OWNER', 'inventory', null), true);
});
