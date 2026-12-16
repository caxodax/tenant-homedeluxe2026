import * as React from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Download, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SortState } from "@/lib/ui/table-helpers";

interface TableProps extends React.HTMLAttributes<HTMLTableElement> {
  wrapperClassName?: string;
}

const Table = React.forwardRef<HTMLTableElement, TableProps>(
  ({ className, wrapperClassName, ...props }, ref) => (
    <div className={cn("relative w-full overflow-auto", wrapperClassName)}>
      <table
        ref={ref}
        className={cn("w-full caption-bottom text-sm border-collapse", className)}
        {...props}
      />
    </div>
  )
);
Table.displayName = "Table";

interface TableHeaderProps extends React.HTMLAttributes<HTMLTableSectionElement> {
  sticky?: boolean;
}

const TableHeader = React.forwardRef<HTMLTableSectionElement, TableHeaderProps>(
  ({ className, sticky = false, ...props }, ref) => (
    <thead
      ref={ref}
      className={cn(
        "border-b border-stone-200/90 dark:border-zinc-800 bg-stone-100/70 dark:bg-zinc-900/60 text-[11px] font-extrabold uppercase tracking-wider text-stone-800 dark:text-zinc-100",
        sticky && "sticky top-0 z-10 bg-stone-100/95 dark:bg-zinc-900/95 backdrop-blur-xs",
        className
      )}
      {...props}
    />
  )
);
TableHeader.displayName = "TableHeader";

const TableBody = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <tbody
    ref={ref}
    className={cn("divide-y divide-stone-100 dark:divide-zinc-800/60 [&_tr:last-child]:border-0", className)}
    {...props}
  />
));
TableBody.displayName = "TableBody";

const TableFooter = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <tfoot
    ref={ref}
    className={cn(
      "border-t border-stone-200/80 dark:border-zinc-800 bg-stone-50/50 dark:bg-zinc-900/50 font-medium",
      className
    )}
    {...props}
  />
));
TableFooter.displayName = "TableFooter";

const TableRow = React.forwardRef<
  HTMLTableRowElement,
  React.HTMLAttributes<HTMLTableRowElement>
>(({ className, ...props }, ref) => (
  <tr
    ref={ref}
    className={cn(
      "transition-colors hover:bg-stone-50/80 dark:hover:bg-zinc-800/40 data-[state=selected]:bg-stone-100 dark:data-[state=selected]:bg-zinc-800",
      className
    )}
    {...props}
  />
));
TableRow.displayName = "TableRow";

const TableHead = React.forwardRef<
  HTMLTableCellElement,
  React.ThHTMLAttributes<HTMLTableCellElement>
>(({ className, ...props }, ref) => (
  <th
    ref={ref}
    className={cn(
      "h-10 px-4 text-left align-middle font-extrabold text-stone-800 dark:text-zinc-100 [&:has([role=checkbox])]:pr-0",
      className
    )}
    {...props}
  />
));
TableHead.displayName = "TableHead";

const TableCell = React.forwardRef<
  HTMLTableCellElement,
  React.TdHTMLAttributes<HTMLTableCellElement>
>(({ className, ...props }, ref) => (
  <td
    ref={ref}
    className={cn("p-4 align-middle text-stone-800 dark:text-zinc-100 font-medium [&:has([role=checkbox])]:pr-0", className)}
    {...props}
  />
));
TableCell.displayName = "TableCell";

const TableCaption = React.forwardRef<
  HTMLTableCaptionElement,
  React.HTMLAttributes<HTMLTableCaptionElement>
>(({ className, ...props }, ref) => (
  <caption
    ref={ref}
    className={cn("mt-4 text-xs font-semibold text-stone-700 dark:text-zinc-300", className)}
    {...props}
  />
));
TableCaption.displayName = "TableCaption";

interface TableSortHeaderProps extends React.ThHTMLAttributes<HTMLTableCellElement> {
  sortKey: string;
  sort: SortState<string>;
  onSort: (key: string) => void;
  align?: "left" | "right" | "center";
}

