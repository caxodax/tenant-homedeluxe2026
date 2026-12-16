import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-perf05-test-key';

const ROOT = path.resolve(import.meta.dirname, '../..');

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('PERF-05: ProductCard usa selectores primitivos Zustand (agregar Producto A no re-renderiza Producto B)', async () => {
  const { selectProductCartQuantity, useCart } = await import('@/lib/cart/cart-store');
  const {
    selectIsProductFavorite,
    toggleFavoriteProduct,
    useFavoritesStore,
  } = await import('@/lib/favorites/favorites-store-core');

  useCart.getState().setActiveSlug('shopmarket');
  useCart.getState().clearCart('shopmarket');

  // Simular 2 suscripciones useSyncExternalStore con comparación Object.is (ProductCard A vs B)
  const selectA = selectProductCartQuantity('prod-a');
  const selectB = selectProductCartQuantity('prod-b');
  let valA = selectA(useCart.getState());
  let valB = selectB(useCart.getState());
  let rendersA = 1;
  let rendersB = 1;

  const unsubCart = useCart.subscribe((state) => {
    const nextA = selectA(state);
    if (!Object.is(valA, nextA)) {
      valA = nextA;
      rendersA += 1;
    }
    const nextB = selectB(state);
    if (!Object.is(valB, nextB)) {
      valB = nextB;
      rendersB += 1;
    }
  });

  useCart.getState().addItem(
    {
      product_id: 'prod-a',
      product_name: 'Producto A',
      product_slug: 'prod-a',
      price_usd: 10,
      quantity: 1,
      max_stock: 10,
    },
    'shopmarket'
  );
  useCart.getState().updateQuantity('prod-a_base_', 3, 'shopmarket');
  useCart.getState().removeItem('prod-a_base_', 'shopmarket');
  unsubCart();

  assert.equal(rendersA, 4, 'ProductCard A debe re-renderizar al cambiar su cantidad (0 -> 1 -> 3 -> 0)');
  assert.equal(rendersB, 1, 'ProductCard B NO debe re-renderizarse al mutar Producto A en el carrito');

  // Verificar selector primitivo de favoritos
  useFavoritesStore.getState().setActiveSlug('shopmarket');
  const favSelectA = selectIsProductFavorite('prod-a');
  const favSelectB = selectIsProductFavorite('prod-b');
  let favA = favSelectA(useFavoritesStore.getState());
  let favB = favSelectB(useFavoritesStore.getState());
  let favRendersA = 1;
  let favRendersB = 1;

  const unsubFav = useFavoritesStore.subscribe((state) => {
    const nextA = favSelectA(state);
    if (!Object.is(favA, nextA)) {
      favA = nextA;
      favRendersA += 1;
    }
    const nextB = favSelectB(state);
    if (!Object.is(favB, nextB)) {
      favB = nextB;
      favRendersB += 1;
    }
  });

  toggleFavoriteProduct('prod-a');
  toggleFavoriteProduct('prod-a');
  unsubFav();

  assert.equal(favRendersA, 3);
  assert.equal(favRendersB, 1, 'ProductCard B NO debe re-renderizarse al alternar favorito de Producto A');

  // Confirmar estructura en product-card.tsx
  const cardSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(storefront)/components/product-card.tsx'),
    'utf8'
  );
  assert.match(cardSrc, /memo\(ProductCardComponent\)/);
  assert.match(cardSrc, /useCart\(selectProductCartQuantity\(product\.id\)\)/);
  assert.match(cardSrc, /useIsFavorite\(product\.id\)/);
  assert.match(cardSrc, /useCart\.getState\(\)/);
  assert.equal(cardSrc.includes('(state) => state.items'), false);
  assert.equal(cardSrc.includes('useFavorites('), false);
});

