import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { hasPermission, type TenantPermission } from '@/lib/auth/rbac';
import {
  ADMIN_STORE_COOKIE,
  filterNavItems,
  formatAdminStoreCookie,
  getMobileBottomNavItems,
  isNavItemActive,
  parseAdminStoreCookie,
  resolveAdminHeaderMeta,
  type NavRouteMeta,
} from '@/lib/admin/admin-shell-logic';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-ux04-ux05-test-key';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SLUG = 'garagechilling53';
const SCHEMA = 'tenant_garagechilling53';

interface RbacNavItem extends NavRouteMeta {
  module: TenantPermission;
  plugin?: string;
}

const SAMPLE_NAV_ITEMS: RbacNavItem[] = [
  { label: 'Resumen / KPIs', href: '', module: 'dashboard' },
  { label: 'Pedidos', href: '/orders', module: 'orders' },
  { label: 'Cocina (KDS)', href: '/kds', module: 'orders', plugin: 'food_service' },
  { label: 'Delivery', href: '/delivery', module: 'orders' },
  { label: 'Facturación', href: '/billing', module: 'orders' },
  { label: 'Cuentas por Cobrar', href: '/cxc', module: 'cxc' },
  { label: 'Agenda / Citas', href: '/appointments', module: 'appointments', plugin: 'appointments_booking' },
  { label: 'Inventario', href: '/inventory', module: 'inventory' },
  { label: 'Lotes y Vencimientos', href: '/inventory/batches', module: 'inventory' },
  { label: 'Tasas de Cambio', href: '/rates', module: 'settings' },
  { label: 'Reportes', href: '/reports', module: 'reports' },
  { label: 'Configuración', href: '/settings', module: 'settings' },
];

function visibleForRole(role: string, activePlugins: string[] = []): RbacNavItem[] {
  return SAMPLE_NAV_ITEMS.filter(
    (item) =>
      hasPermission(role, item.module, null) &&
      (!item.plugin || activePlugins.includes(item.plugin))
  );
}

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('UX-04 (1): isNavItemActive evita doble resaltado en rutas hermanas y soporta subrutas de detalle', () => {
  const basePath = '/t/acme/admin';
  const allHrefs = SAMPLE_NAV_ITEMS.map((i) => i.href);

  // En /inventory/batches NO debe resaltar /inventory ni ''
  assert.equal(isNavItemActive(`${basePath}/inventory/batches`, basePath, '/inventory', allHrefs), false);
  assert.equal(isNavItemActive(`${basePath}/inventory/batches`, basePath, '/inventory/batches', allHrefs), true);
  assert.equal(isNavItemActive(`${basePath}/inventory/batches`, basePath, '', allHrefs), false);

  // En subruta de detalle /inventory/abc-123 (sin hermano explícito) SÍ resalta /inventory
  assert.equal(isNavItemActive(`${basePath}/inventory/abc-123`, basePath, '/inventory', allHrefs), true);
  assert.equal(isNavItemActive(`${basePath}/inventory/abc-123`, basePath, '/inventory/batches', allHrefs), false);

  // Dashboard '' sólo activo en ruta raíz exacta (con o sin trailing slash)
  assert.equal(isNavItemActive(basePath, basePath, '', allHrefs), true);
  assert.equal(isNavItemActive(`${basePath}/`, basePath, '', allHrefs), true);
  assert.equal(isNavItemActive(`${basePath}/orders`, basePath, '', allHrefs), false);
});