function TableSortHeader({
  sortKey,
  sort,
  onSort,
  align = "left",
  className,
  children,
  ...props
}: TableSortHeaderProps) {
  const isActive = sort?.key === sortKey;
  const ariaSort = isActive
    ? sort.dir === "asc"
      ? "ascending"
      : "descending"
    : "none";

  return (
    <TableHead
      aria-sort={ariaSort}
      className={cn(
        align === "right" && "text-right",
        align === "center" && "text-center",
        className
      )}
      {...props}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cn(
          "inline-flex items-center gap-1 font-extrabold uppercase tracking-wider hover:text-stone-950 dark:hover:text-white transition-colors cursor-pointer",
          align === "right" && "ml-auto justify-end",
          align === "center" && "mx-auto justify-center"
        )}
      >
        <span>{children}</span>
        {isActive ? (
          sort.dir === "asc" ? (
            <ArrowUp className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
          ) : (
            <ArrowDown className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
          )
        ) : (
          <ArrowUpDown className="w-3 h-3 opacity-45 shrink-0" />
        )}
      </button>
    </TableHead>
  );
}

interface TablePaginationBarProps {
  page: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: readonly number[];
  itemLabel?: string;
  isLoading?: boolean;
  hasMore?: boolean;
  onLoadMore?: () => void;
}

