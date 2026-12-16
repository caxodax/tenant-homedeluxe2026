'use client';

import dynamic from 'next/dynamic';
import type {
  SalesChartDisplayCurrency,
  SalesChartTrendItem,
} from '@/lib/reports/chart-currency';

export type TrendItem = SalesChartTrendItem;

// PERF-05: Chunk diferido para evitar cargar gráficas en SSR o bundle inicial
const SalesChartCanvas = dynamic(
  () => import('./sales-chart-canvas').then((m) => m.SalesChartCanvas),
  {
    ssr: false,
    loading: () => (
      <div className="h-[260px] w-full rounded-xl bg-stone-100/70 dark:bg-zinc-900/60 animate-pulse" />
    ),
  }
);

export function SalesChart(props: {
  data: TrendItem[];
  exchangeRate?: number;
  primaryCurrency?: string;
  secondaryCurrency?: string;
  displayCurrency?: SalesChartDisplayCurrency;
}) {
  return <SalesChartCanvas {...props} />;
}