test('UX-04 (2): getMobileBottomNavItems respeta <= 4 items (+ botón Más <= 5) y RBAC por rol', () => {
  const ownerVisible = [
    ...visibleForRole('OWNER'),
    { label: 'Caja POS', href: '/pos', module: 'pos' as const },
  ];
  const ownerBottom = getMobileBottomNavItems(ownerVisible, { role: 'OWNER', activePlugins: [] });
  assert.equal(ownerBottom.length, 4);
  assert.deepEqual(
    ownerBottom.map((i) => i.href),
    ['', '/orders', '/inventory', '/pos']
  );

  // KITCHEN sin acceso a inventory/dashboard prioriza /kds sobre otros módulos
  assert.equal(hasPermission('KITCHEN', 'inventory', null), false);
  assert.equal(hasPermission('KITCHEN', 'dashboard', null), false);
  const kitchenVisible = visibleForRole('KITCHEN', ['food_service']);
  const kitchenBottom = getMobileBottomNavItems(kitchenVisible, {
    role: 'KITCHEN',
    activePlugins: ['food_service'],
  });
  assert.ok(kitchenBottom.length <= 4 && kitchenBottom.length >= 1);
  assert.ok(kitchenBottom.some((i) => i.href === '/kds'));
  assert.equal(kitchenBottom.some((i) => i.href === '/inventory'), false);

  // DELIVERY nunca ve /inventory ni '' en bottom nav
  assert.equal(hasPermission('DELIVERY', 'inventory', null), false);
  const deliveryVisible = visibleForRole('DELIVERY');
  const deliveryBottom = getMobileBottomNavItems(deliveryVisible, { role: 'DELIVERY' });
  assert.ok(deliveryBottom.length <= 4 && deliveryBottom.length >= 1);
  assert.deepEqual(
    deliveryBottom.map((i) => i.href),
    ['/orders', '/delivery', '/billing']
  );

  // INVENTORY sólo recibe módulos permitidos por RBAC (sin finance/settings)
  assert.equal(hasPermission('INVENTORY', 'finance', null), false);
  const inventoryVisible = visibleForRole('INVENTORY');
  const inventoryBottom = getMobileBottomNavItems(inventoryVisible, { role: 'INVENTORY' });
  assert.ok(inventoryBottom.length <= 4 && inventoryBottom.length >= 2);
  assert.equal(inventoryBottom.some((i) => i.href === '/rates'), false);
});

test('UX-04 (3): filterNavItems encuentra módulos por sinónimos y sin tildes ("bcv", "lotes", "configuracion")', () => {
  const bcvMatches = filterNavItems(SAMPLE_NAV_ITEMS, 'bcv');
  assert.ok(bcvMatches.some((i) => i.href === '/rates'));

  const lotesMatches = filterNavItems(SAMPLE_NAV_ITEMS, 'lotes');
  assert.ok(lotesMatches.some((i) => i.href === '/inventory/batches'));

  const configMatches = filterNavItems(SAMPLE_NAV_ITEMS, 'configuracion');
  assert.ok(configMatches.some((i) => i.href === '/settings'));

  const multiToken = filterNavItems(SAMPLE_NAV_ITEMS, 'cuentas cobrar');
  assert.deepEqual(
    multiToken.map((i) => i.href),
    ['/cxc']
  );

  assert.equal(filterNavItems(SAMPLE_NAV_ITEMS, '   ').length, SAMPLE_NAV_ITEMS.length);
});

