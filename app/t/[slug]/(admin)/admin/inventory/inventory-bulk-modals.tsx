'use client';

import { useState } from 'react';
import {
  FileSpreadsheet,
  X,
  CheckCircle2,
  Loader2,
  UploadCloud,
  Archive,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ModalPortal } from '@/components/ui/modal-portal';
<<<<<<< ours
=======
import { ResponsiveDataView } from '@/components/ui/responsive-data-view';
>>>>>>> theirs
import type { Product } from './inventory-types';

export function downloadInventoryTemplateCsv(slug: string): void {
  const headers = [
    'Nombre',
    'Categoria',
    'Precio_USD',
    'Stock',
    'SKU',
    'Codigo_Barra',
    'Exento_IVA',
    'Descripcion',
  ];
  const sampleRows = [
    [
      'Harina de Maíz Blanco 1kg',
      'Víveres y Despensa',
      '1.25',
      '50',
      'HAR-001',
      '7591011000101',
      'SI',
      'Harina de maíz precocida para arepas',
    ],
    [
      'Refresco Frescolita 1.5L',
      'Bebidas & Snacks',
      '1.80',
      '24',
      'REF-016',
      '7591023000623',
      'NO',
      'Bebida gaseosa sabor colita',
    ],
    [
      'Detergente Limón 1kg',
      'Cuidado y Aseo',
      '2.50',
      '30',
      'DET-088',
      '7591099882211',
      'NO',
      'Detergente multiuso para ropa',
    ],
  ];
  const csvContent =
    '\uFEFF' +
    [
      headers.join(';'),
      ...sampleRows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(';')),
    ].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `plantilla_inventario_${slug}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  toast.success('Plantilla descargada. Ábrela y edítala directamente en Excel o Sheets.');
}

export function parseInventoryCsvText(text: string): Array<Record<string, unknown>> {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    throw new Error('El archivo está vacío o solo contiene encabezados');
  }

  const headerLine = lines[0];
  const separator = headerLine.includes(';') ? ';' : ',';
  const headers = headerLine
    .split(separator)
    .map((h) => h.replace(/^["'\uFEFF]+|["']+$/g, '').trim().toLowerCase());

  const nameIdx = headers.findIndex(
    (h) => h.includes('nombre') || h.includes('name') || h.includes('producto')
  );
  const catIdx = headers.findIndex((h) => h.includes('categor'));
  const priceIdx = headers.findIndex((h) => h.includes('precio') || h.includes('price'));
  const stockIdx = headers.findIndex((h) => h.includes('stock') || h.includes('cantidad'));
  const skuIdx = headers.findIndex((h) => h.includes('sku') || h.includes('codigo'));
  const barcodeIdx = headers.findIndex((h) => h.includes('barra') || h.includes('barcode'));
  const exemptIdx = headers.findIndex((h) => h.includes('exento') || h.includes('iva'));
  const descIdx = headers.findIndex((h) => h.includes('descrip'));

  const parsedProducts: Array<Record<string, unknown>> = [];

  for (let i = 1; i < lines.length; i++) {
    const rawRow = lines[i];
    const tokens: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let c = 0; c < rawRow.length; c++) {
      const ch = rawRow[c];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === separator && !inQuotes) {
        tokens.push(current.trim().replace(/^"|"$/g, ''));
        current = '';
      } else {
        current += ch;
      }
    }
    tokens.push(current.trim().replace(/^"|"$/g, ''));

    const name = nameIdx !== -1 ? tokens[nameIdx] : tokens[0];
    if (!name) continue;

    const rawPrice = priceIdx !== -1 ? tokens[priceIdx]?.replace(',', '.') : '1.00';
    const price = parseFloat(rawPrice) || 1.0;
    const stock = stockIdx !== -1 ? parseInt(tokens[stockIdx], 10) || 0 : 10;
    const category_name = catIdx !== -1 ? tokens[catIdx] : '';
    const sku = skuIdx !== -1 ? tokens[skuIdx] : '';
    const barcode = barcodeIdx !== -1 ? tokens[barcodeIdx] : '';
    const is_tax_exempt =
      exemptIdx !== -1
        ? ['si', 'yes', 'true', '1'].includes(tokens[exemptIdx]?.toLowerCase() || '')
        : false;
    const description = descIdx !== -1 ? tokens[descIdx] : '';

    parsedProducts.push({
      name,
      price_usd: price,
      current_stock: stock,
      category_name,
      sku,
      barcode,
      is_tax_exempt,
      description,
    });
  }

  return parsedProducts;
}

export function InventoryImportModal({
  isOpen,
  slug,
  selectedStoreId,
  importRows,
  onClose,
  onImported,
}: {
  isOpen: boolean;
  slug: string;
  selectedStoreId: string;
  importRows: Array<Record<string, unknown>>;
  onClose: () => void;
  onImported: () => void;
}) {
  const [isImporting, setIsImporting] = useState(false);

  async function handleConfirmImport() {
    if (importRows.length === 0 || isImporting) return;

    try {
      setIsImporting(true);
      const res = await fetch(`/api/admin/${slug}/products/bulk`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ products: importRows, store_id: selectedStoreId || null }),
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Error al importar productos');
      }

      toast.success(`¡Éxito! Se importaron ${data.count} productos al catálogo.`);
      onImported();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error en la importación';
      toast.error(msg);
    } finally {
      setIsImporting(false);
    }
  }

  return (
    <ModalPortal isOpen={isOpen} onClose={() => !isImporting && onClose()}>
      <div className="bg-white dark:bg-[#121214] border border-stone-200 dark:border-zinc-800 rounded-3xl max-w-2xl w-full shadow-2xl flex flex-col max-h-[calc(100dvh-2rem)] overflow-hidden animate-in zoom-in-95 duration-200">
        <div className="flex items-center justify-between p-5 sm:p-6 pb-3.5 border-b border-stone-200/80 dark:border-zinc-800 shrink-0 bg-white dark:bg-[#121214]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-500/10 border border-blue-500/30 flex items-center justify-center text-blue-600 dark:text-blue-400">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-extrabold text-base text-stone-900 dark:text-white leading-tight">
                Importación Masiva de Catálogo
              </h2>
              <p className="text-xs text-stone-500 dark:text-zinc-400">
                Se detectaron {importRows.length} productos listos para procesar
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isImporting}
            aria-label="Cerrar previsualización de importación"
            className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 sm:w-8 sm:h-8 rounded-full bg-stone-100 dark:bg-zinc-800 text-stone-500 hover:text-stone-900 dark:hover:text-white flex items-center justify-center cursor-pointer transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2 p-5 sm:p-6 pb-3 overflow-y-auto">
          <p className="text-xs font-bold text-stone-700 dark:text-zinc-300">
            Previsualización de las primeras filas:
          </p>
<<<<<<< ours
          <div className="max-h-56 overflow-x-auto overflow-y-auto rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900">
            <table className="w-full text-[11px] text-left">
              <thead className="bg-stone-100 dark:bg-zinc-800 text-stone-600 dark:text-zinc-300 font-bold border-b border-stone-200 dark:border-zinc-700">
                <tr>
                  <th className="py-2 px-3">Producto</th>
                  <th className="py-2 px-3">Categoría</th>
                  <th className="py-2 px-3">Precio USD</th>
                  <th className="py-2 px-3">Stock</th>
                  <th className="py-2 px-3">SKU</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200/60 dark:divide-zinc-800 font-mono">
                {importRows.slice(0, 5).map((row, idx) => (
                  <tr key={idx}>
                    <td className="py-1.5 px-3 font-sans font-bold text-stone-800 dark:text-zinc-200">
                      {String(row.name)}
                    </td>
                    <td className="py-1.5 px-3 font-sans text-stone-500">
                      {String(row.category_name || 'Sin categoría')}
                    </td>
                    <td className="py-1.5 px-3 text-emerald-600 font-bold">
                      ${Number(row.price_usd).toFixed(2)}
                    </td>
                    <td className="py-1.5 px-3">{String(row.current_stock)}</td>
                    <td className="py-1.5 px-3 text-stone-400">{String(row.sku || '-')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
=======
          <div className="max-h-56 overflow-y-auto">
            <ResponsiveDataView
              items={importRows.slice(0, 5)}
              getKey={(row, idx) => `${String(row.sku || row.name || 'row')}-${idx}`}
              breakpoint="md"
              renderDesktop={() => (
                <div className="overflow-x-auto rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900">
                  <table className="w-full text-[11px] text-left">
                    <thead className="bg-stone-100 dark:bg-zinc-800 text-stone-600 dark:text-zinc-300 font-bold border-b border-stone-200 dark:border-zinc-700">
                      <tr>
                        <th className="py-2 px-3">Producto</th>
                        <th className="py-2 px-3">Categoría</th>
                        <th className="py-2 px-3">Precio USD</th>
                        <th className="py-2 px-3">Stock</th>
                        <th className="py-2 px-3">SKU</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-200/60 dark:divide-zinc-800 font-mono">
                      {importRows.slice(0, 5).map((row, idx) => (
                        <tr key={idx}>
                          <td className="py-1.5 px-3 font-sans font-bold text-stone-800 dark:text-zinc-200">
                            {String(row.name)}
                          </td>
                          <td className="py-1.5 px-3 font-sans text-stone-500">
                            {String(row.category_name || 'Sin categoría')}
                          </td>
                          <td className="py-1.5 px-3 text-emerald-600 font-bold">
                            ${Number(row.price_usd).toFixed(2)}
                          </td>
                          <td className="py-1.5 px-3">{String(row.current_stock)}</td>
                          <td className="py-1.5 px-3 text-stone-400">{String(row.sku || '-')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              renderMobileCard={(row) => (
                <div className="p-3 rounded-xl border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900 space-y-1.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-stone-900 dark:text-white truncate">
                        {String(row.name)}
                      </p>
                      <p className="text-[11px] text-stone-500 dark:text-zinc-400">
                        {String(row.category_name || 'Sin categoría')}
                      </p>
                    </div>
                    <span className="font-mono font-bold text-emerald-600 shrink-0">
                      ${Number(row.price_usd).toFixed(2)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono text-stone-500 dark:text-zinc-400 pt-1 border-t border-stone-200/70 dark:border-zinc-800">
                    <span>Stock: <strong className="text-stone-800 dark:text-zinc-200">{String(row.current_stock)}</strong></span>
                    <span>SKU: {String(row.sku || '-')}</span>
                  </div>
                </div>
              )}
            />
>>>>>>> theirs
          </div>
          {importRows.length > 5 && (
            <p className="text-[11px] text-stone-400 text-right italic">
              + {importRows.length - 5} productos más en el archivo...
            </p>
          )}
        </div>

        <div className="mx-5 sm:mx-6 mb-4 p-3.5 rounded-2xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900/40 text-xs text-blue-800 dark:text-blue-300">
          <p className="font-bold flex items-center gap-1.5 mb-1">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-blue-600" />
            Carga Idempotente y Automática
          </p>
          <p className="text-[11px] leading-relaxed opacity-90">
            Las categorías no existentes se crearán automáticamente. Los productos con SKU ya registrado se vincularán limpiamente a la sede principal.
          </p>
        </div>

<<<<<<< ours
        <div className="p-4 sm:p-5 pt-3 border-t border-stone-200/80 dark:border-zinc-800 flex items-center justify-end gap-2">
=======
        <div className="p-4 sm:p-5 pt-3 border-t border-stone-200/80 dark:border-zinc-800 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
>>>>>>> theirs
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={isImporting}
<<<<<<< ours
            className="h-10 text-xs px-4 rounded-xl cursor-pointer"
=======
            className="min-h-11 sm:min-h-10 sm:h-10 text-xs px-4 rounded-xl cursor-pointer"
>>>>>>> theirs
          >
            Cancelar
          </Button>
          <Button
            type="button"
            onClick={handleConfirmImport}
            disabled={isImporting}
<<<<<<< ours
            className="h-10 px-5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow-xs cursor-pointer flex items-center gap-1.5"
=======
            className="min-h-11 sm:min-h-10 sm:h-10 px-5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
>>>>>>> theirs
          >
            {isImporting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                Procesando {importRows.length} productos...
              </>
            ) : (
              <>
                <UploadCloud className="w-4 h-4" />
                <span>Confirmar e Importar {importRows.length} Productos</span>
              </>
            )}
          </Button>
        </div>
      </div>
    </ModalPortal>
  );
}

export function InventoryDeleteModal({
  slug,
  deletingProduct,
  onClose,
  onDeleted,
}: {
  slug: string;
  deletingProduct: Product | null;
  onClose: () => void;
  onDeleted: (productId: string) => void;
}) {
  const [isDeleting, setIsDeleting] = useState(false);

  async function handleConfirmDelete() {
    if (!deletingProduct || isDeleting) return;

    try {
      setIsDeleting(true);
      const res = await fetch(`/api/admin/${slug}/products/${deletingProduct.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Error al archivar producto');
      }

      toast.success(`Producto "${deletingProduct.name}" movido a la papelera`);
      onDeleted(deletingProduct.id);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al eliminar producto';
      toast.error(msg);
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <ModalPortal isOpen={Boolean(deletingProduct)} onClose={() => !isDeleting && onClose()}>
      <div className="bg-white dark:bg-[#121214] border border-amber-200 dark:border-amber-950/60 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-in zoom-in-95 duration-200">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900/60 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
            <Archive className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 className="font-extrabold text-base text-stone-900 dark:text-white">
              ¿Mover producto a la papelera?
            </h3>
            <p className="text-xs text-stone-600 dark:text-zinc-400 leading-relaxed">
              Estás a punto de archivar{' '}
              <strong className="text-stone-900 dark:text-white font-bold">
                &quot;{deletingProduct?.name}&quot;
              </strong>
              .
            </p>
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-zinc-900 border border-stone-200/80 dark:border-zinc-800 text-xs text-stone-700 dark:text-zinc-300 space-y-2">
          <p className="flex items-center gap-1.5 font-bold text-stone-800 dark:text-zinc-200">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            Eliminación Lógica Protegida (Soft-Delete)
          </p>
          <p className="text-[11px] leading-relaxed text-stone-500 dark:text-zinc-400">
            El producto dejará de estar disponible en vitrina y caja. Los pedidos históricos que contengan este producto mantendrán intacta su información, y podrás restaurarlo cuando lo desees desde la pestaña &quot;Papelera / Archivados&quot;.
          </p>
        </div>

<<<<<<< ours
        <div className="pt-3 border-t border-stone-200/80 dark:border-zinc-800 flex items-center justify-end gap-2">
=======
        <div className="pt-3 border-t border-stone-200/80 dark:border-zinc-800 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
>>>>>>> theirs
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={isDeleting}
<<<<<<< ours
            className="h-10 text-xs px-4 rounded-xl cursor-pointer"
=======
            className="min-h-11 sm:min-h-10 sm:h-10 text-xs px-4 rounded-xl cursor-pointer"
>>>>>>> theirs
          >
            Cancelar
          </Button>
          <Button
            type="button"
            onClick={handleConfirmDelete}
            disabled={isDeleting}
<<<<<<< ours
            className="h-10 px-5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs shadow-xs cursor-pointer flex items-center gap-1.5"
=======
            className="min-h-11 sm:min-h-10 sm:h-10 px-5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
>>>>>>> theirs
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                Archivando...
              </>
            ) : (
              <>
                <Archive className="w-4 h-4" />
                <span>Mover a Papelera</span>
              </>
            )}
          </Button>
        </div>
      </div>
    </ModalPortal>
  );
}
