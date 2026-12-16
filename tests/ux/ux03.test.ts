import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildCustomRangeUrl, buildSalesChartSeries } from '@/lib/reports/chart-currency';
import { getCurrencySymbol } from '@/lib/utils';

const ROOT = path.resolve(import.meta.dirname, '../..');

function walkSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

test('UX-03: buildSalesChartSeries convierte una sola vez con tasa 50 (5,000 y nunca 250,000) y conserva store_id', () => {
  const baseSeries = [{ day: '2026-12-10', revenue: 100, orders: 2 }];

  const primarySeries = buildSalesChartSeries(baseSeries, 'PRIMARY', 50);
  assert.equal(primarySeries[0].revenue, 100);

  const secondarySeries = buildSalesChartSeries(baseSeries, 'SECONDARY', 50);
  assert.equal(secondarySeries[0].revenue, 5000);
  assert.notEqual(secondarySeries[0].revenue, 250000);

  const customUrl = buildCustomRangeUrl('/t/demo/admin/reports', '2026-12-01', '2026-12-10', 'store-1');
  assert.equal(customUrl, '/t/demo/admin/reports?preset=custom&from=2026-12-01&to=2026-12-10&store_id=store-1');

  const noStoreUrl = buildCustomRangeUrl('/t/demo/admin/reports', '2026-12-01', '', null);
  assert.equal(noStoreUrl, '/t/demo/admin/reports?preset=custom&from=2026-12-01');
});

test('UX-03: getCurrencySymbol mapea EUR, USD y VES sin hardcodes', () => {
  assert.equal(getCurrencySymbol('EUR'), '€');
  assert.equal(getCurrencySymbol('USD'), '$');
  assert.equal(getCurrencySymbol('VES'), 'Bs.');
});

test('UX-03: ReportsClientView pasa base data a SalesChart sin pre-multiplicar y cero fugas de marca/RIF en código', () => {
  const reportsSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/admin/reports/ReportsClientView.tsx'),
    'utf8'
  );
  assert.equal(reportsSrc.includes('trendData'), false);
  assert.match(reportsSrc, /data=\{data\.trend\}/);
  assert.match(reportsSrc, /displayCurrency=\{isSec \? 'SECONDARY' : 'PRIMARY'\}/);

  const adminDashSrc = fs.readFileSync(path.join(ROOT, 'app/t/[slug]/(admin)/admin/page.tsx'), 'utf8');
  assert.match(adminDashSrc, /primaryCurrency=\{metrics\.primaryCurrency\}/);

  const files = [
    ...walkSourceFiles(path.join(ROOT, 'app')),
    ...walkSourceFiles(path.join(ROOT, 'components')),
    ...walkSourceFiles(path.join(ROOT, 'lib')),
  ];
  const forbidden = ['Home ' + 'Deluxe', 'J-5000' + '0000-0', 'SHOP ' + 'MARKET C.A.'];
  const leaks: string[] = [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    if (forbidden.some((token) => content.includes(token))) {
      leaks.push(path.relative(ROOT, file));
    }
  }
  assert.deepEqual(leaks, []);
});