test('UX-04 (4): PWA viewportFit cover, safe-area-inset en Admin/POS/Storefront, bottom padding y Sidebar colapsable', () => {
  const rootLayout = fs.readFileSync(path.join(ROOT, 'app/layout.tsx'), 'utf8');
  assert.match(rootLayout, /viewportFit:\s*['"]cover['"]/);

  const adminLayout = fs.readFileSync(path.join(ROOT, 'app/t/[slug]/(admin)/layout.tsx'), 'utf8');
  assert.match(adminLayout, /pt-\[env\(safe-area-inset-top\)\]/);
  assert.match(adminLayout, /pb-\[calc\(5\.25rem\+env\(safe-area-inset-bottom\)\)\]\s+md:pb-8/);
  assert.match(adminLayout, /<AdminBottomNav\b/);
  assert.match(adminLayout, /<AdminCommandPalette\b/);

  const bottomNav = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/components/admin-bottom-nav.tsx'),
    'utf8'
  );
  assert.match(bottomNav, /pb-\[env\(safe-area-inset-bottom\)\]/);
  assert.match(bottomNav, /OPEN_ADMIN_DRAWER_EVENT/);
  assert.match(bottomNav, />Más<\/span>/);

  const mobileNav = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/components/admin-mobile-nav.tsx'),
    'utf8'
  );
  assert.match(mobileNav, /env\(safe-area-inset-top\)/);
  assert.match(mobileNav, /env\(safe-area-inset-bottom\)/);
  assert.match(mobileNav, /filterNavItems\(/);
  assert.match(mobileNav, /isNavItemActive\(/);

  const sidebarNav = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/components/sidebar-nav.tsx'),
    'utf8'
  );
  assert.match(sidebarNav, /aria-expanded=\{/);
  assert.match(sidebarNav, /OPEN_COMMAND_PALETTE_EVENT/);
  assert.match(sidebarNav, /isNavItemActive\(/);

  const posDir = path.join(ROOT, 'app/t/[slug]/(pos)/pos');
  const posPage = fs
    .readdirSync(posDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx)$/.test(entry.name))
    .map((entry) => fs.readFileSync(path.join(posDir, entry.name), 'utf8'))
    .join('\n');
  assert.match(posPage, /env\(safe-area-inset-top\)/);
  assert.match(posPage, /env\(safe-area-inset-bottom\)/);

  const sfHeader = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(storefront)/components/storefront-header.tsx'),
    'utf8'
  );
  assert.match(sfHeader, /env\(safe-area-inset-top\)/);

  const sfCartBar = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(storefront)/components/floating-cart-bar.tsx'),
    'utf8'
  );
  assert.match(sfCartBar, /env\(safe-area-inset-bottom\)/);
});

test('UX-05 (1): resolveAdminHeaderMeta para subrutas y descongestión del header móvil (<= 3 controles derechos)', () => {
  const basePath = '/t/acme/admin';

  assert.deepEqual(
    resolveAdminHeaderMeta(`${basePath}/orders/ord-123`, basePath, SAMPLE_NAV_ITEMS),
    { title: 'Detalle de Pedido', parentHref: `${basePath}/orders` }
  );
  assert.deepEqual(
    resolveAdminHeaderMeta(`${basePath}/inventory/prod-9`, basePath, SAMPLE_NAV_ITEMS),
    { title: 'Detalle de Producto', parentHref: `${basePath}/inventory` }
  );
  assert.deepEqual(
    resolveAdminHeaderMeta(`${basePath}/orders`, basePath, SAMPLE_NAV_ITEMS),
    { title: 'Pedidos', parentHref: null }
  );
  assert.deepEqual(
    resolveAdminHeaderMeta(basePath, basePath, SAMPLE_NAV_ITEMS),
    { title: 'Dashboard', parentHref: null }
  );

  // En AdminMobileNav sólo se renderiza el acceso rápido en el header; ThemeToggle y sonido viven dentro del drawer
  const mobileNav = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/components/admin-mobile-nav.tsx'),
    'utf8'
  );
  const headerSegmentBeforePortal = mobileNav.split('<ModalPortal')[0] ?? '';
  assert.equal(headerSegmentBeforePortal.includes('<ThemeToggle'), false);
  assert.match(mobileNav, /Preferencias/);
  assert.match(mobileNav, /<ThemeToggle\s*\/>/);

  // En NewOrderNotification el botón de silencio queda oculto en móvil (hidden md:inline-flex)
  const newOrderSrc = fs.readFileSync(
    path.join(ROOT, 'components/admin/new-order-notification.tsx'),
    'utf8'
  );
  assert.match(newOrderSrc, /onClick=\{toggleMute\}[\s\S]{0,300}hidden md:inline-flex/);

  // En layout Admin (R2-20): ThemeToggle sólo visible en md:flex; LowStockNotification visible en móvil y AdminBranchSelector en sub-barra móvil (sm:hidden)
  const adminLayout = fs.readFileSync(path.join(ROOT, 'app/t/[slug]/(admin)/layout.tsx'), 'utf8');
  assert.match(
    adminLayout,
    /<div className="hidden md:flex items-center gap-3">\s*<ThemeToggle\s*\/>\s*<\/div>/
  );
  assert.equal(adminLayout.includes("hasOrdersPermission && canSelectBranch ? 'hidden md:block'"), false);
  assert.match(adminLayout, /<div className="sm:hidden[\s\S]*<AdminBranchSelector[\s\S]*fullWidth/);
});

