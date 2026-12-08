import {
  getStaffAllowedStoreIds,
  isGlobalStoreAccess,
  requireTenantStaff,
  resolveAccessibleStoreScope,
} from '@/lib/auth/tenant-guard';
import { withTenantDb } from '@/lib/db';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { IconBadge } from '@/components/ui/icon-badge';
import { ActionableAlert } from '@/components/ui/actionable-alert';
import { 
  DollarSign, ShoppingCart, Package, AlertTriangle, ArrowUpRight,
  Monitor, Users, ArrowRight, Eye, CheckCircle2, Clock
} from 'lucide-react';
import { SalesChart, TrendItem } from './components/sales-chart';
import Link from 'next/link';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

async function getDashboardData(schema: string, storeIds: string[] | null, allowedIds: string[], isGlobal: boolean) {
  return withTenantDb(schema, null, async (client) => {
    const storeParams = storeIds !== null ? [storeIds] : [];
    const storeFilter = storeIds !== null ? ` AND store_id = ANY($1::uuid[])` : '';
    const storesListSql =
      !isGlobal && allowedIds.length > 0
        ? client.query(`SELECT id, name FROM stores WHERE is_active = true AND id = ANY($1::uuid[]) ORDER BY is_default DESC, name ASC`, [allowedIds])
        : client.query(`SELECT id, name FROM stores WHERE is_active = true ORDER BY is_default DESC, name ASC`);

    const [todaySales, pendingOrders, lowStock, totalProducts, totalCustomers, settingsRes, trendRes, storesRes] =
      await Promise.all([
        client.query(
          `SELECT 
             COALESCE(SUM(total_primary), 0) as total,
             COALESCE(SUM(total_secondary), 0) as total_sec,
             COUNT(*) as count
           FROM orders 
           WHERE status != 'CANCELLED' 
             AND created_at >= CURRENT_DATE${storeFilter}`,
          storeParams
        ),
        client.query(
          `SELECT COUNT(*) as count 
           FROM orders 
           WHERE status IN ('CREATED', 'CONFIRMED', 'PREPARING', 'READY_FOR_PICKUP', 'EN_ROUTE')${storeFilter}`,
          storeParams
        ),
        client.query(
          `SELECT COUNT(*) as count
           FROM inventory inv
           JOIN products p ON p.id = inv.product_id
           JOIN stores s ON s.id = inv.store_id
           WHERE s.is_active = true
             AND p.is_active = true
             AND p.deleted_at IS NULL
             AND p.track_inventory = true
             ${storeIds !== null ? 'AND inv.store_id = ANY($1::uuid[])' : ''}
             AND (inv.quantity + inv.in_transit_quantity) <= inv.min_quantity`,
          storeParams
        ),
        client.query(`SELECT COUNT(*) as count FROM products WHERE is_active = true AND deleted_at IS NULL`),
        client.query(`SELECT COUNT(*) as count FROM customers`),
        client.query(`SELECT primary_currency, secondary_currency, exchange_rate FROM settings WHERE key = 'general' LIMIT 1`),
        client.query(
          `SELECT 
             DATE_TRUNC('day', created_at)::date as day,
             SUM(total_primary) as revenue,
             COUNT(*) as orders
           FROM orders
           WHERE status != 'CANCELLED'
             AND created_at >= now() - interval '7 days'${storeFilter}
           GROUP BY 1
           ORDER BY 1`,
          storeParams
        ),
        storesListSql,
      ]);

    const primaryCurrency = settingsRes.rows[0]?.primary_currency || 'USD';
    const secondaryCurrency = settingsRes.rows[0]?.secondary_currency || 'VES';
    const exchangeRate = parseFloat(settingsRes.rows[0]?.exchange_rate || '1.0');

    const todayPrimary = parseFloat(todaySales.rows[0]?.total || '0');
    let todaySec = parseFloat(todaySales.rows[0]?.total_sec || '0');
    if (todaySec <= 0 && todayPrimary > 0 && exchangeRate > 1) {
      todaySec = todayPrimary * exchangeRate;
    }

    const metrics = {
      todaySales: todayPrimary,
      todaySecondary: todaySec,
      primaryCurrency,
      secondaryCurrency,
      exchangeRate,
      todayOrders: parseInt(todaySales.rows[0]?.count || '0', 10),
      pendingOrders: parseInt(pendingOrders.rows[0]?.count || '0', 10),
      lowStock: parseInt(lowStock.rows[0]?.count || '0', 10),
      totalProducts: parseInt(totalProducts.rows[0]?.count || '0', 10),
      totalCustomers: parseInt(totalCustomers.rows[0]?.count || '0', 10),
    };

    const trend: TrendItem[] = trendRes.rows.map((r) => ({
      day: new Date(r.day).toLocaleDateString('es', { weekday: 'short' }),
      revenue: parseFloat(r.revenue || 0),
      orders: parseInt(r.orders || 0, 10),
    }));

    return { metrics, trend, stores: storesRes.rows as Array<{ id: string; name: string }> };
  });
}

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
  const scope = await resolveAccessibleStoreScope(ctx, sp.store_id, { allowConsolidated: true });
  const allowedIds = getStaffAllowedStoreIds(ctx);
  const isGlobal = isGlobalStoreAccess(ctx, allowedIds);
  const { metrics, trend, stores } = await getDashboardData(tenant.db_schema_name, scope.storeIds, allowedIds, isGlobal);
  const canSelectStore = (isGlobal && stores.length > 1) || allowedIds.length > 1;
  const activeStoreId = scope.mode === 'SINGLE' && scope.storeIds ? scope.storeIds[0] : 'ALL';

  const greeting = getGreeting(staff.full_name?.split(' ')[0] || 'Administrador');
  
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
              {new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-stone-950 dark:text-white tracking-tight">
            {greeting}
          </h1>
          <p className="text-xs sm:text-sm text-stone-600 dark:text-zinc-400 font-medium mt-1">
            Hay <strong className="text-stone-900 dark:text-zinc-200">{metrics.pendingOrders} pedidos en curso</strong> y <strong className="text-stone-900 dark:text-zinc-200">{metrics.lowStock} productos</strong> con alerta de inventario.
          </p>
        </div>

        {canSelectStore && stores.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 bg-white dark:bg-[#141416] p-1 rounded-xl border border-stone-200 dark:border-zinc-800 self-start">
            <Link
              href={`/t/${slug}/admin`}
              className={cn(
                'px-2.5 py-1.5 rounded-lg text-xs font-bold',
                activeStoreId === 'ALL'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-stone-700 dark:text-zinc-300 hover:bg-stone-100 dark:hover:bg-zinc-800'
              )}
            >
              Todas las sedes
            </Link>
            {stores.map((st) => (
              <Link
                key={st.id}
                href={`/t/${slug}/admin?store_id=${st.id}`}
                className={cn(
                  'px-2.5 py-1.5 rounded-lg text-xs font-bold',
                  activeStoreId === st.id
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-stone-700 dark:text-zinc-300 hover:bg-stone-100 dark:hover:bg-zinc-800'
                )}
              >
                {st.name}
              </Link>
            ))}
          </div>
        )}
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
            href={`/t/${slug}/admin/inventory`}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black transition shadow-xs shrink-0 cursor-pointer self-start sm:self-center"
          >
            <span>Ver Inventario Crítico</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}
      
      {/* 4 KPIs con Icon Badges suaves (Imagen 2) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard 
          label="Ventas Hoy" 
          value={`$${metrics.todaySales.toFixed(2)}`} 
          sublabel={metrics.todaySecondary > 0 ? `Bs. ${metrics.todaySecondary.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `${metrics.todayOrders} cobros hoy`}
          icon={<DollarSign className="w-5 h-5" />}
          badgeColor="emerald"
        />
        <KpiCard 
          label="Pedidos en Curso" 
          value={metrics.pendingOrders.toString()} 
          sublabel="Por despachar o retirar"
          icon={<ShoppingCart className="w-5 h-5" />}
          badgeColor="blue"
        />
        <KpiCard 
          label="Alertas de Stock" 
          value={metrics.lowStock.toString()} 
          sublabel={`De ${metrics.totalProducts} ítems activos`}
          icon={<AlertTriangle className="w-5 h-5" />}
          badgeColor="amber"
          alert={metrics.lowStock > 0}
        />
        <KpiCard 
          label="Catálogo Activo" 
          value={metrics.totalProducts.toString()} 
          sublabel={`${metrics.totalCustomers} clientes registrados`}
          icon={<Package className="w-5 h-5" />}
          badgeColor="purple"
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

              <ActionableAlert
                indicatorColor={metrics.lowStock > 0 ? 'amber' : 'emerald'}
                badgeColor={metrics.lowStock > 0 ? 'amber' : 'emerald'}
                icon={<Package className="w-4 h-4" />}
                title={metrics.lowStock > 0 ? `${metrics.lowStock} productos en stock crítico` : 'Inventario en orden'}
                description={metrics.lowStock > 0 ? 'Existencias por debajo del umbral mínimo configurado' : 'Todos los productos cuentan con existencias'}
                meta="Almacén"
                actionLabel="Reponer →"
                actionHref={`/t/${slug}/admin/inventory`}
              />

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
                {metrics.exchangeRate > 1 ? `Tasa: Bs. ${metrics.exchangeRate.toFixed(2)}` : 'Moneda: USD'}
              </span>
            </div>

            <div className="pt-4">
              <SalesChart 
                data={trend} 
                exchangeRate={metrics.exchangeRate} 
                secondaryCurrency={metrics.secondaryCurrency} 
              />
            </div>
          </Card>
        </div>
      </div>
      
      {/* Actividad Reciente: Pedidos con Status Pills y Icon Badges (Imagen 3) */}
      <RecentOrdersCard schema={tenant.db_schema_name} slug={slug} storeIds={scope.storeIds} />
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
}: {
  label: string;
  value: string;
  sublabel: string;
  icon: React.ReactNode;
  badgeColor?: 'emerald' | 'blue' | 'amber' | 'purple';
  alert?: boolean;
}) {
  return (
    <Card className={cn(
      'p-5 transition-all duration-200',
      alert && 'border-amber-400/60 ring-2 ring-amber-400/20'
    )}>
      <div className="flex items-center justify-between mb-3">
        <IconBadge color={badgeColor} size="md">
          {icon}
        </IconBadge>
        <span className="text-[10px] uppercase font-bold tracking-wider text-stone-600 dark:text-zinc-400">
          {label}
        </span>
      </div>
      <p className="text-2xl sm:text-3xl font-black text-stone-950 dark:text-white tracking-tight font-sans">
        {value}
      </p>
      <p className="text-xs font-medium text-stone-700 dark:text-zinc-300 mt-1 line-clamp-1">
        {sublabel}
      </p>
    </Card>
  );
}

