'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  parseEnumParam,
  parsePositiveIntParam,
  useUrlQuerySync,
} from '@/lib/ui/use-url-query-state';
import { 
  FileText, 
  Plus, 
  Search, 
  Filter, 
  Share2, 
  Copy, 
  CheckCircle, 
  XCircle, 
  Clock, 
  ChevronRight, 
  Calendar, 
  User, 
  Phone, 
  DollarSign, 
  ArrowRight, 
  AlertCircle,
  Eye,
  Edit3,
  Check,
  Send,
  MoreVertical,
  ShoppingBag,
  RefreshCw,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { ROLE_LABELS_ES, type StaffRole } from '@/lib/auth/rbac';
import { getCurrencySymbol } from '@/lib/utils';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
<<<<<<< ours
=======
import { ResponsiveDataView } from '@/components/ui/responsive-data-view';
>>>>>>> theirs

export interface QuoteItemRow {
  id: string;
  quote_number: string;
  sales_rep_id: string;
  sales_rep_name: string | null;
  customer_id: string | null;
  customer_name: string;
  customer_id_number: string | null;
  customer_whatsapp: string;
  customer_email: string | null;
  status: 'DRAFT' | 'SENT' | 'ACCEPTED' | 'CONVERTED' | 'REJECTED' | 'EXPIRED';
  items_subtotal_primary: string | number;
  additional_services_primary: string | number;
  additional_services_note: string | null;
  subtotal_primary: string | number;
  discount_primary: string | number;
  tax_primary: string | number;
  total_primary: string | number;
  total_secondary: string | number | null;
  exchange_rate_applied: string | number | null;
  internal_notes: string | null;
  customer_notes: string | null;
  expires_at: string | null;
  converted_order_id: string | null;
  converted_order_number: string | null;
  created_at: string;
  updated_at: string;
  items_count: number;
}

const STATUS_MAP: Record<string, { label: string; className: string }> = {
  DRAFT: { label: 'Borrador', className: 'bg-stone-100 text-stone-700 border-stone-300 dark:bg-zinc-800 dark:text-zinc-300' },
  SENT: { label: 'Enviada', className: 'bg-blue-50 text-blue-700 border-blue-300 dark:bg-blue-950/40 dark:text-blue-300' },
  ACCEPTED: { label: 'Aceptada', className: 'bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-300' },
  CONVERTED: { label: 'Convertida (Pedido)', className: 'bg-purple-50 text-purple-700 border-purple-300 dark:bg-purple-950/40 dark:text-purple-300' },
  REJECTED: { label: 'Rechazada', className: 'bg-rose-50 text-rose-700 border-rose-300 dark:bg-rose-950/40 dark:text-rose-300' },
  EXPIRED: { label: 'Expirada', className: 'bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300' },
};

export function QuotesManager({
  slug,
  currentUser,
  isPluginActive,
  salesReps,
  businessName = 'Nuestro comercio',
  primaryCurrency,
  secondaryCurrency,
  exchangeRate,
}: {
  slug: string;
  currentUser: { id: string; role: string; full_name: string };
  isPluginActive: boolean;
  salesReps: Array<{ id: string; full_name: string; email: string; role: string }>;
  businessName?: string;
  primaryCurrency: string;
  secondaryCurrency: string;
  exchangeRate: number;
}) {
  const searchParams = useSearchParams();
  const initialQ = searchParams.get('q') ?? '';
  const [quotes, setQuotes] = useState<QuoteItemRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState(initialQ);
  const [debouncedSearch, setDebouncedSearch] = useState(initialQ.trim());
  const [pendingConvertQuote, setPendingConvertQuote] = useState<{ id: string; quoteNumber: string } | null>(null);
  const [convertingQuote, setConvertingQuote] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>(() =>
    parseEnumParam(
      searchParams.get('status'),
      ['ALL', 'DRAFT', 'SENT', 'ACCEPTED', 'CONVERTED', 'REJECTED', 'EXPIRED'] as const,
      'ALL'
    )
  );
  const [repFilter, setRepFilter] = useState(() => searchParams.get('rep') || 'ALL');
  const [page, setPage] = useState(() => parsePositiveIntParam(searchParams.get('page'), 1));
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === debouncedSearch) return;
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
      setPage((prev) => (prev === 1 ? prev : 1));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search, debouncedSearch]);

  useUrlQuerySync(
    { status: statusFilter, rep: repFilter, q: debouncedSearch, page },
    { status: 'ALL', rep: 'ALL', q: '', page: 1 }
  );

  const fetchQuotes = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setLoadError(null);
    try {
      const sp = new URLSearchParams();
      if (statusFilter !== 'ALL') sp.set('status', statusFilter);
      if (repFilter !== 'ALL') sp.set('rep_id', repFilter);
      if (debouncedSearch) sp.set('search', debouncedSearch);
      sp.set('page', String(page));
      sp.set('pageSize', '15');

      const res = await fetch(`/api/admin/${slug}/sales/quotes?${sp.toString()}`, {
        signal: controller.signal,
      });
      if (!res.ok) throw new Error('Error al cargar cotizaciones');
      const data = await res.json();
      if (controller.signal.aborted) return;

      setQuotes(data.quotes || []);
      setTotalPages(data.pagination?.totalPages || 1);
      setTotalCount(data.pagination?.total || 0);
    } catch (err) {
      if ((err instanceof DOMException && err.name === 'AbortError') || controller.signal.aborted) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Error de conexión';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [slug, statusFilter, repFilter, debouncedSearch, page]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void fetchQuotes();
    });
    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, [fetchQuotes]);

  const handleStatusChange = async (quoteId: string, newStatus: string) => {
    try {
      const res = await fetch(`/api/admin/${slug}/sales/quotes/${quoteId}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al actualizar estado');

      toast.success(`Estado actualizado a ${STATUS_MAP[newStatus]?.label || newStatus}`);
      fetchQuotes();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al cambiar estado');
    }
  };

  const handleDuplicate = async (quoteId: string) => {
    try {
      const res = await fetch(`/api/admin/${slug}/sales/quotes/${quoteId}/duplicate`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al duplicar');

      toast.success(`Cotización duplicada con éxito (${data.quote_number})`);
      fetchQuotes();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al duplicar');
    }
  };

  const handleConvertToOrder = (quoteId: string, quoteNumber: string) => {
    setPendingConvertQuote({ id: quoteId, quoteNumber });
  };

  const executeConvertToOrder = async () => {
    if (!pendingConvertQuote) return;
    setConvertingQuote(true);
    try {
      const res = await fetch(`/api/admin/${slug}/sales/quotes/${pendingConvertQuote.id}/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al convertir');

      toast.success(`¡Pedido ${data.order_number} creado con éxito desde la cotización!`);
      setPendingConvertQuote(null);
      fetchQuotes();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al convertir en pedido');
    } finally {
      setConvertingQuote(false);
    }
  };

  const buildWhatsAppLink = (quote: QuoteItemRow) => {
    const phone = quote.customer_whatsapp.replace(/\D/g, '');
    const total = parseFloat(String(quote.total_primary)).toFixed(2);
    const secTotal = exchangeRate > 0 ? (parseFloat(String(quote.total_primary)) * exchangeRate).toFixed(2) : null;
    
    let msg = `Hola *${quote.customer_name}*, te compartimos tu cotización *${quote.quote_number}* de *${businessName}*:\n\n`;
    msg += `📄 *Total:* ${getCurrencySymbol(primaryCurrency)}${total} ${primaryCurrency}`;
    if (secTotal && secondaryCurrency && secondaryCurrency !== primaryCurrency) {
      msg += ` (${getCurrencySymbol(secondaryCurrency)} ${secTotal})`;
    }
    msg += `\n📦 *Productos:* ${quote.items_count} ítem(s)\n`;
    if (quote.expires_at) {
      const expDate = new Date(quote.expires_at).toLocaleDateString('es-ES');
      msg += `⏳ *Válido hasta:* ${expDate}\n`;
    }
    msg += `\nPuedes ver el detalle completo en este enlace o escribirnos para confirmar tu pedido.\n¡Estamos a tu orden!`;

    return `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-stone-950 dark:text-white tracking-tight">
            Cotizaciones & Preórdenes
          </h1>
          <p className="text-sm text-stone-600 dark:text-zinc-400 mt-1">
            Genera presupuestos con validez comercial, envíalos directo a WhatsApp y conviértelos a ventas en 1 click.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link href={`/t/${slug}/admin/sales/reps`}>
            <Button variant="outline" className="min-h-11 sm:min-h-0 sm:h-9 text-xs font-semibold">
              <User className="w-4 h-4 mr-1.5" />
              Ver Vendedores
            </Button>
          </Link>
          <Link href={`/t/${slug}/admin/sales/quotes/new`}>
            <Button className="min-h-11 sm:min-h-0 sm:h-9 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs">
              <Plus className="w-4 h-4 mr-1.5" />
              Nueva Cotización
            </Button>
          </Link>
        </div>
      </div>

      {!isPluginActive && (
        <div className="p-4 rounded-2xl border border-amber-300 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 flex items-start justify-between gap-3 text-amber-900 dark:text-amber-200 text-sm">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Módulo Vendedores y Comisiones inactivo</p>
              <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5">
                Para que las cotizaciones puedan convertirse en órdenes y liquidar comisiones, activa el plugin.
              </p>
            </div>
          </div>
          <Link href={`/t/${slug}/admin/settings?tab=plugins`}>
            <Button size="sm" className="min-h-11 sm:min-h-0 sm:h-9 bg-amber-600 hover:bg-amber-700 text-white text-xs shrink-0">
              Activar Plugin
              <ArrowRight className="w-3.5 h-3.5 ml-1" />
            </Button>
          </Link>
        </div>
      )}

      {/* Barra de Filtros */}
      <div className="p-4 rounded-2xl border border-stone-200/80 dark:border-zinc-800/80 bg-white dark:bg-[#141416] space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
          {/* Buscador */}
          <div className="relative sm:col-span-2">
            <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              type="text"
              placeholder="Buscar por correlativo COT-, cliente o WhatsApp..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
              }}
              className="pl-9 min-h-11 sm:min-h-0 sm:h-10 sm:text-xs"
            />
          </div>

          {/* Filtro Estado */}
          <div>
            <select
              aria-label="Filtrar cotizaciones por estado"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="w-full min-h-11 sm:min-h-0 sm:h-10 px-3 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-base sm:text-xs font-medium text-stone-900 dark:text-zinc-100"
            >
              <option value="ALL">Todos los Estados</option>
              <option value="DRAFT">Borradores</option>
              <option value="SENT">Enviadas</option>
              <option value="ACCEPTED">Aceptadas</option>
              <option value="CONVERTED">Convertidas a Pedido</option>
              <option value="EXPIRED">Expiradas</option>
              <option value="REJECTED">Rechazadas</option>
            </select>
          </div>

          {/* Filtro Vendedor */}
          <div>
            <select
              aria-label="Filtrar cotizaciones por vendedor"
              value={repFilter}
              onChange={(e) => {
                setRepFilter(e.target.value);
                setPage(1);
              }}
              className="w-full min-h-11 sm:min-h-0 sm:h-10 px-3 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-base sm:text-xs font-medium text-stone-900 dark:text-zinc-100"
            >
              <option value="ALL">Todos los Vendedores</option>
              {salesReps.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.full_name} ({ROLE_LABELS_ES[r.role as StaffRole] || r.role})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Lista de Cotizaciones */}
      {loading ? (
        <div className="p-12 text-center text-xs text-stone-500 dark:text-zinc-400">
          Cargando cotizaciones...
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="p-8 text-center rounded-2xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20 space-y-3"
        >
          <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
          <div>
            <h3 className="font-bold text-stone-900 dark:text-white text-sm">No se pudieron cargar las cotizaciones</h3>
            <p className="text-xs text-stone-500 dark:text-zinc-400 mt-1">{loadError}</p>
          </div>
          <Button
            type="button"
            onClick={() => void fetchQuotes()}
            className="min-h-11 sm:min-h-9 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Reintentar
          </Button>
        </div>
      ) : quotes.length === 0 ? (
        <div className="p-12 text-center rounded-2xl border border-dashed border-stone-300 dark:border-zinc-800 bg-white dark:bg-[#141416]">
          <FileText className="w-10 h-10 text-stone-400 mx-auto mb-3" />
          <h3 className="font-bold text-stone-900 dark:text-white text-base">No se encontraron cotizaciones</h3>
          <p className="text-xs text-stone-500 dark:text-zinc-400 max-w-sm mx-auto mt-1 mb-4">
            {search || statusFilter !== 'ALL' || repFilter !== 'ALL'
              ? 'Prueba modificando los filtros de búsqueda.'
              : 'Empieza creando una nueva cotización para tus clientes.'}
          </p>
          <Link href={`/t/${slug}/admin/sales/quotes/new`}>
            <Button size="sm" className="min-h-11 sm:min-h-0 sm:h-9 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs">
              <Plus className="w-4 h-4 mr-1.5" />
              Crear Primera Cotización
            </Button>
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
<<<<<<< ours
          {/* Vista Tabla Desktop */}
          <div className="hidden md:block rounded-2xl border border-stone-200/80 dark:border-zinc-800/80 bg-white dark:bg-[#141416] overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-stone-200/80 dark:border-zinc-800/80 bg-stone-50/50 dark:bg-zinc-900/40 text-[11px] font-extrabold uppercase text-stone-500 dark:text-zinc-400 tracking-wider">
                    <th className="py-3 px-4">Correlativo</th>
                    <th className="py-3 px-4">Cliente</th>
                    <th className="py-3 px-4">Vendedor</th>
                    <th className="py-3 px-4">Estado</th>
                    <th className="py-3 px-4 text-right">Total ({primaryCurrency})</th>
                    <th className="py-3 px-4">Validez / Creado</th>
                    <th className="py-3 px-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/60 text-xs">
                  {quotes.map((q) => {
                    const total = parseFloat(String(q.total_primary)).toFixed(2);
                    const st = STATUS_MAP[q.status] || { label: q.status, className: '' };
                    const isClosed = q.status === 'CONVERTED' || q.status === 'REJECTED' || q.status === 'EXPIRED';

                    return (
                      <tr key={q.id} className="hover:bg-stone-50/50 dark:hover:bg-zinc-900/30 transition-colors">
                        <td className="py-3 px-4">
                          <Link
                            href={`/t/${slug}/admin/sales/quotes/${q.id}`}
                            className="font-mono font-black text-stone-950 dark:text-white hover:text-emerald-600 dark:hover:text-emerald-400 transition"
                          >
                            {q.quote_number}
                          </Link>
                          <span className="block text-[10px] text-stone-400 font-medium">
                            {q.items_count} producto(s)
                          </span>
                        </td>

                        <td className="py-3 px-4">
                          <p className="font-bold text-stone-900 dark:text-zinc-100">{q.customer_name}</p>
                          <p className="text-[11px] text-stone-500 dark:text-zinc-400 flex items-center gap-1 mt-0.5">
                            <Phone className="w-3 h-3 text-emerald-600 shrink-0" />
                            {q.customer_whatsapp}
                          </p>
                        </td>

                        <td className="py-3 px-4 text-stone-600 dark:text-zinc-300 font-medium">
                          {q.sales_rep_name || 'Venta Directa'}
                        </td>

                        <td className="py-3 px-4">
                          <span className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-bold border ${st.className}`}>
                            {st.label}
                          </span>
                          {q.converted_order_number && (
                            <span className="block text-[10px] text-purple-600 dark:text-purple-400 font-mono font-semibold mt-0.5">
                              {q.converted_order_number}
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-4 text-right font-mono font-black text-sm text-stone-950 dark:text-white">
                          {getCurrencySymbol(primaryCurrency)}{total}
                          {parseFloat(String(q.discount_primary)) > 0 && (
                            <span className="block text-[10px] text-emerald-600 font-semibold">
                              Desc: -{getCurrencySymbol(primaryCurrency)}{parseFloat(String(q.discount_primary)).toFixed(2)}
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-4 text-stone-500 dark:text-zinc-400 text-[11px]">
                          <div>Creado: {new Date(q.created_at).toLocaleDateString('es-ES')}</div>
                          {q.expires_at && (
                            <div className="text-[10px] text-amber-600 dark:text-amber-400 font-medium">
                              Expira: {new Date(q.expires_at).toLocaleDateString('es-ES')}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-4 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Link href={`/t/${slug}/admin/sales/quotes/${q.id}`}>
                              <Button
                                variant="outline"
                                size="sm"
                                className="w-8 h-8 p-0 text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-zinc-800"
                                title="Ver Comprobante"
                                aria-label="Ver Comprobante"
=======
          <ResponsiveDataView
            items={quotes}
            getKey={(q) => q.id}
            breakpoint="md"
            renderDesktop={() => (
              <div className="rounded-2xl border border-stone-200/80 dark:border-zinc-800/80 bg-white dark:bg-[#141416] overflow-hidden shadow-xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-stone-200/80 dark:border-zinc-800/80 bg-stone-50/50 dark:bg-zinc-900/40 text-[11px] font-extrabold uppercase text-stone-500 dark:text-zinc-400 tracking-wider">
                        <th className="py-3 px-4">Correlativo</th>
                        <th className="py-3 px-4">Cliente</th>
                        <th className="py-3 px-4">Vendedor</th>
                        <th className="py-3 px-4">Estado</th>
                        <th className="py-3 px-4 text-right">Total ({primaryCurrency})</th>
                        <th className="py-3 px-4">Validez / Creado</th>
                        <th className="py-3 px-4 text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/60 text-xs">
                      {quotes.map((q) => {
                        const total = parseFloat(String(q.total_primary)).toFixed(2);
                        const st = STATUS_MAP[q.status] || { label: q.status, className: '' };
                        const isClosed = q.status === 'CONVERTED' || q.status === 'REJECTED' || q.status === 'EXPIRED';

                        return (
                          <tr key={q.id} className="hover:bg-stone-50/50 dark:hover:bg-zinc-900/30 transition-colors">
                            <td className="py-3 px-4">
                              <Link
                                href={`/t/${slug}/admin/sales/quotes/${q.id}`}
                                className="font-mono font-black text-stone-950 dark:text-white hover:text-emerald-600 dark:hover:text-emerald-400 transition"
>>>>>>> theirs
                              >
                                {q.quote_number}
                              </Link>
                              <span className="block text-[10px] text-stone-400 font-medium">
                                {q.items_count} producto(s)
                              </span>
                            </td>

                            <td className="py-3 px-4">
                              <p className="font-bold text-stone-900 dark:text-zinc-100">{q.customer_name}</p>
                              <p className="text-[11px] text-stone-500 dark:text-zinc-400 flex items-center gap-1 mt-0.5">
                                <Phone className="w-3 h-3 text-emerald-600 shrink-0" />
                                {q.customer_whatsapp}
                              </p>
                            </td>

                            <td className="py-3 px-4 text-stone-600 dark:text-zinc-300 font-medium">
                              {q.sales_rep_name || 'Venta Directa'}
                            </td>

                            <td className="py-3 px-4">
                              <span className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-bold border ${st.className}`}>
                                {st.label}
                              </span>
                              {q.converted_order_number && (
                                <span className="block text-[10px] text-purple-600 dark:text-purple-400 font-mono font-semibold mt-0.5">
                                  {q.converted_order_number}
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-4 text-right font-mono font-black text-sm text-stone-950 dark:text-white">
                              {getCurrencySymbol(primaryCurrency)}{total}
                              {parseFloat(String(q.discount_primary)) > 0 && (
                                <span className="block text-[10px] text-emerald-600 font-semibold">
                                  Desc: -{getCurrencySymbol(primaryCurrency)}{parseFloat(String(q.discount_primary)).toFixed(2)}
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-4 text-stone-500 dark:text-zinc-400 text-[11px]">
                              <div>Creado: {new Date(q.created_at).toLocaleDateString('es-ES')}</div>
                              {q.expires_at && (
                                <div className="text-[10px] text-amber-600 dark:text-amber-400 font-medium">
                                  Expira: {new Date(q.expires_at).toLocaleDateString('es-ES')}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-4 text-right">
                              <div className="flex items-center justify-end gap-1">
                                <Link href={`/t/${slug}/admin/sales/quotes/${q.id}`}>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="w-8 h-8 p-0 text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-zinc-800"
                                    title="Ver Comprobante"
                                    aria-label="Ver Comprobante"
                                  >
                                    <Eye className="w-4 h-4" />
                                  </Button>
                                </Link>

                                <a
                                  href={buildWhatsAppLink(q)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="w-8 h-8 rounded-lg border border-emerald-300 dark:border-emerald-700/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500 hover:text-white dark:hover:bg-emerald-600 transition inline-flex items-center justify-center shrink-0"
                                  title="Enviar Cotización por WhatsApp"
                                  aria-label="Enviar Cotización por WhatsApp"
                                >
                                  <Share2 className="w-4 h-4" />
                                </a>

                                {(q.status === 'DRAFT' || q.status === 'SENT') && (
                                  <Link href={`/t/${slug}/admin/sales/quotes/${q.id}/edit`}>
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className="w-8 h-8 p-0 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-800 hover:bg-amber-50 dark:hover:bg-amber-950/40"
                                      title="Editar Cotización"
                                      aria-label="Editar Cotización"
                                    >
                                      <Edit3 className="w-4 h-4" />
                                    </Button>
                                  </Link>
                                )}

                                <Button
                                  variant="outline"
                                  size="sm"
<<<<<<< ours
                                  className="w-8 h-8 p-0 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-800 hover:bg-amber-50 dark:hover:bg-amber-950/40"
                                  title="Editar Cotización"
                                  aria-label="Editar Cotización"
=======
                                  onClick={() => handleDuplicate(q.id)}
                                  className="w-8 h-8 p-0 text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-white"
                                  title="Duplicar Cotización"
                                  aria-label="Duplicar Cotización"
>>>>>>> theirs
                                >
                                  <Copy className="w-4 h-4" />
                                </Button>
<<<<<<< ours
                              </Link>
                            )}

                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleDuplicate(q.id)}
                              className="w-8 h-8 p-0 text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-white"
                              title="Duplicar Cotización"
                              aria-label="Duplicar Cotización"
                            >
                              <Copy className="w-4 h-4" />
                            </Button>

                            {!isClosed && (
                              <Button
                                size="sm"
                                onClick={() => handleConvertToOrder(q.id, q.quote_number)}
                                className="w-8 h-8 p-0 bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800 text-purple-700 dark:text-purple-300 hover:bg-purple-600 hover:text-white transition"
                                title="Convertir a Pedido"
                                aria-label="Convertir a Pedido"
                              >
                                <ShoppingBag className="w-4 h-4" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
=======
>>>>>>> theirs

                                {!isClosed && (
                                  <Button
                                    size="sm"
                                    onClick={() => handleConvertToOrder(q.id, q.quote_number)}
                                    className="w-8 h-8 p-0 bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800 text-purple-700 dark:text-purple-300 hover:bg-purple-600 hover:text-white transition"
                                    title="Convertir a Pedido"
                                    aria-label="Convertir a Pedido"
                                  >
                                    <ShoppingBag className="w-4 h-4" />
                                  </Button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            renderMobileCard={(q) => {
              const total = parseFloat(String(q.total_primary)).toFixed(2);
              const st = STATUS_MAP[q.status] || { label: q.status, className: '' };
              const isClosed = q.status === 'CONVERTED' || q.status === 'REJECTED' || q.status === 'EXPIRED';

              return (
                <div className="p-4 rounded-2xl border border-stone-200/80 dark:border-zinc-800/80 bg-white dark:bg-[#141416] space-y-3 shadow-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <Link
                        href={`/t/${slug}/admin/sales/quotes/${q.id}`}
                        className="font-mono font-black text-stone-950 dark:text-white text-base hover:text-emerald-600 transition"
                      >
                        {q.quote_number}
                      </Link>
                      <h4 className="font-bold text-stone-900 dark:text-zinc-100 text-sm mt-0.5">
                        {q.customer_name}
                      </h4>
                      <p className="text-xs text-stone-500 dark:text-zinc-400">
                        📞 {q.customer_whatsapp}
                      </p>
                    </div>

                    <div className="text-right">
                      <span className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-bold border ${st.className}`}>
                        {st.label}
                      </span>
                      <p className="font-mono font-black text-stone-950 dark:text-white text-base mt-1">
                        {getCurrencySymbol(primaryCurrency)}{total}
                      </p>
                    </div>
                  </div>

                  <div className="text-xs text-stone-500 dark:text-zinc-400 flex items-center justify-between border-t border-stone-100 dark:border-zinc-800/60 pt-2">
                    <span>Vendedor: <strong>{q.sales_rep_name || 'Directa'}</strong></span>
                    <span>{q.items_count} producto(s)</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-stone-100 dark:border-zinc-800/60">
                    <Link href={`/t/${slug}/admin/sales/quotes/${q.id}`} className="flex-1 min-w-[96px]">
                      <Button variant="outline" size="sm" className="w-full min-h-11 text-xs font-semibold gap-1.5">
                        <Eye className="w-3.5 h-3.5" />
                        <span>Ver</span>
                      </Button>
                    </Link>

                    <a
                      href={buildWhatsAppLink(q)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center min-h-11 px-3 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500 hover:text-white text-xs font-bold transition gap-1.5"
                      title="Enviar por WhatsApp"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>WhatsApp</span>
                    </a>

                    {(q.status === 'DRAFT' || q.status === 'SENT') && (
                      <Link href={`/t/${slug}/admin/sales/quotes/${q.id}/edit`} className="inline-flex">
                        <Button
                          variant="outline"
                          size="sm"
                          className="min-w-11 min-h-11 w-11 h-11 p-0 text-amber-600 border-amber-200 dark:border-amber-800 shrink-0"
                          title="Editar Cotización"
                          aria-label="Editar Cotización"
                        >
                          <Edit3 className="w-4 h-4" />
                        </Button>
                      </Link>
                    )}

                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleDuplicate(q.id)}
                      className="min-w-11 min-h-11 w-11 h-11 p-0 shrink-0"
                      title="Duplicar Cotización"
                      aria-label="Duplicar Cotización"
                    >
                      <Copy className="w-4 h-4" />
                    </Button>

                    {!isClosed && (
                      <Button
                        size="sm"
                        onClick={() => handleConvertToOrder(q.id, q.quote_number)}
                        className="min-h-11 px-3 bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold shrink-0 gap-1.5"
                        title="Convertir a Pedido"
                      >
                        <ShoppingBag className="w-3.5 h-3.5" />
                        <span>Convertir</span>
                      </Button>
                    )}
                  </div>
                </div>
              );
            }}
          />

          {/* Paginación */}
          {totalPages > 1 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-4 border-t border-stone-200 dark:border-zinc-800 text-xs text-stone-600 dark:text-zinc-400">
              <div>
                Mostrando <strong className="text-stone-900 dark:text-white">{(page - 1) * 15 + 1}</strong> a{' '}
                <strong className="text-stone-900 dark:text-white">{Math.min(page * 15, totalCount)}</strong> de{' '}
                <strong className="text-stone-900 dark:text-white">{totalCount}</strong> cotizaciones
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page === 1}
                  className="min-h-11 sm:min-h-8 sm:h-8 px-3 text-xs"
                >
                  Anterior
                </Button>
                <span className="font-mono font-bold text-stone-900 dark:text-white px-2">
                  {page} / {totalPages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page === totalPages}
                  className="min-h-11 sm:min-h-8 sm:h-8 px-3 text-xs"
                >
                  Siguiente
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(pendingConvertQuote)}
        variant="primary"
        title="Convertir cotización a pedido"
        description={`¿Deseas convertir la cotización ${pendingConvertQuote?.quoteNumber || ''} en un pedido facturado en el POS?`}
        confirmLabel="Convertir a pedido"
        busy={convertingQuote}
        onConfirm={executeConvertToOrder}
        onCancel={() => setPendingConvertQuote(null)}
      />
    </div>
  );
}
