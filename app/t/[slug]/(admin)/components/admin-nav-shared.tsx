'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  ShoppingCart,
  Package,
  Monitor,
  Users,
  BarChart3,
  Settings,
  ShieldCheck,
  Tag,
  Coins,
  Bike,
  UtensilsCrossed,
  ChefHat,
  FileText,
  FileCheck2,
  Briefcase,
  Receipt,
  Truck,
  Banknote,
  Store,
  ArrowLeftRight,
  Landmark,
  Layers,
  CalendarClock,
} from 'lucide-react';
import { hasPermission, type CoreModuleId, type TenantPermission } from '@/lib/auth/rbac';
import type { IconBadgeColor } from '@/components/ui/icon-badge';
import { ADMIN_STORE_EVENT } from '@/lib/admin/admin-shell-logic';

export const TENANT_LOW_STOCK_DOM_EVENT = 'marketos:low-stock-updated';
const NAV_BADGES_POLL_MS = 90_000;
const NAV_BADGES_COOLDOWN_MS = 15_000;

export interface NavItem {
  label: string;
  href: string;
  icon: typeof LayoutDashboard;
  permission: TenantPermission;
  badgeColor: IconBadgeColor;
  plugin?: string;
  coreModule?: CoreModuleId;
}

export interface NavSection {
  title: string;
  items: NavItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    title: 'OPERACIÓN',
    items: [
      { label: 'Dashboard', href: '', icon: LayoutDashboard, permission: 'dashboard', badgeColor: 'emerald' },
      { label: 'Pedidos', href: '/orders', icon: ShoppingCart, permission: 'orders', badgeColor: 'blue' },
      { label: 'Facturación', href: '/billing', icon: FileCheck2, permission: 'orders', badgeColor: 'emerald' },
      { label: 'Cotizaciones', href: '/sales/quotes', icon: FileText, permission: 'quotes', badgeColor: 'blue', plugin: 'sales_team' },
      { label: 'CxC / Crédito', href: '/cxc', icon: Receipt, permission: 'cxc', badgeColor: 'blue', plugin: 'credit_cxc' },
      { label: 'CxP / Proveedores', href: '/cxp', icon: Truck, permission: 'finance', badgeColor: 'purple', plugin: 'payables_cxp' },
      { label: 'Cocina (KDS)', href: '/kds', icon: ChefHat, permission: 'orders', badgeColor: 'amber', plugin: 'food_service' },
      { label: 'Salón & Mesas', href: '/food-service', icon: UtensilsCrossed, permission: 'pos', badgeColor: 'amber', plugin: 'food_service' },
      { label: 'Delivery', href: '/delivery', icon: Bike, permission: 'orders', badgeColor: 'emerald', plugin: 'delivery_fleet' },
      { label: 'Agenda & Citas', href: '/appointments', icon: CalendarClock, permission: 'appointments', badgeColor: 'emerald', plugin: 'appointments_booking' },
      { label: 'Caja', href: '/pos', icon: Monitor, permission: 'pos', badgeColor: 'amber', coreModule: 'pos' },
    ],
  },
  {
    title: 'CATÁLOGO & CLIENTES',
    items: [
      { label: 'Inventario', href: '/inventory', icon: Package, permission: 'inventory', badgeColor: 'purple' },
      { label: 'Lotes & Vencimientos', href: '/inventory/batches', icon: Layers, permission: 'inventory', badgeColor: 'purple', plugin: 'inventory_batches' },
      { label: 'Traslados', href: '/transfers', icon: ArrowLeftRight, permission: 'inventory', badgeColor: 'purple' },
      { label: 'Categorías', href: '/categories', icon: Tag, permission: 'inventory', badgeColor: 'purple' },
      { label: 'Clientes', href: '/customers', icon: Users, permission: 'customers', badgeColor: 'stone', coreModule: 'customers' },
    ],
  },
  {
    title: 'ADMINISTRACIÓN',
    items: [
      { label: 'Tasas (BCV)', href: '/rates', icon: Coins, permission: 'settings', badgeColor: 'emerald', plugin: 'local_venezuela' },
      { label: 'Reportes', href: '/reports', icon: BarChart3, permission: 'reports', badgeColor: 'emerald', coreModule: 'reports' },
      { label: 'Tesorería', href: '/treasury', icon: Landmark, permission: 'finance', badgeColor: 'emerald' },
      { label: 'Nómina & Personal', href: '/payroll', icon: Banknote, permission: 'finance', badgeColor: 'rose', plugin: 'payroll_hr' },
      { label: 'Equipo & Roles', href: '/staff', icon: ShieldCheck, permission: 'staff', badgeColor: 'rose' },
      { label: 'Vendedores', href: '/sales/reps', icon: Briefcase, permission: 'staff', badgeColor: 'purple', plugin: 'sales_team' },
      { label: 'Sucursales', href: '/stores', icon: Store, permission: 'settings', badgeColor: 'stone' },
      { label: 'Configuración', href: '/settings', icon: Settings, permission: 'settings', badgeColor: 'stone' },
    ],
  },
];