async function RecentOrdersCard({ schema, slug, storeIds }: { schema: string; slug: string; storeIds: string[] | null }) {
  const { orders, exchangeRate } = await withTenantDb(schema, null, async (client) => {
    const ordersRes = await client.query(
      `SELECT order_number, customer_name, total_primary, total_primary as total_usd, total_secondary, exchange_rate_applied, status, created_at, id
       FROM orders
       ${storeIds !== null ? 'WHERE store_id = ANY($1::uuid[])' : ''}
       ORDER BY created_at DESC
       LIMIT 6`,
      storeIds !== null ? [storeIds] : []
    );
    const settingsRes = await client.query(`
      SELECT primary_currency, secondary_currency, exchange_rate FROM settings WHERE key = 'general' LIMIT 1
    `);
    const settingsRow = settingsRes.rows[0];
    const rate = settingsRow ? parseFloat(settingsRow.exchange_rate || '0') : 0;
    return { orders: ordersRes.rows, exchangeRate: rate };
  });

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
          className="text-xs font-bold text-stone-700 dark:text-zinc-300 hover:text-stone-950 dark:hover:text-white transition-colors"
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
              });

              return (
                <div
                  key={order.order_number}
                  className="flex items-center justify-between p-3 rounded-xl bg-stone-50/60 dark:bg-zinc-900/30 border border-stone-200/60 dark:border-zinc-800/60 hover:bg-stone-100/60 dark:hover:bg-zinc-900/60 transition-colors gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <IconBadge color="blue" size="sm">
                      <ShoppingCart className="w-3.5 h-3.5" />
                    </IconBadge>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-stone-950 dark:text-white font-mono truncate">
                        {order.order_number}
                      </p>
                      <p className="text-[11px] text-stone-600 dark:text-zinc-400 truncate">
                        {order.customer_name || 'Cliente mostrador'} · {displayDate}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 shrink-0">
                    <div className="text-right">
                      <span className="text-xs sm:text-sm font-bold text-stone-900 dark:text-white font-mono block">
                        ${parseFloat(order.total_usd).toFixed(2)}
                      </span>
                      {(() => {
                        const sec = parseFloat(order.total_secondary || '0');
                        const rawRate = parseFloat(order.exchange_rate_applied || '0');
                        const rate = rawRate > 1.01 ? rawRate : exchangeRate;
                        const displayBs = sec > 0 ? sec : (rate > 1.01 ? parseFloat(order.total_usd) * rate : 0);
                        if (displayBs > 0) {
                          return (
                            <span className="text-[10px] font-mono font-bold text-stone-500 dark:text-zinc-400 block">
                              Bs. {displayBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          );
                        }
                        return null;
                      })()}
                    </div>

                    <div>{getStatusBadge(order.status)}</div>

                    <Link
                      href={`/t/${slug}/admin/orders/${order.id}`}
                      className="p-1.5 rounded-lg text-stone-400 hover:text-stone-900 dark:hover:text-white hover:bg-stone-200/50 dark:hover:bg-zinc-800/50 transition-colors"
                      title="Ver detalle del pedido"
                    >
                      <Eye className="w-4 h-4" />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Card>
  );
}
