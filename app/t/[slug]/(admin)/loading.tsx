export default function AdminSectionLoading() {
  return (
    <div
      className="space-y-6 animate-pulse"
      aria-busy="true"
      aria-label="Cargando sección administrativa"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-stone-200/80 dark:border-zinc-800">
        <div className="space-y-2">
          <div className="h-7 w-56 rounded-xl bg-stone-200 dark:bg-zinc-800" />
          <div className="h-4 w-72 max-w-full rounded-lg bg-stone-200/70 dark:bg-zinc-800/70" />
        </div>
        <div className="flex items-center gap-2">
          <div className="h-11 sm:h-9 w-28 rounded-xl bg-stone-200 dark:bg-zinc-800" />
          <div className="h-11 sm:h-9 w-28 rounded-xl bg-stone-200 dark:bg-zinc-800" />
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[1, 2, 3, 4].map((idx) => (
          <div
            key={idx}
            className="h-28 rounded-2xl bg-white dark:bg-[#141416] border border-stone-200/80 dark:border-zinc-800 p-4 space-y-3"
          >
            <div className="h-3 w-24 rounded bg-stone-200 dark:bg-zinc-800" />
            <div className="h-7 w-28 rounded-lg bg-stone-200/80 dark:bg-zinc-800/80" />
            <div className="h-3 w-20 rounded bg-stone-100 dark:bg-zinc-900" />
          </div>
        ))}
      </div>

      <div className="rounded-2xl bg-white dark:bg-[#141416] border border-stone-200/80 dark:border-zinc-800 p-4 space-y-3">
        {[1, 2, 3, 4, 5].map((row) => (
          <div
            key={row}
            className="h-14 rounded-xl bg-stone-100 dark:bg-zinc-900/70"
          />
        ))}
      </div>
    </div>
  );
}
