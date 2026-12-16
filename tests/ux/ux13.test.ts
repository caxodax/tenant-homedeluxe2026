import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pickContrast } from '@/lib/tenant/defaults';

const ROOT = path.resolve(import.meta.dirname, '../..');

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const channels = [0, 2, 4].map((offset) => {
    const srgb = parseInt(clean.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const bright = Math.max(lumA, lumB);
  const dark = Math.min(lumA, lumB);
  return (bright + 0.05) / (dark + 0.05);
}

test('UX-13 (1): pickContrast garantiza contraste WCAG AA (>= 4.5:1) sobre colores primarios claros y oscuros', () => {
  for (const lightHex of ['#eab308', '#facc15', '#84cc16', '#a3e635']) {
    const fg = pickContrast(lightHex);
    assert.equal(fg, '#09090b', `Fondo claro ${lightHex} debe seleccionar texto oscuro`);
    assert.ok(
      contrastRatio(lightHex, fg) >= 4.5,
      `Contraste WCAG AA insuficiente para ${lightHex} sobre ${fg}`
    );
  }

  for (const darkHex of ['#dc2626', '#18181b', '#2563eb']) {
    const fg = pickContrast(darkHex);
    assert.equal(fg, '#ffffff', `Fondo oscuro ${darkHex} debe seleccionar texto blanco`);
    assert.ok(
      contrastRatio(darkHex, fg) >= 4.5,
      `Contraste WCAG AA insuficiente para ${darkHex} sobre ${fg}`
    );
  }
});

test('UX-13 (2): ModalPortal permite atravesar clics al backdrop fuera del diálogo', () => {
  const portal = read('components/ui/modal-portal.tsx');
  assert.match(portal, /pointer-events-none\s+\[&\>\*\]:pointer-events-auto/);
  assert.doesNotMatch(portal, /onClick=\{\(e\)\s*=>\s*e\.stopPropagation\(\)\}/);
});

test('UX-13 (3): POS móvil tiene header compacto en 1 fila, targets >=44px, bottom-sheet cerrable y contraste dinámico', () => {
  const posDir = path.join(ROOT, 'app/t/[slug]/(pos)/pos');
  const pos = fs
    .readdirSync(posDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx)$/.test(entry.name))
    .map((entry) => fs.readFileSync(path.join(posDir, entry.name), 'utf8'))
    .join('\n');

  // Header compacto con menú secundario accesible
  assert.match(pos, /<DropdownMenu>/);
  assert.match(pos, /aria-label="Más opciones del POS"/);

  // Targets >= 44px (min-w-11 min-h-11) en controles móviles -, +, eliminar y cerrar drawer
  assert.match(pos, /aria-label="Cerrar ticket"[\s\S]{0,160}min-w-11 min-h-11 w-11 h-11/);
  assert.match(pos, /aria-label=\{`Restar 1 a \$\{item\.product\.name\}`\}[\s\S]{0,120}min-w-11 min-h-11/);
  assert.match(pos, /aria-label=\{`Sumar 1 a \$\{item\.product\.name\}`\}[\s\S]{0,180}min-w-11 min-h-11/);
  assert.match(pos, /min-w-11 min-h-11 w-11 h-11[\s\S]{0,300}aria-label=\{`Eliminar \$\{item\.product\.name\} del ticket`\}/);

  // Bottom-sheet con cierre por backdrop, Escape y safe-area inferior
  assert.match(pos, /<ModalPortal[\s\S]{0,240}mobileSheet[\s\S]{0,240}closeOnBackdropClick[\s\S]{0,240}closeOnEscape/);
  assert.match(pos, /pb-\[calc\(1rem\+env\(safe-area-inset-bottom\)\)\]/);

  // Contraste dinámico sin #ffffff hardcoded ni text-white sobre la barra flotante
  assert.match(pos, /var\(--tenant-contrast/);
  assert.doesNotMatch(pos, /style=\{settings\.primary_color\s*\?\s*\{\s*backgroundColor:\s*settings\.primary_color,\s*color:\s*'#ffffff'\s*\}/);
});

test('UX-13 (4): FoodProductCustomizerModal usa bottom-sheet sin doble role="dialog", targets >=44px y cero heurísticas hardcoded', () => {
  const customizer = read('components/food-service/food-product-customizer-modal.tsx');
  assert.match(customizer, /<ModalPortal[\s\S]{0,160}mobileSheet/);
  assert.doesNotMatch(customizer, /role="dialog"/);
  assert.doesNotMatch(customizer, /(burrito|nacho|totopo|churro|frijoles|pico de gallo|quesito)/i);
  assert.match(customizer, /aria-label="Cerrar personalizador"[\s\S]{0,120}w-11 h-11/);
  assert.match(customizer, /aria-label="Disminuir cantidad"[\s\S]{0,120}w-11 h-11/);
  assert.match(customizer, /aria-label="Aumentar cantidad"[\s\S]{0,120}w-11 h-11/);
});

test('UX-13 (5): OrderTrackerModal evita autoFocus en móvil, expone aria-label y evita zoom iOS', () => {
  const tracker = read('components/storefront/order-tracker-modal.tsx');
  assert.doesNotMatch(tracker, /\bautoFocus\b/);
  assert.match(tracker, /matchMedia\('\(min-width:\s*768px\)'\)/);
  assert.match(tracker, /aria-label="Cerrar rastreador de pedidos"[\s\S]{0,140}min-w-11 min-h-11/);
  assert.match(tracker, /text-base sm:text-sm/);
});

test('UX-13 (6): FloatingCartBar y StorefrontHeader usan contraste dinámico, botón >=44px y compactación HYBRID', () => {
  const bar = read('app/t/[slug]/(storefront)/components/floating-cart-bar.tsx');
  assert.doesNotMatch(bar, /\btext-white\b/);
  assert.doesNotMatch(bar, /color:\s*'var\(--tenant-primary/);
  assert.match(bar, /var\(--tenant-contrast/);
  assert.match(bar, /aria-label="Ocultar aviso de carrito"[\s\S]{0,120}min-w-11 min-h-11/);

  const header = read('app/t/[slug]/(storefront)/components/storefront-header.tsx');
  assert.match(header, /aria-label="Rastrear mi pedido"[\s\S]{0,180}min-w-11 min-h-11/);
  assert.match(header, /appointmentsMode === 'HYBRID' \? 'hidden sm:inline'/);
  const cartMatch = header.match(/href=\{`\/t\/\$\{slug\}\/cart`\}[\s\S]*?<\/Link>/);
  assert.ok(cartMatch, 'Debe existir enlace del carrito en StorefrontHeader');
  assert.doesNotMatch(cartMatch[0], /\btext-white\b/);
  assert.match(cartMatch[0], /var\(--tenant-contrast/);
});
