'use client';

import { Download } from 'lucide-react';
import { downloadRowsCsv } from '@/lib/ui/table-helpers';

export interface CustomerExportRow {
  full_name: string;
  identification_number: string | null;
  phone: string | null;
  email: string | null;
  created_at: string;
}

export function CustomersExportButton({
  customers,
  slug,
}: {
  customers: CustomerExportRow[];
  slug: string;
}) {
  return (
    <button
      type="button"
      disabled={customers.length === 0}
      onClick={() =>
        downloadRowsCsv(
          `clientes-${slug}.csv`,
          ['Nombre', 'Documento / ID', 'Teléfono', 'Correo', 'Fecha Registro'],
          customers.map((c) => [
            c.full_name,
            c.identification_number || '',
            c.phone || '',
            c.email || '',
            c.created_at ? new Date(c.created_at).toLocaleDateString('es-ES') : '',
          ])
        )
      }
      className="min-h-11 sm:min-h-0 sm:h-9 px-3 rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-50 text-xs font-bold text-slate-800 dark:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
    >
      <Download className="w-3.5 h-3.5" />
      <span>Exportar CSV</span>
    </button>
  );
}
