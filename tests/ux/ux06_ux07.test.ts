import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createBodyScrollLockManager,
  createModalStack,
  FOCUSABLE_SELECTOR,
  resolveFocusTrapEdge,
} from '@/lib/ui/modal-portal-logic';

const ROOT = path.resolve(import.meta.dirname, '../..');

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

const ALL_UI_FILES = [
  ...walkTsFiles(path.join(ROOT, 'app')),
  ...walkTsFiles(path.join(ROOT, 'components')),
];

test('UX-06 (1): cero tokens Tailwind/shadcn indefinidos en app/ y components/', () => {
  const forbiddenTokenRe =
    /(text-muted-foreground|border-border\/|hover:text-destructive|text-destructive|bg-destructive|bg-muted|text-primary\b|bg-primary\b|border-input|focus:bg-accent|ring-offset-background)/;

  const offenders: string[] = [];
  for (const file of ALL_UI_FILES) {
    const src = fs.readFileSync(file, 'utf8');
    if (forbiddenTokenRe.test(src)) {
      offenders.push(path.relative(ROOT, file));
    }
  }

  assert.deepEqual(offenders, [], `Tokens indefinidos encontrados en: ${offenders.join(', ')}`);
});

test('UX-06 (2): fundación táctil (>=16px móvil, targets >=44px, z-[120] sobre ModalPortal y anti-zoom CSS)', () => {
  const inputSrc = fs.readFileSync(path.join(ROOT, 'components/ui/input.tsx'), 'utf8');
  assert.match(inputSrc, /\bh-11 sm:h-10\b/);
  assert.match(inputSrc, /\btext-base sm:text-sm\b/);

  const selectSrc = fs.readFileSync(path.join(ROOT, 'components/ui/select.tsx'), 'utf8');
  assert.match(selectSrc, /\bh-11 sm:h-10\b/);
  assert.match(selectSrc, /\btext-base sm:text-sm\b/);
  assert.match(selectSrc, /\bz-\[120\]/);
  assert.equal(/\bz-50\b/.test(selectSrc), false);

  const textareaSrc = fs.readFileSync(path.join(ROOT, 'components/ui/textarea.tsx'), 'utf8');
  assert.match(textareaSrc, /\btext-base sm:text-sm\b/);
  assert.equal(/export interface TextareaProps\b/.test(textareaSrc), false);

  const buttonSrc = fs.readFileSync(path.join(ROOT, 'components/ui/button.tsx'), 'utf8');
  assert.match(buttonSrc, /default:\s*"h-11 sm:h-10\b/);
  assert.match(buttonSrc, /sm:\s*"h-11 sm:h-8\b/);
  assert.match(buttonSrc, /lg:\s*"h-11\b/);
  assert.match(buttonSrc, /icon:\s*"h-11 w-11 sm:h-8 sm:w-8\b/);

  const dropdownSrc = fs.readFileSync(path.join(ROOT, 'components/ui/dropdown-menu.tsx'), 'utf8');
  assert.equal((dropdownSrc.match(/z-\[120\]/g) ?? []).length, 2);
  assert.equal(/\bz-50\b/.test(dropdownSrc), false);

  const comboboxSrc = fs.readFileSync(path.join(ROOT, 'components/admin/category-combobox.tsx'), 'utf8');
  assert.match(comboboxSrc, /\bh-11 sm:h-10\b/);
  assert.match(comboboxSrc, /\btext-base sm:text-sm\b/);
  assert.match(comboboxSrc, /\bz-\[120\]/);

  const cssSrc = fs.readFileSync(path.join(ROOT, 'app/globals.css'), 'utf8');
  assert.match(cssSrc, /@media \(max-width: 639px\)[\s\S]*font-size:\s*1rem;/);
});

test('UX-07 (1): lógica pura de bodyScrollLock ref-counted, modalStack LIFO y resolveFocusTrapEdge', () => {
  // 1. Body scroll lock con modales anidados + release idempotente
  const lock = createBodyScrollLockManager();
  const bodyStyle = { overflow: 'auto' };

  const releaseModal1 = lock.acquire(bodyStyle);
  assert.equal(lock.getCount(), 1);
  assert.equal(bodyStyle.overflow, 'hidden');

  const releaseModal2 = lock.acquire(bodyStyle);
  assert.equal(lock.getCount(), 2);
  assert.equal(bodyStyle.overflow, 'hidden');

  releaseModal1();
  releaseModal1(); // llamada duplicada idempotente
  assert.equal(lock.getCount(), 1);
  assert.equal(bodyStyle.overflow, 'hidden');

  releaseModal2();
  assert.equal(lock.getCount(), 0);
  assert.equal(bodyStyle.overflow, 'auto');

  // 2. Pila LIFO de modales
  const stack = createModalStack();
  const m1 = Symbol('m1');
  const m2 = Symbol('m2');
  const m3 = Symbol('m3');
  stack.push(m1);
  stack.push(m2);
  stack.push(m3);
  assert.equal(stack.size(), 3);
  assert.equal(stack.isTop(m3), true);
  assert.equal(stack.isTop(m2), false);

  stack.remove(m2); // cierre intermedio mantiene m3 arriba
  assert.equal(stack.size(), 2);
  assert.equal(stack.isTop(m3), true);

  stack.remove(m3);
  assert.equal(stack.isTop(m1), true);
  stack.remove(m1);
  assert.equal(stack.size(), 0);

  // 3. Ciclos de foco Tab / Shift+Tab
  assert.match(FOCUSABLE_SELECTOR, /button:not\(\[disabled\]\)/);
  assert.equal(
    resolveFocusTrapEdge({ isFirst: false, isLast: true, containsActive: true, shiftKey: false }),
    'first'
  );
  assert.equal(
    resolveFocusTrapEdge({ isFirst: true, isLast: false, containsActive: true, shiftKey: true }),
    'last'
  );
  assert.equal(
    resolveFocusTrapEdge({ isFirst: false, isLast: false, containsActive: true, shiftKey: false }),
    null
  );
  assert.equal(
    resolveFocusTrapEdge({ isFirst: false, isLast: false, containsActive: false, shiftKey: false }),
    'first'
  );
  assert.equal(
    resolveFocusTrapEdge({ isFirst: false, isLast: false, containsActive: false, shiftKey: true }),
    'last'
  );
});

test('UX-07 (2): ModalPortal (focus-trap + bottom-sheet safe-area + cn), ConfirmDialog y AdminMobileNav sin lock duplicado', () => {
  const portalSrc = fs.readFileSync(path.join(ROOT, 'components/ui/modal-portal.tsx'), 'utf8');
  assert.match(portalSrc, /useSyncExternalStore/);
  assert.equal(/setMounted\(true\)/.test(portalSrc), false);
  assert.match(portalSrc, /bodyScrollLock\.acquire\(document\.body\.style\)/);
  assert.match(portalSrc, /modalStack\.push\(modalId\)/);
  assert.match(portalSrc, /resolveFocusTrapEdge\(/);
  assert.match(portalSrc, /aria-labelledby=\{ariaLabelledBy\}/);
  assert.match(portalSrc, /mobileSheet\s*=\s*true/);
  assert.match(portalSrc, /pb-\[calc\(1rem\+env\(safe-area-inset-bottom\)\)\]/);
  assert.match(portalSrc, /\bcn\(/);

  const mobileNavSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/components/admin-mobile-nav.tsx'),
    'utf8'
  );
  assert.equal(/body\.style\.overflow/.test(mobileNavSrc), false);
  assert.match(mobileNavSrc, /<ModalPortal[\s\S]*mobileSheet=\{false\}/);

  const cmdPaletteSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/components/admin-command-palette.tsx'),
    'utf8'
  );
  assert.match(cmdPaletteSrc, /<ModalPortal[\s\S]*mobileSheet=\{false\}/);

  const confirmSrc = fs.readFileSync(path.join(ROOT, 'components/ui/confirm-dialog.tsx'), 'utf8');
  assert.match(confirmSrc, /<ModalPortal\b/);
  assert.match(confirmSrc, /<Button\b/);
  assert.match(confirmSrc, /ariaLabelledBy=\{titleId\}/);
});

test('UX-07 (3): cero diálogos nativos confirm()/alert() y cero modales raw o con doble backdrop fixed inset-0', () => {
  const nativeDialogRe = /(window\.confirm|window\.alert|\bconfirm\(|\balert\()/;
  const nativeOffenders: string[] = [];
  const rawFixedInsetOffenders: string[] = [];

  const allowedFixedInsetPaths = new Set([
    'components/ui/modal-portal.tsx',
    'components/storefront/pwa-splash-screen.tsx',
    'app/t/[slug]/(pos)/pos/page.tsx',
  ]);

  for (const file of ALL_UI_FILES) {
    const rel = path.relative(ROOT, file);
    const lines = fs.readFileSync(file, 'utf8').split('\n');

    lines.forEach((line, idx) => {
      if (nativeDialogRe.test(line)) {
        nativeOffenders.push(`${rel}:${idx + 1}`);
      }
      if (line.includes('fixed inset-0')) {
        if (!allowedFixedInsetPaths.has(rel)) {
          rawFixedInsetOffenders.push(`${rel}:${idx + 1}`);
        } else if (rel === 'app/t/[slug]/(pos)/pos/page.tsx' && !line.includes('hidden print:block')) {
          rawFixedInsetOffenders.push(`${rel}:${idx + 1}`);
        }
      }
    });
  }

  assert.deepEqual(nativeOffenders, [], `Diálogos nativos encontrados: ${nativeOffenders.join(', ')}`);
  assert.deepEqual(
    rawFixedInsetOffenders,
    [],
    `Modales raw o con doble backdrop fixed inset-0 encontrados: ${rawFixedInsetOffenders.join(', ')}`
  );
});