test('PERF-05: Storefront comparte cache SSR en getCachedTenantShell + getCachedStorefrontStores sin queries duplicadas', async () => {
  const { getCachedStorefrontStores, getCachedTenantShell } = await import('@/lib/tenant');

  const shell = await getCachedTenantShell('shopmarket');
  assert.ok(shell, 'Debe resolver shell de shopmarket');
  assert.ok(Array.isArray(shell.activePlugins));
  assert.ok(['OFF', 'CATALOG', 'HYBRID', 'BOOKING'].includes(shell.appointmentsMode));

  const stores = await getCachedStorefrontStores('shopmarket', shell.tenant.db_schema_name);
  assert.ok(Array.isArray(stores) && stores.length >= 1, 'Debe devolver sedes públicas activas');
  for (const s of stores) {
    assert.ok(typeof s.id === 'string' && typeof s.name === 'string');
  }

  const layoutSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(storefront)/layout.tsx'),
    'utf8'
  );
  assert.equal(layoutSrc.includes("from '@/lib/db'"), false);
  assert.equal(layoutSrc.includes('tenant_plugins'), false);
  assert.match(layoutSrc, /appointmentsMode\s*\}\s*=\s*data/);

  const pageSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(storefront)/page.tsx'),
    'utf8'
  );
  assert.equal(pageSrc.includes("from '@/lib/db'"), false);
  assert.equal(pageSrc.includes('tenant_plugins'), false);
  assert.equal(pageSrc.includes('withTenantDb'), false);
  assert.match(pageSrc, /getCachedStorefrontStores/);
  assert.match(pageSrc, /shell\.activePlugins\.includes\('food_service'\)/);

  const storesApiSrc = fs.readFileSync(
    path.join(ROOT, 'app/api/tenant/[slug]/stores/route.ts'),
    'utf8'
  );
  assert.match(storesApiSrc, /invalidateTenantCache\(tenant\.slug,\s*'settings'\)/);
});

test('PERF-05: lazy load de PublicBookingPortal + recharts y loading="lazy" decoding="async" en listados', () => {
  const pageSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(storefront)/page.tsx'),
    'utf8'
  );
  assert.match(pageSrc, /import \{ LazyPublicBookingPortal \} from '\.\/book\/lazy-booking-portal'/);
  assert.match(pageSrc, /<LazyPublicBookingPortal slug=\{slug\} \/>/);
  assert.equal(pageSrc.includes('./book/public-booking-portal'), false);
  assert.equal(pageSrc.includes('ssr: false'), false, 'Server Component no debe pasar ssr:false a next/dynamic');

  const lazyBookingSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(storefront)/book/lazy-booking-portal.tsx'),
    'utf8'
  );
  assert.match(lazyBookingSrc, /^'use client';/);
  assert.match(
    lazyBookingSrc,
    /dynamic\(\s*\(\)\s*=>\s*import\('\.\/public-booking-portal'\)\.then\(\(m\) => m\.PublicBookingPortal\)/
  );
  assert.match(lazyBookingSrc, /ssr:\s*false/);

  const chartSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/admin/components/sales-chart.tsx'),
    'utf8'
  );
  assert.match(chartSrc, /dynamic\(\s*\(\)\s*=>\s*import\('\.\/sales-chart-canvas'\)/);
  assert.match(chartSrc, /ssr:\s*false/);
  assert.equal(chartSrc.includes('recharts'), false);

  const canvasSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/admin/components/sales-chart-canvas.tsx'),
    'utf8'
  );
  assert.match(canvasSrc, /from 'recharts'/);

  const invDir = path.join(ROOT, 'app/t/[slug]/(admin)/admin/inventory');
  const invSrc = fs
    .readdirSync(invDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx)$/.test(entry.name))
    .map((entry) => fs.readFileSync(path.join(invDir, entry.name), 'utf8'))
    .join('\n');
  assert.equal((invSrc.match(/<img src=\{prod\.image_url\}[^>]*loading="lazy" decoding="async"/g) || []).length, 3);

  const posDir = path.join(ROOT, 'app/t/[slug]/(pos)/pos');
  const posSrc = fs
    .readdirSync(posDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx)$/.test(entry.name))
    .map((entry) => fs.readFileSync(path.join(posDir, entry.name), 'utf8'))
    .join('\n');
  assert.match(posSrc, /<img[\s\S]*?src=\{product\.image_url\}[\s\S]*?loading="lazy"[\s\S]*?decoding="async"/);
  assert.match(posSrc, /<img src=\{p\.image_url\} alt=\{p\.name\} loading="lazy" decoding="async"/);

  const lowStockSrc = fs.readFileSync(
    path.join(ROOT, 'components/admin/low-stock-notification.tsx'),
    'utf8'
  );
  assert.match(lowStockSrc, /<img src=\{prod\.image_url\} alt=\{prod\.name\} loading="lazy" decoding="async"/);
});