function TablePaginationBar({
  page,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [15, 25, 50, 100],
  itemLabel = "registros",
  isLoading = false,
  hasMore = false,
  onLoadMore,
}: TablePaginationBarProps) {
  const safeTotalPages = Math.max(1, totalPages);
  const safePage = onLoadMore ? Math.max(1, page) : Math.min(safeTotalPages, Math.max(1, page));
  const start = totalItems === 0 ? 0 : Math.min(totalItems, (safePage - 1) * pageSize + 1);
  const end = onLoadMore ? totalItems : Math.min(safePage * pageSize, totalItems);

  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 px-1 text-xs text-stone-600 dark:text-zinc-400">
      <div className="flex flex-wrap items-center gap-2">
        {onLoadMore ? (
          <span>
            Mostrando{" "}
            <strong className="text-stone-950 dark:text-white font-mono">
              {totalItems}
            </strong>{" "}
            {itemLabel}
            {hasMore ? " (hay más disponibles)" : ""}
          </span>
        ) : (
          <span>
            Mostrando{" "}
            <strong className="text-stone-950 dark:text-white font-mono">
              {start}
            </strong>{" "}
            a{" "}
            <strong className="text-stone-950 dark:text-white font-mono">
              {end}
            </strong>{" "}
            de{" "}
            <strong className="text-stone-950 dark:text-white font-mono">
              {totalItems}
            </strong>{" "}
            {itemLabel}
          </span>
        )}

        {onPageSizeChange && (
          <div className="flex items-center gap-1.5">
            <span className="hidden sm:inline">· Filas:</span>
            <select
              aria-label="Filas por página"
              value={pageSize}
              disabled={isLoading}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="min-h-11 sm:min-h-0 sm:h-8 px-2 rounded-lg border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-base sm:text-xs font-bold text-stone-900 dark:text-zinc-100 cursor-pointer"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2">
        {onLoadMore ? (
          hasMore && (
            <button
              type="button"
              disabled={isLoading}
              onClick={onLoadMore}
              className="min-h-11 sm:min-h-0 sm:h-8 px-3.5 rounded-lg border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-800 dark:text-zinc-200 text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              Cargar más
            </button>
          )
        ) : (
          <>
            <button
              type="button"
              disabled={safePage <= 1 || isLoading}
              onClick={() => onPageChange(Math.max(1, safePage - 1))}
              className="min-h-11 sm:min-h-0 sm:h-8 px-3 rounded-lg border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-800 dark:text-zinc-200 text-xs font-bold disabled:opacity-45 cursor-pointer"
            >
              ← Anterior
            </button>
            <span className="px-2 font-mono font-bold text-stone-800 dark:text-zinc-200">
              {safePage} / {Math.max(1, totalPages)}
            </span>
            <button
              type="button"
              disabled={safePage >= Math.max(1, totalPages) || isLoading}
              onClick={() => onPageChange(Math.min(Math.max(1, totalPages), safePage + 1))}
              className="min-h-11 sm:min-h-0 sm:h-8 px-3 rounded-lg border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-800 dark:text-zinc-200 text-xs font-bold disabled:opacity-45 cursor-pointer"
            >
              Siguiente →
            </button>
          </>
        )}
      </div>
    </div>
  );
}

interface TableSelectionBarProps {
  selectedCount: number;
  onClear: () => void;
  onExportCsv?: () => void;
  children?: React.ReactNode;
}

interface TableMobileSortBarProps<K extends string> {
  options: readonly { value: K; label: string }[];
  sort: { key: K; dir: "asc" | "desc" } | null;
  onSort: (key: K) => void;
  breakpoint?: "md" | "lg";
  className?: string;
}

function TableMobileSortBar<K extends string>({
  options,
  sort,
  onSort,
  breakpoint = "lg",
  className,
}: TableMobileSortBarProps<K>) {
  if (options.length === 0) return null;
  const currentKey = sort?.key ?? "";
  const isAsc = sort?.dir === "asc";

  return (
    <div
      className={cn(
        breakpoint === "md" ? "md:hidden" : "lg:hidden",
        "flex items-center gap-2 mb-3",
        className
      )}
    >
      <select
        aria-label="Ordenar listado por"
        value={currentKey}
        onChange={(e) => {
          const val = e.target.value as K;
          if (val) onSort(val);
        }}
        className="flex-1 min-w-0 min-h-11 px-3 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-base sm:text-xs font-bold text-stone-900 dark:text-zinc-100 cursor-pointer"
      >
        {!currentKey && (
          <option value="" disabled>
            Ordenar por...
          </option>
        )}
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            Ordenar: {opt.label}
          </option>
        ))}
      </select>
      {sort && (
        <button
          type="button"
          onClick={() => onSort(sort.key)}
          aria-label={
            isAsc
              ? "Orden ascendente, cambiar a descendente"
              : "Orden descendente, cambiar a ascendente"
          }
          title={isAsc ? "Ascendente" : "Descendente"}
          className="min-w-11 min-h-11 px-3 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-stone-800 dark:text-zinc-100 text-xs font-bold inline-flex items-center justify-center gap-1 shrink-0 cursor-pointer"
        >
          {isAsc ? <ArrowUp className="w-4 h-4" /> : <ArrowDown className="w-4 h-4" />}
          <span>{isAsc ? "A-Z / ↑" : "Z-A / ↓"}</span>
        </button>
      )}
    </div>
  );
}

function TableSelectionBar({
  selectedCount,
  onClear,
  onExportCsv,
  children,
}: TableSelectionBarProps) {
  if (selectedCount <= 0) return null;

  return (
    <div
      aria-live="polite"
      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl border border-amber-300/80 dark:border-amber-800/60 bg-amber-50/90 dark:bg-amber-950/30 text-xs"
    >
      <span className="font-bold text-amber-950 dark:text-amber-200 font-mono">
        {selectedCount} {selectedCount === 1 ? "seleccionado" : "seleccionados"}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        {onExportCsv && (
          <button
            type="button"
            onClick={onExportCsv}
            className="min-h-11 sm:min-h-0 sm:h-8 px-3 rounded-lg bg-stone-900 dark:bg-white text-white dark:text-stone-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Exportar CSV
          </button>
        )}
        <button
          type="button"
          onClick={onClear}
          className="min-h-11 sm:min-h-0 sm:h-8 px-2.5 rounded-lg border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-700 dark:text-zinc-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
          Limpiar
        </button>
      </div>
    </div>
  );
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableSortHeader,
  TableMobileSortBar,
  TableRow,
  TableCell,
  TableCaption,
  TablePaginationBar,
  TableSelectionBar,
};