test('UX-05 (2): cookie global marketos_admin_store aislada por tenant y propagada en GET products/orders reales', async () => {
  // 1. Validación pura de parseo / aislamiento cross-tenant
  const sampleUuid = '1d27eade-1cbb-4297-a42c-2c0f5529fd1e';
  const encodedCookie = encodeURIComponent(formatAdminStoreCookie('GarageChilling53', sampleUuid));
  assert.equal(parseAdminStoreCookie(encodedCookie, 'garagechilling53'), sampleUuid);
  assert.equal(parseAdminStoreCookie(encodedCookie, 'shopmarket'), null);
  assert.equal(parseAdminStoreCookie(formatAdminStoreCookie('garagechilling53', 'ALL'), 'garagechilling53'), 'ALL');
  assert.equal(parseAdminStoreCookie('garagechilling53:not-a-uuid', 'garagechilling53'), null);

  // 2. Integración real contra PostgreSQL (tenant garagechilling53 con 2 sucursales activas)
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { GET: getProducts } = await import('@/app/api/admin/[slug]/products/route');
  const { GET: getOrders } = await import('@/app/api/admin/[slug]/orders/route');

  const [staffRes, storesRes] = await Promise.all([
    pool.query<{
      id: string;
      email: string;
      full_name: string;
      role: string;
      token_version: number;
    }>(
      `SELECT id, email, full_name, role, COALESCE(token_version, 1)::int AS token_version
       FROM "${SCHEMA}".staff_profiles
       WHERE is_active = true AND role = 'OWNER'
       LIMIT 1`
    ),
    pool.query<{ id: string; code: string; is_default: boolean }>(
      `SELECT id, code, is_default
       FROM "${SCHEMA}".stores
       WHERE is_active = true
       ORDER BY is_default DESC, code ASC`
    ),
  ]);

  assert.ok((storesRes.rowCount || 0) >= 2, `${SLUG} debe tener al menos 2 sucursales activas`);
  const staff = staffRes.rows[0];
  assert.ok(staff, 'Debe existir un usuario OWNER activo en garagechilling53');
  const storeAId = storesRes.rows[0].id;
  const storeBId = storesRes.rows[1].id;

  const sessionToken = createSignedSessionToken({
    kind: 'tenant_staff',
    staffId: staff.id,
    email: staff.email,
    fullName: staff.full_name,
    role: staff.role,
    tenantSlug: SLUG,
    schemaName: SCHEMA,
    ver: staff.token_version,
  });

  const tag = crypto.randomBytes(3).toString('hex').toUpperCase();
  const orderAId = crypto.randomUUID();
  const orderBId = crypto.randomUUID();
  const searchTag = `UX05-${tag}`;

  await pool.query(
    `INSERT INTO "${SCHEMA}".orders (
       id, order_number, store_id, customer_name, customer_phone, status, subtotal_primary, total_primary
     ) VALUES
       ($1, $2, $3, $4, '04141112233', 'CREATED', 10.00, 10.00),
       ($5, $6, $7, $8, '04141112244', 'CREATED', 20.00, 20.00)`,
    [
      orderAId,
      `${searchTag}-A`,
      storeAId,
      `Cliente A ${searchTag}`,
      orderBId,
      `${searchTag}-B`,
      storeBId,
      `Cliente B ${searchTag}`,
    ]
  );

  try {
    const validCookieB = `${STAFF_SESSION_COOKIE}=${sessionToken}; ${ADMIN_STORE_COOKIE}=${encodeURIComponent(
      formatAdminStoreCookie(SLUG, storeBId)
    )}`;
    const crossTenantCookie = `${STAFF_SESSION_COOKIE}=${sessionToken}; ${ADMIN_STORE_COOKIE}=${encodeURIComponent(
      formatAdminStoreCookie('shopmarket', storeBId)
    )}`;

    // Caso A: Sin ?store_id=, ambos endpoints heredan storeBId desde la cookie del tenant actual
    const prodCookieRes = await withNextRequestCookies(
      validCookieB,
      () =>
        getProducts(
          new NextRequest(`http://localhost/api/admin/${SLUG}/products?mode=branch_delta`),
          { params: Promise.resolve({ slug: SLUG }) }
        ),
      `/api/admin/${SLUG}/products`
    );
    assert.equal(prodCookieRes.status, 200);
    const prodCookieBody = await prodCookieRes.json();
    assert.equal(prodCookieBody.store_id, storeBId);

    const ordCookieRes = await withNextRequestCookies(
      validCookieB,
      () =>
        getOrders(
          new NextRequest(`http://localhost/api/admin/${SLUG}/orders?q=${searchTag}`),
          { params: Promise.resolve({ slug: SLUG }) }
        ),
      `/api/admin/${SLUG}/orders`
    );
    assert.equal(ordCookieRes.status, 200);
    const ordCookieBody = await ordCookieRes.json();
    assert.deepEqual(
      ordCookieBody.orders.map((o: { id: string }) => o.id),
      [orderBId]
    );

    // Caso B: ?store_id= explícito tiene prioridad sobre la cookie
    const prodOverrideRes = await withNextRequestCookies(
      validCookieB,
      () =>
        getProducts(
          new NextRequest(`http://localhost/api/admin/${SLUG}/products?mode=branch_delta&store_id=${storeAId}`),
          { params: Promise.resolve({ slug: SLUG }) }
        ),
      `/api/admin/${SLUG}/products`
    );
    assert.equal(prodOverrideRes.status, 200);
    const prodOverrideBody = await prodOverrideRes.json();
    assert.equal(prodOverrideBody.store_id, storeAId);

    const ordOverrideRes = await withNextRequestCookies(
      validCookieB,
      () =>
        getOrders(
          new NextRequest(`http://localhost/api/admin/${SLUG}/orders?q=${searchTag}&store_id=${storeAId}`),
          { params: Promise.resolve({ slug: SLUG }) }
        ),
      `/api/admin/${SLUG}/orders`
    );
    assert.equal(ordOverrideRes.status, 200);
    const ordOverrideBody = await ordOverrideRes.json();
    assert.deepEqual(
      ordOverrideBody.orders.map((o: { id: string }) => o.id),
      [orderAId]
    );

    // Caso C: Cookie de otro tenant (shopmarket) se ignora por completo
    const prodCrossRes = await withNextRequestCookies(
      crossTenantCookie,
      () =>
        getProducts(
          new NextRequest(`http://localhost/api/admin/${SLUG}/products?mode=branch_delta`),
          { params: Promise.resolve({ slug: SLUG }) }
        ),
      `/api/admin/${SLUG}/products`
    );
    assert.equal(prodCrossRes.status, 200);
    const prodCrossBody = await prodCrossRes.json();
    assert.equal(prodCrossBody.store_id, storeAId, 'La cookie de otro tenant no debe seleccionar storeBId');

    const ordCrossRes = await withNextRequestCookies(
      crossTenantCookie,
      () =>
        getOrders(
          new NextRequest(`http://localhost/api/admin/${SLUG}/orders?q=${searchTag}`),
          { params: Promise.resolve({ slug: SLUG }) }
        ),
      `/api/admin/${SLUG}/orders`
    );
    assert.equal(ordCrossRes.status, 200);
    const ordCrossBody = await ordCrossRes.json();
    const returnedOrderIds = new Set(ordCrossBody.orders.map((o: { id: string }) => o.id));
    assert.equal(returnedOrderIds.has(orderAId), true);
    assert.equal(returnedOrderIds.has(orderBId), true);
  } finally {
    await pool.query(`DELETE FROM "${SCHEMA}".orders WHERE id = ANY($1::uuid[])`, [[orderAId, orderBId]]);
  }
});