export function getVisibleNavSections(opts: {
  role: string;
  customPermissions?: string[] | null;
  activePlugins?: string[];
  hiddenModules?: string[];
  tablesEnabled?: boolean;
  canManageStores?: boolean;
  canManageTransfers?: boolean;
  canManageTreasury?: boolean;
}): NavSection[] {
  const {
    role,
    customPermissions,
    activePlugins,
    hiddenModules = [],
    tablesEnabled = true,
    canManageStores = false,
    canManageTransfers = false,
    canManageTreasury = false,
  } = opts;

  return NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter(
      (item) =>
        (hasPermission(role, item.permission, customPermissions) ||
          (item.href === '/billing' && hasPermission(role, 'reports', customPermissions))) &&
        (!item.plugin || Boolean(activePlugins && activePlugins.includes(item.plugin))) &&
        (!item.coreModule || !hiddenModules.includes(item.coreModule)) &&
        !(item.href === '/food-service' && tablesEnabled === false) &&
        !(item.href === '/stores' && !canManageStores) &&
        !(item.href === '/transfers' && !canManageTransfers) &&
        !(item.href === '/treasury' && !canManageTreasury) &&
        !(item.href === '/billing' && (role === 'KITCHEN' || role === 'DELIVERY'))
    ),
  })).filter((section) => section.items.length > 0);
}

export interface AdminNavBadges {
  pendingOrders: number;
  lowStockCount: number;
  kdsCount: number;
  deliveryCount: number;
  isFoodServiceActive: boolean;
  isDeliveryActive: boolean;
  refreshBadges: (opts?: { force?: boolean }) => Promise<void>;
  setLowStockCount: (count: number) => void;
}

const noopRefresh = async () => {};
const noopSetLowStock = () => {};

const AdminNavBadgesContext = createContext<AdminNavBadges>({
  pendingOrders: 0,
  lowStockCount: 0,
  kdsCount: 0,
  deliveryCount: 0,
  isFoodServiceActive: false,
  isDeliveryActive: false,
  refreshBadges: noopRefresh,
  setLowStockCount: noopSetLowStock,
});

declare global {
  interface Window {
    __marketosPendingOrders?: Record<string, number>;
    __marketosLowStock?: Record<string, number>;
  }
}

/**
 * Ejecuta UNA única consulta agregada (`/nav-badges`) en el shell Admin cada 90s
 * solo cuando la pestaña está visible y con cooldown mínimo de 15s en focus/visibilitychange.
 */
