import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pickContrast } from '@/lib/tenant/defaults';

const ROOT = path.resolve(import.meta.dirname, '../..');

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

test('UX-10 (1): pickContrast selecciona texto oscuro sobre colores claros (#eab308, #84cc16) y blanco sobre oscuros (#18181b)', () => {
  assert.equal(pickContrast('#eab308'), '#09090b');
  assert.equal(pickContrast('#84cc16'), '#09090b');
  assert.equal(pickContrast('#18181b'), '#ffffff');
});

test('UX-10 (2): TabsList, Settings, Inventario [id]/lista y Traslados cumplen rediseño móvil/desktop', () => {
  const tabs = read('components/ui/tabs.tsx');
  assert.match(tabs, /overflow-x-auto/);
  assert.match(tabs, /max-w-full/);

  const settings = read('app/t/[slug]/(admin)/admin/settings/page.tsx');
  assert.match(settings, /lg:grid-cols-\[240px_1fr\]/);
  assert.match(settings, /<ConfirmDialog/);
  assert.match(settings, /form\.formState\.isDirty/);
  assert.match(settings, /sticky bottom-\[/);
  assert.match(settings, /pickContrast\(/);
  assert.equal(countOccurrences(settings, "form.register('whatsapp_number')"), 1);
  assert.doesNotMatch(settings, /color:\s*'#ffffff'/);

  const invRootDir = path.join(ROOT, 'app/t/[slug]/(admin)/admin/inventory');
  const inventoryList = fs
    .readdirSync(invRootDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx)$/.test(entry.name))
    .map((entry) => fs.readFileSync(path.join(invRootDir, entry.name), 'utf8'))
    .join('\n');
  assert.match(inventoryList, /hidden md:flex/);
  assert.ok(
    countOccurrences(inventoryList, 'handleToggleActive(prod)') >= 2,
    'Tarjetas móviles y tabla desktop deben incluir acción handleToggleActive(prod)'
  );
  assert.match(inventoryList, /\/admin\/inventory\/\$\{prod\.id\}/);

  const inventoryForm = read('app/t/[slug]/(admin)/admin/inventory/[id]/page.tsx');
  assert.match(inventoryForm, /FIELD_TO_TAB/);
  assert.match(inventoryForm, /handleSubmit\(onSubmit,\s*onInvalid\)/);
  assert.match(inventoryForm, /hasTabError\(/);

  const transfers = read('app/t/[slug]/(admin)/admin/transfers/page.tsx');
  assert.match(transfers, /grid-cols-1 sm:flex/);

  const adminLayout = read('app/t/[slug]/(admin)/layout.tsx');
  assert.match(adminLayout, /overflow-x-clip/);
  assert.doesNotMatch(adminLayout, /overflow-x-hidden/);
});

test('UX-11 (3): Skeletons editoriales, cero jerga técnica en UI y copy neutro por vertical', () => {
  const adminLoading = read('app/t/[slug]/(admin)/loading.tsx');
  assert.doesNotMatch(adminLoading, /'use client'|"use client"/);
  assert.match(adminLoading, /aria-busy="true"/);

  for (const rel of [
    'app/t/[slug]/(admin)/admin/inventory/page.tsx',
    'app/t/[slug]/(admin)/admin/inventory/[id]/page.tsx',
    'app/t/[slug]/(admin)/admin/settings/page.tsx',
    'app/t/[slug]/(admin)/admin/staff/staff-manager.tsx',
    'app/t/[slug]/(admin)/admin/cxc/cxc-manager.tsx',
  ]) {
    const src = read(rel);
    assert.match(src, /aria-busy="true"/, `${rel} debe exponer skeleton con aria-busy="true"`);
  }

  const uiFiles = [
    path.join(ROOT, 'app/page.tsx'),
    ...walkTsFiles(path.join(ROOT, 'app/t')),
    ...walkTsFiles(path.join(ROOT, 'components')),
  ];
  const forbiddenJargonRe =
    /(rpc_core_create_order|Cloudflare R2|PostgreSQL|Plugin Capa 2|Moneda Base Canónica)/;
  const jargonOffenders: string[] = [];
  for (const file of uiFiles) {
    if (forbiddenJargonRe.test(fs.readFileSync(file, 'utf8'))) {
      jargonOffenders.push(path.relative(ROOT, file));
    }
  }
  assert.deepEqual(
    jargonOffenders,
    [],
    `Jerga técnica residual encontrada en: ${jargonOffenders.join(', ')}`
  );

  const cxp = walkTsFiles(path.join(ROOT, 'app/t/[slug]/(admin)/admin/cxp'))
    .filter((file) => !file.endsWith(`${path.sep}page.tsx`))
    .map((file) => fs.readFileSync(file, 'utf8'))
    .join('\n');
  assert.doesNotMatch(cxp, /(taller|fabricante|sheraton|fabiana|carpinter)/i);

  const catalog = read('app/t/[slug]/(storefront)/components/storefront-catalog.tsx');
<<<<<<< ours
  assert.match(
    catalog,
    /isFoodServiceActive\s*\?\s*'Menú Digital & Pedidos Directos'\s*:\s*'Catálogo Digital & Pedidos Directos'/
  );
=======
>>>>>>> theirs
  assert.match(catalog, /isFoodServiceActive[\s\S]{0,200}ingredientes/);
});
