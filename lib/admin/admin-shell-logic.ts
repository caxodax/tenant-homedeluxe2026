export const ADMIN_STORE_COOKIE = 'marketos_admin_store';
export const ADMIN_STORE_EVENT = 'marketos:admin-store-changed';
export const OPEN_ADMIN_DRAWER_EVENT = 'marketos:open-admin-drawer';
export const OPEN_COMMAND_PALETTE_EVENT = 'marketos:open-command-palette';
export const ADMIN_SOUND_MUTED_STORAGE_KEY = 'marketos_admin_sound_muted';
export const ADMIN_SOUND_MUTED_EVENT = 'marketos:admin-sound-muted-changed';

const ADMIN_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface NavRouteMeta {
  label: string;
  href: string;
  keywords?: string[];
}

const SHORT_LABELS: Record<string, string> = {
  '': 'Inicio',
  '/orders': 'Pedidos',
  '/billing': 'Facturas',
  '/sales/quotes': 'Cotiz.',
  '/cxc': 'CxC',
  '/cxp': 'CxP',
  '/kds': 'Cocina',
  '/food-service': 'Mesas',
  '/delivery': 'Delivery',
  '/appointments': 'Agenda',
  '/pos': 'Caja',
  '/inventory': 'Inventario',
  '/inventory/batches': 'Lotes',
  '/transfers': 'Traslados',
  '/categories': 'Categorías',
  '/customers': 'Clientes',
  '/rates': 'Tasas',
  '/reports': 'Reportes',
  '/treasury': 'Tesorería',
  '/payroll': 'Nómina',
  '/staff': 'Equipo',
  '/sales/reps': 'Vendedores',
  '/stores': 'Sedes',
  '/settings': 'Ajustes',
};

const NAV_SYNONYMS: Record<string, string> = {
  '': 'inicio resumen kpis hoy',
  '/orders': 'pedidos ventas comprobantes envios',
  '/billing': 'facturacion factura seniat nota credito guia',
  '/sales/quotes': 'cotizaciones presupuestos',
  '/cxc': 'cuentas por cobrar credito apartados',
  '/cxp': 'cuentas por pagar proveedores compras facturas',
  '/kds': 'cocina comandas kds platos',
  '/food-service': 'salon mesas restaurante',
  '/delivery': 'delivery despachos repartidores zonas',
  '/appointments': 'agenda citas reservas especialistas',
  '/pos': 'caja pos mostrador cobro turno',
  '/inventory': 'inventario productos catalogo stock precios',
  '/inventory/batches': 'lotes vencimientos fifo fefo cuarentena',
  '/transfers': 'traslados sucursales envios',
  '/categories': 'categorias secciones catalogo',
  '/customers': 'clientes directorio',
  '/rates': 'tasas bcv cambio dolar eur divisas',
  '/reports': 'reportes estadisticas csv ganancias cierre',
  '/treasury': 'tesoreria boveda bancos remesas fx',
  '/payroll': 'nomina personal sueldos quincena',
  '/staff': 'equipo usuarios roles permisos',
  '/sales/reps': 'vendedores comisiones',
  '/stores': 'sucursales sedes tiendas',
  '/settings': 'configuracion ajustes tema colores oscuro',
};

export function formatAdminStoreCookie(slug: string, storeId: string): string {
  return `${slug.toLowerCase().trim()}:${storeId.trim()}`;
}

export function parseAdminStoreCookie(raw: string | null | undefined, slug: string): string | null {
  const rawStr = String(raw || '').trim();
  if (!rawStr) return null;

  let decoded = rawStr;
  try {
    decoded = decodeURIComponent(rawStr);
  } catch {
    decoded = rawStr;
  }

  const cleanSlug = slug.toLowerCase().trim();
  if (!cleanSlug) return null;

  const colonIdx = decoded.indexOf(':');
  if (colonIdx === -1) return null;

  const cookieSlug = decoded.slice(0, colonIdx).toLowerCase().trim();
  if (cookieSlug !== cleanSlug) return null;

  const storeValue = decoded.slice(colonIdx + 1).trim();
  if (storeValue === 'ALL') return 'ALL';
  if (ADMIN_UUID_REGEX.test(storeValue)) return storeValue;
  return null;
}