export function AdminNavBadgesProvider({
  slug,
  activePlugins,
  children,
}: {
  slug: string;
  activePlugins?: string[];
  children: React.ReactNode;
}) {
  const isFoodServiceActive = Boolean(activePlugins?.includes('food_service'));
  const isDeliveryActive = Boolean(activePlugins?.includes('delivery_fleet'));

  const [counts, setCounts] = useState<{
    pendingOrders: number;
    lowStockCount: number;
    kdsCount: number;
    deliveryCount: number;
  }>(() => ({
    pendingOrders:
      typeof window !== 'undefined' && window.__marketosPendingOrders?.[slug] !== undefined
        ? window.__marketosPendingOrders[slug]
        : 0,
    lowStockCount:
      typeof window !== 'undefined' && window.__marketosLowStock?.[slug] !== undefined
        ? window.__marketosLowStock[slug]
        : 0,
    kdsCount: 0,
    deliveryCount: 0,
  }));

  const lastFetchedAtRef = useRef(0);
  const inFlightRef = useRef<Promise<void> | null>(null);

  const setLowStockCount = useCallback(
    (nextCount: number) => {
      const normalized = Math.max(0, Number(nextCount || 0));
      setCounts((prev) => ({ ...prev, lowStockCount: normalized }));
      if (typeof window !== 'undefined') {
        window.__marketosLowStock = window.__marketosLowStock || {};
        window.__marketosLowStock[slug] = normalized;
      }
    },
    [slug]
  );

  const refreshBadges = useCallback(
    async (opts?: { force?: boolean }) => {
      if (!slug) return;
      const now = Date.now();
      if (!opts?.force && now - lastFetchedAtRef.current < NAV_BADGES_COOLDOWN_MS) {
        return;
      }
      if (inFlightRef.current) {
        return inFlightRef.current;
      }

      const task = (async () => {
        try {
          const res = await fetch(`/api/admin/${slug}/nav-badges`, { cache: 'no-store' });
          if (!res.ok) return;
          const data = (await res.json()) as {
            pendingOrders?: number;
            lowStockCount?: number;
            kdsActiveCount?: number;
            deliveryPendingCount?: number;
          };
          const pendingOrders = Number(data.pendingOrders || 0);
          const lowStockCount = Number(data.lowStockCount || 0);
          const kdsCount = Number(data.kdsActiveCount || 0);
          const deliveryCount = Number(data.deliveryPendingCount || 0);
          lastFetchedAtRef.current = Date.now();

          if (typeof window !== 'undefined') {
            window.__marketosPendingOrders = window.__marketosPendingOrders || {};
            window.__marketosPendingOrders[slug] = pendingOrders;
            window.__marketosLowStock = window.__marketosLowStock || {};
            window.__marketosLowStock[slug] = lowStockCount;
          }

          setCounts({ pendingOrders, lowStockCount, kdsCount, deliveryCount });
        } catch {
          // Silencioso ante fallas temporales de red
        } finally {
          inFlightRef.current = null;
        }
      })();

      inFlightRef.current = task;
      return task;
    },
    [slug]
  );

  useEffect(() => {
    lastFetchedAtRef.current = 0;
    void refreshBadges({ force: true });

    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshBadges();
      }
    }, NAV_BADGES_POLL_MS);

    const handleVisibleReturn = () => {
      if (document.visibilityState === 'visible') {
        void refreshBadges();
      }
    };

    const handleLowStockDom = (ev: Event) => {
      const custom = ev as CustomEvent<{ slug?: string; count?: number }>;
      if (custom.detail?.slug === slug && typeof custom.detail.count === 'number') {
        setLowStockCount(custom.detail.count);
      }
    };

    const handleStoreChanged = (ev: Event) => {
      const custom = ev as CustomEvent<{ slug?: string }>;
      if (custom.detail?.slug === slug.toLowerCase().trim()) {
        void refreshBadges({ force: true });
      }
    };

    window.addEventListener('focus', handleVisibleReturn);
    document.addEventListener('visibilitychange', handleVisibleReturn);
    window.addEventListener(TENANT_LOW_STOCK_DOM_EVENT, handleLowStockDom);
    window.addEventListener(ADMIN_STORE_EVENT, handleStoreChanged);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleVisibleReturn);
      document.removeEventListener('visibilitychange', handleVisibleReturn);
      window.removeEventListener(TENANT_LOW_STOCK_DOM_EVENT, handleLowStockDom);
      window.removeEventListener(ADMIN_STORE_EVENT, handleStoreChanged);
    };
  }, [slug, refreshBadges, setLowStockCount]);

  const contextValue = useMemo<AdminNavBadges>(
    () => ({
      pendingOrders: counts.pendingOrders,
      lowStockCount: counts.lowStockCount,
      kdsCount: isFoodServiceActive ? counts.kdsCount : 0,
      deliveryCount: isDeliveryActive ? counts.deliveryCount : 0,
      isFoodServiceActive,
      isDeliveryActive,
      refreshBadges,
      setLowStockCount,
    }),
    [counts, isFoodServiceActive, isDeliveryActive, refreshBadges, setLowStockCount]
  );

  return (
    <AdminNavBadgesContext.Provider value={contextValue}>
      {children}
    </AdminNavBadgesContext.Provider>
  );
}

export function useAdminNavBadges(): AdminNavBadges {
  return useContext(AdminNavBadgesContext);
}

export function getNavBadgeMeta(
  href: string,
  badges: AdminNavBadges
): { count: number; colorClass: string; title: string } | null {
  if (href === '/orders' && badges.pendingOrders > 0) {
    return {
      count: badges.pendingOrders,
      colorClass: 'bg-rose-600',
      title: `${badges.pendingOrders} pedidos pendientes de verificación`,
    };
  }
  if (href === '/inventory' && badges.lowStockCount > 0) {
    return {
      count: badges.lowStockCount,
      colorClass: 'bg-amber-500',
      title: `${badges.lowStockCount} productos con stock crítico`,
    };
  }
  if (href === '/kds' && badges.isFoodServiceActive && badges.kdsCount > 0) {
    return {
      count: badges.kdsCount,
      colorClass: 'bg-amber-500',
      title: `${badges.kdsCount} comandas en cocina`,
    };
  }
  if (href === '/delivery' && badges.isDeliveryActive && badges.deliveryCount > 0) {
    return {
      count: badges.deliveryCount,
      colorClass: 'bg-emerald-600',
      title: `${badges.deliveryCount} envíos pendientes de asignación`,
    };
  }
  return null;
}
