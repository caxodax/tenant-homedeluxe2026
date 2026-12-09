'use client';

import { createContext, useContext } from 'react';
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
import { usePendingOrdersBadge } from '@/components/admin/new-order-notification';
import { useLowStockCountBadge } from '@/components/admin/low-stock-notification';
import { useKdsActiveCountBadge, useDeliveryPendingCountBadge } from '@/components/admin/module-badges';
import type { IconBadgeColor } from '@/components/ui/icon-badge';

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
        hasPermission(role, item.permission, customPermissions) &&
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
}

const AdminNavBadgesContext = createContext<AdminNavBadges>({
  pendingOrders: 0,
  lowStockCount: 0,
  kdsCount: 0,
  deliveryCount: 0,
  isFoodServiceActive: false,
  isDeliveryActive: false,
});

/**
 * Ejecuta los hooks de polling de badges UNA sola vez en el shell Admin,
 * evitando duplicar x2 el tráfico de fondo entre SidebarNav y AdminMobileNav.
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
  const pendingOrders = usePendingOrdersBadge(slug);
  const lowStockCount = useLowStockCountBadge(slug);
  const kdsCount = useKdsActiveCountBadge(slug, isFoodServiceActive);
  const deliveryCount = useDeliveryPendingCountBadge(slug, isDeliveryActive);

  return (
    <AdminNavBadgesContext.Provider
      value={{
        pendingOrders,
        lowStockCount,
        kdsCount,
        deliveryCount,
        isFoodServiceActive,
        isDeliveryActive,
      }}
    >
      {children}
    </AdminNavBadgesContext.Provider>
  );
}

export function useAdminNavBadges(): AdminNavBadges {
  return useContext(AdminNavBadgesContext);
}