export function readClientAdminStoreCookie(slug: string): string | null {
  if (typeof document === 'undefined') return null;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${ADMIN_STORE_COOKIE}=`)) continue;
    return parseAdminStoreCookie(trimmed.slice(ADMIN_STORE_COOKIE.length + 1), slug);
  }
  return null;
}

export function writeClientAdminStoreCookie(slug: string, storeId: string): void {
  if (typeof document === 'undefined') return;
  const cleanSlug = slug.toLowerCase().trim();
  const normalized = storeId.trim() || 'ALL';
  const serialized = encodeURIComponent(formatAdminStoreCookie(cleanSlug, normalized));
  document.cookie = `${ADMIN_STORE_COOKIE}=${serialized}; Path=/; Max-Age=2592000; SameSite=Lax`;

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(ADMIN_STORE_EVENT, {
        detail: { slug: cleanSlug, storeId: normalized },
      })
    );
  }
}

export function normalizeAdminPath(pathname: string): string {
  const trimmed = String(pathname || '').trim();
  return trimmed.endsWith('/') && trimmed.length > 1 ? trimmed.slice(0, -1) : trimmed;
}

export function isNavItemActive(
  pathname: string,
  basePath: string,
  itemHref: string,
  allVisibleHrefs: string[]
): boolean {
  const cleanPath = normalizeAdminPath(pathname);
  const cleanBase = normalizeAdminPath(basePath);

  if (itemHref === '') {
    return cleanPath === cleanBase;
  }

  const itemPath = `${cleanBase}${itemHref}`;
  if (cleanPath === itemPath) return true;
  if (!cleanPath.startsWith(`${itemPath}/`)) return false;

  // Evita doble resaltado cuando existe una subruta hermana más específica (ej. /inventory vs /inventory/batches)
  const hasMoreSpecificMatch = allVisibleHrefs.some((otherHref) => {
    if (!otherHref || otherHref === itemHref || otherHref.length <= itemHref.length) return false;
    const otherPath = `${cleanBase}${otherHref}`;
    return cleanPath === otherPath || cleanPath.startsWith(`${otherPath}/`);
  });

  return !hasMoreSpecificMatch;
}

export function getMobileBottomNavItems<T extends NavRouteMeta>(
  visibleItems: T[],
  opts: { role: string; activePlugins?: string[] }
): Array<T & { shortLabel: string }> {
  const hasFoodService = opts.activePlugins?.includes('food_service');
  const hasAppointments = opts.activePlugins?.includes('appointments_booking');

  let verticalPriorities: string[] = ['/pos', '/billing', '/cxc', '/reports'];
  if (opts.role === 'KITCHEN' || hasFoodService) {
    verticalPriorities = ['/kds', '/food-service', '/pos', '/billing', '/reports'];
  } else if (opts.role === 'DELIVERY') {
    verticalPriorities = ['/delivery', '/pos', '/billing', '/reports'];
  } else if (opts.role === 'SPECIALIST' || hasAppointments) {
    verticalPriorities = ['/appointments', '/pos', '/billing', '/reports'];
  }

  const priorityOrder = ['', '/orders', '/inventory', ...verticalPriorities];
  const byHref = new Map<string, T>();
  for (const item of visibleItems) {
    if (!byHref.has(item.href)) {
      byHref.set(item.href, item);
    }
  }

  const picked: Array<T & { shortLabel: string }> = [];
  const seen = new Set<string>();

  const pushItem = (item: T | undefined) => {
    if (!item || seen.has(item.href) || picked.length >= 4) return;
    seen.add(item.href);
    picked.push({
      ...item,
      shortLabel: SHORT_LABELS[item.href] || item.label.split(' ')[0] || item.label,
    });
  };

  for (const href of priorityOrder) {
    pushItem(byHref.get(href));
  }
  for (const item of visibleItems) {
    if (picked.length >= 4) break;
    pushItem(item);
  }

  return picked;
}

export function resolveAdminHeaderMeta(
  pathname: string,
  basePath: string,
  visibleItems: NavRouteMeta[]
): { title: string; parentHref: string | null } {
  const cleanPath = normalizeAdminPath(pathname);
  const cleanBase = normalizeAdminPath(basePath);

  if (!cleanPath || cleanPath === cleanBase) {
    return { title: 'Dashboard', parentHref: null };
  }

  const allHrefs = visibleItems.map((i) => i.href);
  const activeItem = visibleItems.find(
    (item) => item.href !== '' && isNavItemActive(cleanPath, cleanBase, item.href, allHrefs)
  );

  if (!activeItem) {
    return { title: 'Panel Administrativo', parentHref: null };
  }

  const itemPath = `${cleanBase}${activeItem.href}`;
  if (cleanPath === itemPath) {
    return { title: activeItem.label, parentHref: null };
  }

  const remainder = cleanPath.slice(itemPath.length);
  let title = activeItem.label;
  if (activeItem.href === '/orders') {
    title = 'Detalle de Pedido';
  } else if (activeItem.href === '/inventory') {
    title = 'Detalle de Producto';
  } else if (activeItem.href === '/cxc') {
    title = 'Cuenta por Cobrar';
  } else if (activeItem.href === '/appointments' && remainder === '/settings') {
    title = 'Ajustes de Agenda';
  } else if (activeItem.href === '/sales/quotes') {
    if (remainder === '/new') title = 'Nueva Cotización';
    else if (remainder.endsWith('/edit')) title = 'Editar Cotización';
    else title = 'Detalle de Cotización';
  }

  return { title, parentHref: itemPath };
}

function normalizeSearchText(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function filterNavItems<T extends NavRouteMeta>(items: T[], query: string): T[] {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return items;
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return items;

  return items.filter((item) => {
    const haystack = normalizeSearchText(
      [item.label, item.href, NAV_SYNONYMS[item.href] || '', ...(item.keywords || [])].join(' ')
    );
    return tokens.every((tok) => haystack.includes(tok));
  });
}
