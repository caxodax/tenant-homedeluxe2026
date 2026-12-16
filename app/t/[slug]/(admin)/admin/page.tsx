import {
  getStaffAllowedStoreIds,
  isGlobalStoreAccess,
  readPersistedAdminStoreId,
  requireTenantStaff,
  resolveAccessibleStoreScope,
} from '@/lib/auth/tenant-guard';
import {
  getAdminDashboardSnapshot,
  type RecentOrderSnapshotRow,
} from '@/lib/admin/dashboard-snapshot';
import { Card, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { IconBadge } from '@/components/ui/icon-badge';
import { ActionableAlert } from '@/components/ui/actionable-alert';
import {
  DollarSign, ShoppingCart, Package, AlertTriangle,
  Monitor, ArrowRight, ChevronRight, Users,
} from 'lucide-react';
import { SalesChart } from './components/sales-chart';
import Link from 'next/link';
import { hasPermission } from '@/lib/auth/rbac';
import { cn, formatPrimaryAmount, formatSecondaryAmount, getCurrencySymbol } from '@/lib/utils';

export const dynamic = 'force-dynamic';

function getGreeting(name: string) {
  return `Bienvenido, ${name}`;
}

export default async function TenantAdminDashboard({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ store_id?: string }>;
}) {
  const { slug } = await params;
  const sp = searchParams ? await searchParams : {};
  const ctx = await requireTenantStaff(slug, 'dashboard');
  const { tenant, staff } = ctx;
  const effectiveStoreParam = await readPersistedAdminStoreId(ctx, sp.store_id);
  const scope = await resolveAccessibleStoreScope(ctx, effectiveStoreParam, { allowConsolidated: true });
  const allowedIds = getStaffAllowedStoreIds(ctx);
  const isGlobal = isGlobalStoreAccess(ctx, allowedIds);
  const { metrics, trend, stores, recentOrders, timeZone } = await getAdminDashboardSnapshot(
    tenant.db_schema_name,
    scope.storeIds,
    allowedIds,
    isGlobal
  );

  const greeting = getGreeting(staff.full_name?.split(' ')[0] || 'Administrador');
  const hasSecondaryCurrency = Boolean(
    metrics.secondaryCurrency && metrics.secondaryCurrency !== metrics.primaryCurrency
  );
  const secondarySymbol = hasSecondaryCurrency ? getCurrencySymbol(metrics.secondaryCurrency) : '';
  const canViewReports = hasPermission(staff.role, 'reports', staff.custom_permissions);
  const canAccessPos =
    !tenant.hidden_modules?.includes('pos') &&
    hasPermission(staff.role, 'pos', staff.custom_permissions);
  
  return (
    <div className="space-y-6">
      {/* Cabecera del Dashboard - Editorial Warm */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2">
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-md border border-emerald-200/60 dark:border-emerald-800/40">
              ● Resumen Operativo
            </span>
            <span className="text-stone-300 dark:text-zinc-700">·</span>
            <span className="text-xs text-stone-500 dark:text-zinc-400 font-mono">
              {new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone })}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-stone-950 dark:text-white tracking-tight">
            {greeting}
          </h1>
          <p className="text-xs sm:text-sm text-stone-600 dark:text-zinc-400 font-medium mt-1">
            {metrics.lowStock > 0
              ? `Hay ${metrics.pendingOrders} pedidos en curso y ${metrics.todayOrders} cobros registrados hoy.`
              : <>Hay <strong className="text-stone-900 dark:text-zinc-200">{metrics.pendingOrders} pedidos en curso</strong> y <strong className="text-stone-900 dark:text-zinc-200">todo el inventario al día</strong>.</>}
          </p>
        </div>
      </div>

      {/* Accesos rápidos móvil 375px */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 md:hidden no-scrollbar">
        {canAccessPos && (
          <Link
            href={`/t/${slug}/pos`}
            className="min-h-11 px-3.5 rounded-xl bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 shadow-xs"
          >
            <Monitor className="w-4 h-4" />
            <span>Caja POS</span>
          </Link>
        )}
        <Link
          href={`/t/${slug}/admin/orders`}
          className="min-h-11 px-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 text-stone-800 dark:text-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
        >
          <ShoppingCart className="w-4 h-4 text-sky-600" />
          <span>Pedidos</span>
        </Link>
        <Link
          href={`/t/${slug}/admin/inventory`}
          className="min-h-11 px-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 text-stone-800 dark:text-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
        >
          <Package className="w-4 h-4 text-amber-600" />
          <span>Inventario</span>
        </Link>
        <Link
          href={`/t/${slug}/admin/customers`}
          className="min-h-11 px-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 text-stone-800 dark:text-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
        >
          <Users className="w-4 h-4 text-purple-600" />
          <span>Clientes</span>
        </Link>
      </div>

      {/* Banner de Notificación de Stock Mínimo en Dashboard (Impeccable Ultra) */}
      {metrics.lowStock > 0 && (
        <div className="p-4 sm:p-5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-amber-500 text-black flex items-center justify-center shrink-0 shadow-sm font-black">
              <AlertTriangle className="w-5 h-5 stroke-[2.5]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-mono font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-600 text-white shadow-2xs">
                  Atención Inmediata
                </span>
                <span className="text-xs font-bold text-amber-900 dark:text-amber-200">
                  {metrics.lowStock} {metrics.lowStock === 1 ? 'producto en riesgo de agotarse' : 'productos en riesgo de agotarse'}
                </span>
              </div>
              <p className="text-xs text-stone-600 dark:text-zinc-300 mt-1">
                Las existencias actuales alcanzaron o cayeron por debajo del stock mínimo fijado. Repón inventario para no detener ventas en caja ni en vitrina.
              </p>
            </div>
          </div>

          <Link
            href={`/t/${slug}/admin/inventory?filter=low_stock`}
            className="inline-flex items-center justify-center gap-2 min-h-11 sm:min-h-0 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black transition shadow-xs shrink-0 cursor-pointer self-start sm:self-center"
          >
            <span>Ver Inventario Crítico</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}
      
      {/* 4 KPIs 2x2 en móvil, clicables hacia su módulo */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <KpiCard 
          label="Ventas Hoy" 
          value={formatPrimaryAmount(metrics.todaySales, metrics.primaryCurrency)} 
          sublabel={
            hasSecondaryCurrency && metrics.todaySecondary > 0
              ? formatSecondaryAmount(metrics.todaySecondary, metrics.secondaryCurrency)
              : `${metrics.todayOrders} cobros hoy`
          }
          icon={<DollarSign className="w-5 h-5" />}
          badgeColor="emerald"
          href={canViewReports ? `/t/${slug}/admin/reports` : undefined}
        />
        <KpiCard 
          label="Pedidos en Curso" 
          value={metrics.pendingOrders.toString()} 
          sublabel="Por despachar o retirar"
          icon={<ShoppingCart className="w-5 h-5" />}
          badgeColor="blue"
          href={`/t/${slug}/admin/orders`}
        />
        <KpiCard 
          label="Alertas de Stock" 
          value={metrics.lowStock.toString()} 
          sublabel={`De ${metrics.totalProducts} ítems activos`}
          icon={<AlertTriangle className="w-5 h-5" />}
          badgeColor="amber"
          alert={metrics.lowStock > 0}
          href={`/t/${slug}/admin/inventory?filter=low_stock`}
        />
        <KpiCard 
          label="Catálogo Activo" 
          value={metrics.totalProducts.toString()} 
          sublabel={`${metrics.totalCustomers} clientes registrados`}
          icon={<Package className="w-5 h-5" />}
          badgeColor="purple"
          href={`/t/${slug}/admin/inventory`}
        />
      </div>

      {/* Grid 2 Columnas: Asuntos de Atención + Tendencia de Ventas */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Columna Izquierda: Asuntos que requieren atención (Imagen 2) */}
        <div className="lg:col-span-6 space-y-4">
          <Card className="p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-stone-100 dark:border-zinc-800">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-stone-700 dark:text-zinc-300 block">
                  PRIORIDAD OPERATIVA
                </span>
                <CardTitle className="text-base font-bold text-stone-950 dark:text-white mt-0.5">
                  Asuntos que requieren atención
                </CardTitle>
              </div>
              <Badge variant="neutral">
                {metrics.pendingOrders + (metrics.lowStock > 0 ? 1 : 0)} alertas
              </Badge>
            </div>

            <div className="space-y-3">
              <ActionableAlert
                indicatorColor={metrics.pendingOrders > 0 ? 'blue' : 'emerald'}
                badgeColor={metrics.pendingOrders > 0 ? 'blue' : 'emerald'}
                icon={<ShoppingCart className="w-4 h-4" />}
                title={metrics.pendingOrders > 0 ? `${metrics.pendingOrders} pedidos pendientes` : 'Pedidos al día'}
                description={metrics.pendingOrders > 0 ? 'Transacciones de caja o vitrina esperando atención' : 'No hay pedidos acumulados en cola'}
                meta="Mostrador y Web"
                actionLabel="Revisar →"
                actionHref={`/t/${slug}/admin/orders`}
              />

              {metrics.lowStock === 0 && (
                <ActionableAlert
                  indicatorColor="emerald"
                  badgeColor="emerald"
                  icon={<Package className="w-4 h-4" />}
                  title="Inventario en orden"
                  description="Todos los productos cuentan con existencias suficientes"
                  meta="Almacén"
                  actionLabel="Inventario →"
                  actionHref={`/t/${slug}/admin/inventory`}
                />
              )}

              {!tenant.hidden_modules?.includes('pos') && (
                <ActionableAlert
                  indicatorColor="purple"
                  badgeColor="purple"
                  icon={<Monitor className="w-4 h-4" />}
                  title="Facturación Mostrador (Caja)"
                  description="Terminal de facturación rápida y registro de ventas offline-first"
                  meta="Caja 01"
                  actionLabel="Abrir Caja →"
                  actionHref={`/t/${slug}/pos`}
                />
              )}
            </div>
          </Card>
        </div>

        {/* Columna Derecha: Gráfica de Tendencia de Ventas */}
        <div className="lg:col-span-6 space-y-4">
          <Card className="p-5 sm:p-6">
            <div className="flex items-center justify-between pb-3 border-b border-stone-100 dark:border-zinc-800">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-stone-700 dark:text-zinc-300 block">
                  RENDIMIENTO
                </span>
                <CardTitle className="text-base font-bold text-stone-950 dark:text-white mt-0.5">
                  Tendencia de Ventas (7 días)
                </CardTitle>
              </div>
              <span className="text-xs font-mono text-stone-500 dark:text-zinc-400 bg-stone-100 dark:bg-zinc-800 px-2.5 py-1 rounded-lg">
                {hasSecondaryCurrency && metrics.exchangeRate > 0
                  ? `Tasa: ${secondarySymbol} ${metrics.exchangeRate.toFixed(2)}`
                  : `Moneda: ${metrics.primaryCurrency}`}
              </span>
            </div>

            <div className="pt-4">
              <SalesChart 
                data={trend} 
                exchangeRate={metrics.exchangeRate} 
                primaryCurrency={metrics.primaryCurrency}
                secondaryCurrency={hasSecondaryCurrency ? metrics.secondaryCurrency : ''} 
              />
            </div>
          </Card>
        </div>
      </div>
      
      {/* Actividad Reciente: Pedidos con Status Pills y Icon Badges */}
      <RecentOrdersCard
        slug={slug}
        orders={recentOrders}
        exchangeRate={metrics.exchangeRate}
        primaryCurrency={metrics.primaryCurrency}
        secondaryCurrency={hasSecondaryCurrency ? metrics.secondaryCurrency : ''}
        timeZone={timeZone}
      />
    </div>
  );
}

function KpiCard({ 
  label, 
  value, 
  sublabel, 
  icon,
  badgeColor = 'emerald',
  alert,
  href,
}: {
  label: string;
  value: string;
  sublabel: string;
  icon: React.ReactNode;
  badgeColor?: 'emerald' | 'blue' | 'amber' | 'purple';
  alert?: boolean;
  href?: string;
}) {
  const card = (
    <Card className={cn(
      'p-4 sm:p-5 transition-all duration-200 h-full',
      href && 'hover:border-emerald-500/40 hover:shadow-md cursor-pointer',
      alert && 'border-amber-400/60 ring-2 ring-amber-400/20'
    )}>
      <div className="flex items-center justify-between gap-2 mb-2.5 sm:mb-3">
        <IconBadge color={badgeColor} size="md">
          {icon}
        </IconBadge>
        <span className="text-[10px] uppercase font-bold tracking-wider text-stone-600 dark:text-zinc-400 text-right leading-tight">
          {label}
        </span>
      </div>
      <p className="text-xl sm:text-3xl font-black text-stone-950 dark:text-white tracking-tight font-sans truncate">
        {value}
      </p>
      <p className="text-[11px] sm:text-xs font-medium text-stone-700 dark:text-zinc-300 mt-1 line-clamp-1">
        {sublabel}
      </p>
    </Card>
  );

  if (!href) return card;

  return (
    <Link
      href={href}
      className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
    >
      {card}
    </Link>
  );
}

function RecentOrdersCard({
  slug,
  orders,
  exchangeRate,
  primaryCurrency,
  secondaryCurrency,
  timeZone,
}: {
  slug: string;
  orders: RecentOrderSnapshotRow[];
  exchangeRate: number;
  primaryCurrency: string;
  secondaryCurrency: string;
  timeZone: string;
}) {
  const hasSecondary = Boolean(secondaryCurrency && secondaryCurrency !== primaryCurrency);

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'DELIVERED':
        return <Badge variant="success">Entregado</Badge>;
      case 'CONFIRMED':
        return <Badge variant="info">Confirmado</Badge>;
      case 'PREPARING':
        return <Badge variant="purple">Preparando</Badge>;
      case 'READY_FOR_PICKUP':
        return <Badge variant="info">Por retirar</Badge>;
      case 'EN_ROUTE':
        return <Badge variant="info">En camino</Badge>;
      case 'PENDING_PAYMENT_VERIFICATION':
        return <Badge variant="warning">Por verificar</Badge>;
      case 'CANCELLED':
        return <Badge variant="danger">Cancelado</Badge>;
      default:
        return <Badge variant="neutral">Recibido</Badge>;
    }
  };
  
  return (
    <Card className="p-5 sm:p-6 space-y-4">
      <div className="flex items-center justify-between pb-3 border-b border-stone-100 dark:border-zinc-800">
        <div>
          <span className="text-[10px] font-extrabold uppercase tracking-wider text-stone-700 dark:text-zinc-300 block">
            ÚLTIMOS MOVIMIENTOS
          </span>
          <CardTitle className="text-base font-bold text-stone-950 dark:text-white mt-0.5">
            Actividad Reciente
          </CardTitle>
        </div>
        <Link
          href={`/t/${slug}/admin/orders`}
          className="min-h-11 sm:min-h-0 inline-flex items-center text-xs font-bold text-stone-700 dark:text-zinc-300 hover:text-stone-950 dark:hover:text-white transition-colors"
        >
          Ver todos los pedidos →
        </Link>
      </div>

      <div>
        {orders.length === 0 ? (
          <div className="py-12 flex flex-col items-center justify-center text-center">
            <div className="w-10 h-10 rounded-xl bg-stone-100 dark:bg-zinc-800 flex items-center justify-center text-stone-400 mb-2">
              <ShoppingCart className="w-5 h-5" />
            </div>
            <p className="text-xs text-stone-500 dark:text-zinc-400 font-medium">Aún no hay transacciones registradas</p>
            <p className="text-[11px] text-stone-400 dark:text-zinc-600 mt-0.5">Aparecerán aquí en cuanto comiences a cobrar en Caja</p>
          </div>
        ) : (
          <div className="space-y-2">
            {orders.map((order) => {
              const displayDate = new Date(order.created_at).toLocaleDateString('es-ES', {
                day: '2-digit',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
                timeZone,
              });

              return (
                <Link
                  key={order.order_number}
                  href={`/t/${slug}/admin/orders/${order.id}`}
                  className="block p-3 sm:p-3.5 rounded-xl bg-stone-50/70 dark:bg-zinc-900/35 border border-stone-200/70 dark:border-zinc-800/70 hover:border-emerald-500/40 hover:bg-stone-100/70 dark:hover:bg-zinc-900/60 transition-colors space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="text-xs sm:text-sm font-black text-stone-950 dark:text-white font-mono">
                        {order.order_number}
                      </span>
                      {getStatusBadge(order.status)}
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-xs sm:text-sm font-black text-stone-900 dark:text-white font-mono block">
                        {formatPrimaryAmount(parseFloat(order.total_usd), primaryCurrency)}
                      </span>
                      {(() => {
                        if (!hasSecondary) return null;
                        const sec = parseFloat(order.total_secondary || '0');
                        const rawRate = parseFloat(order.exchange_rate_applied || '0');
                        const rate = rawRate > 1.01 ? rawRate : exchangeRate;
                        const displaySec = sec > 0 ? sec : (rate > 1.01 ? parseFloat(order.total_usd) * rate : 0);
                        if (displaySec > 0) {
                          return (
                            <span className="text-[10px] font-mono font-bold text-stone-500 dark:text-zinc-400 block">
                              {formatSecondaryAmount(displaySec, secondaryCurrency)}
                            </span>
                          );
                        }
                        return null;
                      })()}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs text-stone-600 dark:text-zinc-400">
                    <p className="truncate min-w-0 font-medium">
                      {order.customer_name || 'Cliente mostrador'} · {displayDate}
                    </p>
                    <ChevronRight className="w-4 h-4 text-stone-400 shrink-0" />
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </Card>
  );
}
