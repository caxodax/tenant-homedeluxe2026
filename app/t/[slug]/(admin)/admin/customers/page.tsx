import Link from 'next/link';
import { requireTenantStaff } from '@/lib/auth/tenant-guard';
import { withTenantDb } from '@/lib/db';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ResponsiveDataView } from '@/components/ui/responsive-data-view';
import { Users, Phone, Mail, Search, MessageCircle, ShoppingBag } from 'lucide-react';
import { CustomersExportButton } from './customers-export-button';

const CUSTOMERS_PAGE_SIZE = 25;

export default async function CustomersPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ q?: string; page?: string }>;
}) {
  const { slug } = await params;
  const sp = searchParams ? await searchParams : {};
  const q = (sp.q || '').trim();
  const page = Math.max(1, parseInt(sp.page || '1', 10) || 1);
  const offset = (page - 1) * CUSTOMERS_PAGE_SIZE;

  const { tenant } = await requireTenantStaff(slug, 'customers');

  const { customers, totalCount } = await withTenantDb(tenant.db_schema_name, null, async (client) => {
    const values: unknown[] = [];
    let whereSql = '';
    if (q) {
      values.push(`%${q}%`);
      whereSql = `WHERE name ILIKE $1 OR phone ILIKE $1 OR email ILIKE $1 OR id_number ILIKE $1`;
    }

    const limitIdx = values.length + 1;
    const offsetIdx = values.length + 2;
    const res = await client.query<{
      id: string;
      full_name: string;
      phone: string | null;
      email: string | null;
      identification_number: string | null;
      created_at: string;
      _total_count: number;
    }>(
      `SELECT id,
              name AS full_name,
              phone,
              email,
              id_number AS identification_number,
              created_at,
              COUNT(*) OVER()::int AS _total_count
       FROM customers
       ${whereSql}
       ORDER BY created_at DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...values, CUSTOMERS_PAGE_SIZE, offset]
    );

    let total = Number(res.rows[0]?._total_count ?? 0);
    if (page > 1 && res.rows.length === 0) {
      const countRes = await client.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total FROM customers ${whereSql}`,
        values
      );
      total = Number(countRes.rows[0]?.total ?? 0);
    }

    return { customers: res.rows, totalCount: total };
  });

  const totalPages = Math.max(1, Math.ceil(totalCount / CUSTOMERS_PAGE_SIZE));
  const basePath = `/t/${slug}/admin/customers`;
  const buildPageHref = (nextPage: number) => {
    const qp = new URLSearchParams();
    if (q) qp.set('q', q);
    qp.set('page', String(nextPage));
    return `${basePath}?${qp.toString()}`;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200/60 dark:border-zinc-800/60">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Directorio de Clientes
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-zinc-400 mt-0.5">
            {totalCount} clientes registrados en mostrador y vitrina web.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <form method="GET" action={basePath} className="flex items-center gap-2 flex-1 sm:flex-initial">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                name="q"
                aria-label="Buscar cliente"
                defaultValue={q}
                placeholder="Buscar nombre, teléfono o documento..."
                className="w-full min-h-11 sm:min-h-0 sm:h-9 pl-9 pr-3 rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-base sm:text-xs text-slate-900 dark:text-white"
              />
            </div>
            <button
              type="submit"
              className="min-h-11 sm:min-h-0 sm:h-9 px-3.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-bold cursor-pointer"
            >
              Buscar
            </button>
            {q && (
              <Link
                href={basePath}
                className="min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-xl border border-slate-300 dark:border-zinc-700 text-xs font-semibold flex items-center text-slate-700 dark:text-zinc-300"
              >
                Limpiar
              </Link>
            )}
          </form>
          <CustomersExportButton customers={customers} slug={slug} />
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Historial de Clientes Registrados</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <ResponsiveDataView
            items={customers}
            getKey={(c) => c.id}
            emptyState={
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-zinc-800 py-10 px-4 text-center text-slate-400 dark:text-zinc-500 text-xs">
                {q
                  ? 'No hay clientes que coincidan con la búsqueda.'
                  : 'No hay clientes registrados aún. Se crearán automáticamente con las compras del POS y la Vitrina.'}
              </div>
            }
            renderDesktop={() => (
              <div className="rounded-xl border border-slate-200 dark:border-zinc-800 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 dark:bg-zinc-900/50 text-slate-600 dark:text-zinc-400">
                    <tr>
                      <th className="text-left text-xs font-medium px-4 py-3">Cliente</th>
                      <th className="text-left text-xs font-medium px-4 py-3">Documento / ID</th>
                      <th className="text-left text-xs font-medium px-4 py-3">Contacto</th>
                      <th className="text-left text-xs font-medium px-4 py-3">Fecha Registro</th>
                      <th className="text-right text-xs font-medium px-4 py-3">Pedidos</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                    {customers.map((c) => {
                      const ordersQuery = encodeURIComponent(
                        c.phone || c.identification_number || c.full_name
                      );
                      return (
                      <tr key={c.id} className="hover:bg-slate-50/50 dark:hover:bg-zinc-900/30">
                        <td className="px-4 py-3 font-medium text-slate-900 dark:text-white">
                          <div className="flex items-center gap-2">
                            <Users className="w-4 h-4 text-slate-400" />
                            <span>{c.full_name}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs font-mono text-slate-600 dark:text-zinc-400">
                          {c.identification_number || 'No especificado'}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 dark:text-zinc-400">
                          <div className="space-y-0.5">
                            {c.phone && (
                              <span className="flex items-center gap-1">
                                <Phone className="w-3 h-3 text-emerald-500" /> {c.phone}
                              </span>
                            )}
                            {c.email && (
                              <span className="flex items-center gap-1 text-slate-400">
                                <Mail className="w-3 h-3" /> {c.email}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-400 font-mono">
                          {new Date(c.created_at).toLocaleDateString('es-ES')}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Link
                            href={`/t/${slug}/admin/orders?q=${ordersQuery}`}
                            className="min-h-11 sm:min-h-8 px-3 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5"
                          >
                            <ShoppingBag className="w-3.5 h-3.5" />
                            <span>Ver pedidos</span>
                          </Link>
                        </td>
                      </tr>
                    );})}
                  </tbody>
                </table>
              </div>
            )}
            renderMobileCard={(c) => {
              const cleanPhone = (c.phone || '').replace(/\D/g, '');
              const ordersQuery = encodeURIComponent(
                c.phone || c.identification_number || c.full_name
              );
              return (
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-900/40 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-sm text-slate-950 dark:text-white truncate">
                        {c.full_name}
                      </p>
                      <p className="text-xs font-mono text-slate-600 dark:text-zinc-400 mt-0.5">
                        Doc: {c.identification_number || 'No especificado'}
                      </p>
                    </div>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 shrink-0">
                      {new Date(c.created_at).toLocaleDateString('es-ES')}
                    </span>
                  </div>

                  {c.email && (
                    <p className="text-xs text-slate-600 dark:text-zinc-400 flex items-center gap-1.5 truncate">
                      <Mail className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                      <span className="truncate">{c.email}</span>
                    </p>
                  )}

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {c.phone && (
                      <a
                        href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}
                        className="min-h-11 px-3 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold text-slate-800 dark:text-zinc-100 inline-flex items-center justify-center gap-1.5"
                      >
                        <Phone className="w-3.5 h-3.5 text-sky-600" /> Llamar
                      </a>
                    )}
                    {cleanPhone && (
                      <a
                        href={`https://wa.me/${cleanPhone}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-11 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                      >
                        <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                      </a>
                    )}
                    <Link
                      href={`/t/${slug}/admin/orders?q=${ordersQuery}`}
                      className={`min-h-11 px-3 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold text-slate-800 dark:text-zinc-100 inline-flex items-center justify-center gap-1.5 ${
                        c.phone ? 'col-span-2' : 'col-span-2'
                      }`}
                    >
                      <ShoppingBag className="w-3.5 h-3.5 text-amber-600" /> Ver pedidos
                    </Link>
                  </div>
                </div>
              );
            }}
          />

          {totalPages > 1 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 text-xs text-slate-600 dark:text-zinc-400">
              <div>
                Mostrando <strong className="text-slate-900 dark:text-white">{offset + 1}</strong> a{' '}
                <strong className="text-slate-900 dark:text-white">
                  {Math.min(offset + customers.length, totalCount)}
                </strong>{' '}
                de <strong className="text-slate-900 dark:text-white">{totalCount}</strong> clientes
              </div>
              <div className="flex items-center gap-2">
                {page > 1 ? (
                  <Link
                    href={buildPageHref(page - 1)}
                    className="min-h-11 sm:min-h-0 sm:h-8 px-3.5 rounded-lg border border-slate-300 dark:border-zinc-700 flex items-center text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-900"
                  >
                    Anterior
                  </Link>
                ) : (
                  <span className="min-h-11 sm:min-h-0 sm:h-8 px-3.5 rounded-lg border border-slate-200 dark:border-zinc-800 flex items-center text-xs opacity-50">
                    Anterior
                  </span>
                )}
                <span className="font-mono font-bold text-slate-900 dark:text-white px-2">
                  {page} / {totalPages}
                </span>
                {page < totalPages ? (
                  <Link
                    href={buildPageHref(page + 1)}
                    className="min-h-11 sm:min-h-0 sm:h-8 px-3.5 rounded-lg border border-slate-300 dark:border-zinc-700 flex items-center text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-900"
                  >
                    Siguiente
                  </Link>
                ) : (
                  <span className="min-h-11 sm:min-h-0 sm:h-8 px-3.5 rounded-lg border border-slate-200 dark:border-zinc-800 flex items-center text-xs opacity-50">
                    Siguiente
                  </span>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
