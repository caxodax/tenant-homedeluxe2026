import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '../..');

function read(rel: string): string {
  const full = path.join(ROOT, rel);
  if (fs.statSync(full).isDirectory()) {
    return walkFiles(full, /\.(ts|tsx)$/)
      .map((f) => fs.readFileSync(f, 'utf8'))
      .join('\n');
  }
  return fs.readFileSync(full, 'utf8');
}

function walkFiles(dir: string, extRe: RegExp): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, extRe));
    else if (extRe.test(entry.name)) out.push(full);
  }
  return out.sort();
}

test('R2-18: /admin/payroll móvil-first, recibo multi-tenant sin HOME DELUXE 2026 y bank_account_number visible', () => {
  // 1. Cero referencias residuales a HOME DELUXE en UI
  const uiFiles = [...walkFiles(path.join(ROOT, 'app'), /\.(ts|tsx)$/), ...walkFiles(path.join(ROOT, 'components'), /\.(ts|tsx)$/)];
  const hardcodedTenantHits = uiFiles
    .filter((f) => /HOME\s+DELUXE/i.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(ROOT, f));
  assert.deepEqual(hardcodedTenantHits, []);

  // 2. payroll/page.tsx resuelve businessName desde .settings sin usar .exchange_rates
  const pageSrc = read('app/t/[slug]/(admin)/admin/payroll/page.tsx');
  assert.match(pageSrc, /business_name/);
  assert.match(pageSrc, /businessName=\{businessName\}/);
  assert.doesNotMatch(pageSrc, /\.exchange_rates\b/);

  // 3. payroll-manager.tsx mantiene <= 800 líneas, KPI grid 2 cols móvil, tabs >= 44px y loading/error de corrida
  const managerSrc = read('app/t/[slug]/(admin)/admin/payroll/payroll-manager.tsx');
  assert.ok(managerSrc.split('\n').length <= 800, 'payroll-manager.tsx debe seguir <= 800 líneas');
  assert.match(managerSrc, /grid-cols-2 lg:grid-cols-4/);
  assert.match(managerSrc, /loadingRunDetail/);
  assert.match(managerSrc, /runDetailError/);
  assert.match(managerSrc, /min-h-11 py-2\.5/);
  assert.match(managerSrc, /businessName=\{businessName\}/);

  // 4. payroll-tabs-views.tsx deriva departamentos dinámicamente y elimina celda huérfana en 375px
  const tabsSrc = read('app/t/[slug]/(admin)/admin/payroll/payroll-tabs-views.tsx');
  assert.doesNotMatch(tabsSrc, /Taller \/ Fabricación/);
  assert.match(tabsSrc, /useMemo/);
  assert.match(tabsSrc, /col-span-2 sm:col-span-1/);
  assert.match(tabsSrc, /aria-label="Filtrar por departamento"/);
  assert.match(tabsSrc, /min-h-11 sm:min-h-10 text-base sm:text-xs/);

  // 5. payroll/modals/*.tsx: businessName dinámico, cuenta bancaria visible, 7 cierres >= 44px, WhatsApp >= 44px y htmlFor en Labels
  const modalsSrc = read('app/t/[slug]/(admin)/admin/payroll/modals');
  assert.match(modalsSrc, /setBankAccountNumber/);
  assert.match(modalsSrc, /id="emp-bank-account"/);
  assert.match(modalsSrc, /htmlFor="emp-bank-account"/);
  assert.match(modalsSrc, /\{businessName\}/);
  assert.doesNotMatch(modalsSrc, /<Label\b(?![^>]*htmlFor=)/);
  const closeBtnCount = (modalsSrc.match(/min-w-11 min-h-11 -mr-2/g) ?? []).length;
  assert.equal(closeBtnCount, 7, 'Los 7 modales de Nómina deben tener botón de cierre >= 44x44px');
  assert.match(modalsSrc, /min-h-11 sm:min-h-8[\s\S]{0,240}WhatsApp/);
});

test('R2-19: cero controles <16px en móvil y cero <select> bg-transparent en toda la app (AST TSX)', () => {
  const skipFiles = new Set([
    'components/ui/input.tsx',
    'components/ui/textarea.tsx',
    'components/ui/select.tsx',
  ]);
  const skipTypes = new Set(['checkbox', 'radio', 'hidden', 'range', 'color']);
  const primTags = new Set(['Input', 'Textarea', 'SelectTrigger']);
  const natTags = new Set(['input', 'select', 'textarea']);

  const tsxFiles = [
    ...walkFiles(path.join(ROOT, 'app'), /\.tsx$/),
    ...walkFiles(path.join(ROOT, 'components'), /\.tsx$/),
  ];

  const offenders: string[] = [];

  for (const absPath of tsxFiles) {
    const rel = path.relative(ROOT, absPath);
    if (skipFiles.has(rel)) continue;
    const src = fs.readFileSync(absPath, 'utf8');
    const sf = ts.createSourceFile(absPath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const localClassConsts = new Map<string, string>();

    function collectConsts(node: ts.Node) {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer &&
        ts.isStringLiteral(node.initializer)
      ) {
        localClassConsts.set(node.name.text, node.initializer.text);
      }
      ts.forEachChild(node, collectConsts);
    }
    collectConsts(sf);

    function visit(node: ts.Node) {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        /^(INPUT|FIELD|SELECT)_CLS$/.test(node.name.text) &&
        node.initializer &&
        ts.isStringLiteral(node.initializer)
      ) {
        if (/(?:^|\s)(text-xs|text-sm|text-\[1[0-5]px\])(?=\s|$)/.test(node.initializer.text)) {
          offenders.push(`CONST(${node.name.text}):${rel}`);
        }
      }

      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(sf);
        if (primTags.has(tag) || natTags.has(tag)) {
          let typeVal = '';
          let clsAttr: ts.JsxAttribute | null = null;
          for (const prop of node.attributes.properties) {
            if (!ts.isJsxAttribute(prop)) continue;
            const name = prop.name.getText(sf);
            if (name === 'type' && prop.initializer && ts.isStringLiteral(prop.initializer)) {
              typeVal = prop.initializer.text;
            }
            if (name === 'className') clsAttr = prop;
          }

          if (natTags.has(tag) && skipTypes.has(typeVal)) {
            ts.forEachChild(node, visit);
            return;
          }

          const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          if (clsAttr?.initializer) {
            let rawCls = '';
            if (ts.isStringLiteral(clsAttr.initializer)) {
              rawCls = clsAttr.initializer.text;
            } else if (
              ts.isJsxExpression(clsAttr.initializer) &&
              clsAttr.initializer.expression &&
              ts.isIdentifier(clsAttr.initializer.expression)
            ) {
              rawCls =
                localClassConsts.get(clsAttr.initializer.expression.text) ??
                clsAttr.initializer.getText(sf);
            } else {
              rawCls = clsAttr.initializer
                .getText(sf)
                .replace(/\$\{(\w+)\}/g, (m, k: string) => localClassConsts.get(k) ?? m);
            }

            if (
              primTags.has(tag) &&
              /(?:^|[\s"'`])(text-xs|text-sm|text-\[1[0-5]px\])(?=[\s"'`$])/.test(rawCls)
            ) {
              offenders.push(`PRIM(${tag}):${rel}:${line}`);
            }

            if (natTags.has(tag) && rawCls.trim() !== 'hidden' && !rawCls.includes('"hidden"')) {
              if (/(?:^|[\s"'`])(text-xs|text-sm|text-\[1[0-5]px\])(?=[\s"'`$])/.test(rawCls)) {
                offenders.push(`NAT(${tag}):${rel}:${line}`);
              }
              if (tag === 'select') {
                if (/(?:^|[\s"'`])bg-transparent(?=[\s"'`$])/.test(rawCls)) {
                  offenders.push(`BG_TRANSPARENT(select):${rel}:${line}`);
                }
                if (!/\btext-(?:base|lg|xl|2xl|3xl)\b/.test(rawCls)) {
                  offenders.push(`NO_MOBILE_TEXT_BASE(select):${rel}:${line}`);
                }
              }
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    }

    visit(sf);
  }

  assert.deepEqual(offenders, [], `Controles con riesgo auto-zoom/contraste: ${offenders.join(', ')}`);

  const css = read('app/globals.css');
  assert.match(css, /button\[role="combobox"\]/);
  assert.match(css, /\.dark select option/);
});

test('R2-20: Shell Admin Móvil descongestionado, selector móvil, alertas visibles, tab Más activo y Recientes', () => {
  const layoutSrc = read('app/t/[slug]/(admin)/layout.tsx');
  assert.match(layoutSrc, /<div className="hidden sm:block">[\s\S]*?<AdminBranchSelector/);
  assert.match(layoutSrc, /<div className="sm:hidden[\s\S]*?<AdminBranchSelector[\s\S]*?fullWidth/);
  assert.equal(layoutSrc.includes("hasOrdersPermission && canSelectBranch ? 'hidden md:block'"), false);

  const headerTitleSrc = read('app/t/[slug]/(admin)/components/admin-header-title.tsx');
  assert.match(headerTitleSrc, /min-w-11 min-h-11 w-11 h-11/);
  assert.match(headerTitleSrc, /min-w-11 min-h-11 px-1 flex items-center justify-center/);

  const branchSrc = read('app/t/[slug]/(admin)/components/admin-branch-selector.tsx');
  assert.match(branchSrc, /fullWidth = false/);
  assert.match(branchSrc, /min-h-11 sm:min-h-0 h-11 sm:h-9/);
  assert.match(branchSrc, /text-base sm:text-xs/);
  assert.equal(branchSrc.includes('bg-transparent'), false);

  const lowStockSrc = read('components/admin/low-stock-notification.tsx');
  assert.match(lowStockSrc, /min-w-11 min-h-11 sm:min-w-9 sm:min-h-9/);
  assert.match(lowStockSrc, /top-\[calc\(4rem\+env\(safe-area-inset-top\)\)\]/);

  const newOrderSrc = read('components/admin/new-order-notification.tsx');
  assert.match(newOrderSrc, /min-w-11 min-h-11 sm:min-w-0 sm:min-h-9/);

  const bottomNavSrc = read('app/t/[slug]/(admin)/components/admin-bottom-nav.tsx');
  assert.match(bottomNavSrc, /isMoreActive = Boolean\(pathname\) && !isAnyPrimaryActive/);
  assert.match(bottomNavSrc, /aria-current=\{isMoreActive \? 'page' : undefined\}/);

  const mobileNavSrc = read('app/t/[slug]/(admin)/components/admin-mobile-nav.tsx');
  assert.match(mobileNavSrc, /OPEN_COMMAND_PALETTE_EVENT/);
  assert.match(mobileNavSrc, /aria-label="Buscar módulo rápido"/);
  assert.match(mobileNavSrc, /Visitados recientemente/);
  assert.match(mobileNavSrc, /marketos_admin_recent_nav:/);
  assert.match(mobileNavSrc, /aria-expanded=\{isExpanded\}/);
});
