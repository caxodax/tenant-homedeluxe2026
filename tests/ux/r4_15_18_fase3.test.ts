import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  formatAdminEnum,
  formatCompactChartTick,
  PAYMENT_METHOD_LABELS,
} from '@/lib/admin/enum-labels';
import { sanitizeNextPath } from '@/lib/auth/safe-redirect';
import { formatSecondaryAmount, getBnplLabel, getRateLabel } from '@/lib/utils';
import { resolveSafeTimeZone } from '@/lib/reports/date-range';
import { resolveTenantSecondaryCurrency } from '@/lib/currency';
import { computeAuthoritativePosSaleTotals } from '@/lib/orders/authoritative-pricing';
import { computeAuthoritativeShiftMovementAmount } from '@/lib/security/rbac-policy';
import { DEFAULT_BILLING_POLICY } from '@/lib/fiscal/types';
import { TenantAuthError } from '@/lib/auth/tenant-guard';

const ROOT = path.resolve(import.meta.dirname, '../..');

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

test('R4-15..R4-18 Unit: enum-labels, compact chart ticks, sanitizeNextPath y helpers multimoneda', () => {
  assert.equal(formatAdminEnum(PAYMENT_METHOD_LABELS, 'zelle'), 'Zelle');
  assert.equal(formatAdminEnum({}, 'CUSTOM_STATUS_HOLD'), 'Custom status hold');
  assert.equal(formatAdminEnum({}, '   '), '—');

  assert.equal(formatCompactChartTick(0, '$'), '$0');
  assert.equal(formatCompactChartTick(5000, '$'), '$5.0k');
  assert.equal(formatCompactChartTick(1_300_000, 'Bs.'), 'Bs.1.3M');
  assert.equal(formatCompactChartTick(-2500, '$'), '-$2.5k');
  assert.equal(formatCompactChartTick(Number.NaN, '$'), '$0');

  assert.equal(
    sanitizeNextPath('/t/demo/admin/orders?page=2', '/t/demo/admin', '/t/demo/'),
    '/t/demo/admin/orders?page=2'
  );
  for (const unsafe of [
    '//evil.com',
    'https://evil.com/phish',
    'javascript:alert(1)',
    '/t/demo\\admin',
    '/t/demo/admin\nSet-Cookie:x=1',
    '/%E0%A4%A',
    '/t/other/admin',
  ]) {
    assert.equal(sanitizeNextPath(unsafe, '/t/demo/admin', '/t/demo/'), '/t/demo/admin');
  }

  assert.equal(getRateLabel(true), 'Tasa BCV');
  assert.equal(getRateLabel(false), 'Tasa de cambio');
  assert.equal(getBnplLabel(true), 'Cashea');
  assert.equal(getBnplLabel(false), 'Financiamiento / Cuotas');

  const formattedSec = formatSecondaryAmount(12345.5, 'VES');
  const expectedNum = (12345.5).toLocaleString('es-ES', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  assert.equal(formattedSec, `Bs. ${expectedNum}`);

  assert.equal(resolveSafeTimeZone(null), 'UTC');
  assert.equal(resolveSafeTimeZone('America/Bogota'), 'America/Bogota');
  assert.equal(resolveSafeTimeZone('Invalid/Timezone'), 'UTC');
});

test('R4-15 Contratos P0: prioridad de pago pendiente móvil en orders/[id] y cabecera POS táctil', () => {
  const orderDetail = read('app/t/[slug]/(admin)/admin/orders/[id]/page.tsx');
  assert.match(orderDetail, /hasPendingPayment \? 'order-1' : 'order-3'/);
  assert.match(orderDetail, /hasPendingPayment \? 'order-2' : 'order-1'/);
  assert.match(orderDetail, /lg:order-none/);

  const posHeader = read('app/t/[slug]/(pos)/pos/pos-header.tsx');
  assert.match(posHeader, /min-w-11 min-h-11/);
  assert.match(posHeader, /<DropdownMenu/);
});

test('R4-16 Contratos: TableMobileSortBar en Power Tables, deep-link low_stock, isDirty y ConfirmDialog en citas', () => {
  const tableUi = read('components/ui/table.tsx');
  assert.match(tableUi, /export\s*\{[\s\S]*TableMobileSortBar[\s\S]*\}/);

  const powerTables = [
    'app/t/[slug]/(admin)/admin/orders/page.tsx',
    'app/t/[slug]/(admin)/admin/inventory/inventory-product-list.tsx',
    'app/t/[slug]/(admin)/admin/cxc/cxc-accounts-list.tsx',
    'app/t/[slug]/(admin)/admin/cxp/cxp-tabs-views.tsx',
    'app/t/[slug]/(admin)/admin/cxp/cxp-aging-tab.tsx',
    'app/t/[slug]/(admin)/admin/billing/billing-tables.tsx',
    'app/t/[slug]/(admin)/admin/treasury/page.tsx',
    'app/t/[slug]/(admin)/admin/inventory/batches/batches-tables.tsx',
    'app/t/[slug]/(admin)/admin/payroll/payroll-periods-list-tab.tsx',
    'app/t/[slug]/(admin)/admin/payroll/payroll-tabs-views.tsx',
    'app/t/[slug]/(admin)/admin/payroll/payroll-aux-tabs.tsx',
    'components/admin/delivery/drivers-manager.tsx',
  ];
  for (const rel of powerTables) {
    const src = read(rel);
    assert.match(src, /<TableMobileSortBar\b/, `Falta <TableMobileSortBar en ${rel}`);
  }

  const inventoryPage = read('app/t/[slug]/(admin)/admin/inventory/page.tsx');
  assert.match(inventoryPage, /'low_stock'/);
  assert.match(inventoryPage, /lowStockOnly=\{stockFilter === 'low_stock'\}/);

  const productModal = read('app/t/[slug]/(admin)/admin/inventory/inventory-product-form-modal.tsx');
  assert.match(productModal, /isDirty=\{isDirty\}/);

  for (const rel of [
    'app/t/[slug]/(admin)/admin/appointments/appointments-console.tsx',
    'app/t/[slug]/(admin)/admin/appointments/settings/appointments-settings.tsx',
  ]) {
    const src = read(rel);
    assert.match(src, /<ConfirmDialog\b/, `Falta <ConfirmDialog en ${rel}`);
    assert.doesNotMatch(src, /window\.confirm\s*\(|\bconfirm\s*\(/, `Uso de confirm() nativo en ${rel}`);
  }
});

test('R4-17 Contratos: Login contraste + sanitizeNextPath y cero queries redundantes a tenant_plugins', () => {
  const loginCard = read('components/auth/login-card.tsx');
  assert.match(loginCard, /pickContrast/);
  assert.match(loginCard, /sanitizeNextPath/);

  for (const rel of ['app/login/page.tsx', 'app/t/[slug]/login/page.tsx']) {
    assert.match(read(rel), /sanitizeNextPath/, `Falta sanitizeNextPath en ${rel}`);
  }

  for (const rel of [
    'app/t/[slug]/(admin)/admin/staff/page.tsx',
    'app/t/[slug]/(admin)/admin/sales/reps/page.tsx',
    'app/t/[slug]/(admin)/admin/sales/quotes/page.tsx',
  ]) {
    const src = read(rel);
    assert.match(src, /requireTenantStaff\(/, `Falta requireTenantStaff en ${rel}`);
    assert.match(src, /activePlugins/, `Falta activePlugins en ${rel}`);
    assert.doesNotMatch(src, /tenant_plugins/i, `Query redundante a tenant_plugins en ${rel}`);
  }
});

test('R4-18 Contratos Multi-País & Touch: Storefront neutral sin es-VE/Bs. forzado ni defaults VE en stores/treasury', () => {
  const sfLayout = read('app/t/[slug]/(storefront)/layout.tsx');
  assert.match(sfLayout, /min-w-11 min-h-11/);
  assert.match(sfLayout, /secondaryCurrency/);
  assert.match(sfLayout, /isLocalVenezuela/);

  for (const rel of [
    'app/t/[slug]/(storefront)/components/storefront-header.tsx',
    'app/t/[slug]/(storefront)/components/floating-cart-bar.tsx',
    'app/t/[slug]/(storefront)/components/product-card.tsx',
    'app/t/[slug]/(storefront)/cart/cart-view.tsx',
    'app/t/[slug]/(storefront)/order-success/[orderId]/page.tsx',
    'components/storefront/order-tracker-modal.tsx',
  ]) {
    const src = read(rel);
    assert.doesNotMatch(src, /toLocale(?:Date|Time)?String\(\s*['"]es-VE['"]/, `Locale hardcoded es-VE en ${rel}`);
    assert.doesNotMatch(src, /['"]Bs\.['"]/, `Símbolo Bs. hardcoded en ${rel}`);
  }

  const bookingLookup = read('app/t/[slug]/(storefront)/book/booking-lookup-tab.tsx');
  assert.match(bookingLookup, /min-h-11/);
  assert.match(bookingLookup, /documento de identidad/i);

  const storesPage = read('app/t/[slug]/(admin)/admin/stores/page.tsx');
  assert.doesNotMatch(storesPage, /'America\/Caracas'/);
  assert.doesNotMatch(storesPage, /\+58/);

  const treasuryPage = read('app/t/[slug]/(admin)/admin/treasury/page.tsx');
  assert.match(treasuryPage, /Comisiones \/ Impuestos Mes/);
});

test('R4-18 Contratos Pass 2: cero fugas VES/BS en pedidos, cotizaciones, nómina, CxP, banca, POS/CxC y touch >=44px Checkout', () => {
  for (const rel of [
    'app/t/[slug]/(admin)/admin/orders/[id]/page.tsx',
    'app/t/[slug]/(admin)/admin/orders/[id]/order-thermal-ticket-modal.tsx',
    'app/t/[slug]/(admin)/admin/orders/[id]/order-payments-card.tsx',
    'app/t/[slug]/(admin)/admin/orders/[id]/order-control-sidebar.tsx',
  ]) {
    const src = read(rel);
    assert.doesNotMatch(src, /secondaryCurrency\s*=\s*['"]VES['"]|\|\|\s*['"]VES['"]/, `Fallback VES residual en ${rel}`);
    assert.doesNotMatch(src, /IVA \(16%\)/, `Texto IVA (16%) hardcoded en ${rel}`);
  }

  for (const rel of [
    'app/t/[slug]/(admin)/admin/sales/quotes/new/page.tsx',
    'app/t/[slug]/(admin)/admin/sales/quotes/[id]/edit/page.tsx',
    'app/t/[slug]/(admin)/admin/sales/quotes/[id]/page.tsx',
    'app/t/[slug]/(admin)/admin/sales/quotes/[id]/quote-detail-view.tsx',
    'app/t/[slug]/(admin)/admin/sales/quotes/new/quote-builder.tsx',
  ]) {
    const src = read(rel);
    assert.doesNotMatch(src, /\|\|\s*['"](?:BS|VES)['"]/, `Fallback BS/VES en ${rel}`);
  }

  for (const rel of [
    'app/t/[slug]/(admin)/admin/payroll/page.tsx',
    'app/t/[slug]/(admin)/admin/payroll/modals/payslip-modal.tsx',
    'app/t/[slug]/(admin)/admin/payroll/modals/approve-run-modal.tsx',
    'app/t/[slug]/(admin)/admin/cxp/page.tsx',
    'app/t/[slug]/(admin)/admin/cxp/modals/payment-modal.tsx',
  ]) {
    const src = read(rel);
    assert.doesNotMatch(
      src,
      /secondary_currency\s*\|\|\s*['"]VES['"]|secondaryCurrency\s*=\s*['"]VES['"]/,
      `Fallback incondicional VES en ${rel}`
    );
  }

  const bankCard = read('components/storefront/bank-transfer-card.tsx');
  assert.match(bankCard, /\bisVes\b/);
  assert.doesNotMatch(bankCard, /en Dólares \(USD\)/);
  assert.doesNotMatch(bankCard, /'es-VE'/);

  const bankFields = read('app/t/[slug]/(admin)/admin/settings/payment-method-bank-fields.tsx');
  assert.match(bankFields, /\bisVeBank\b/);
  assert.match(bankFields, /IBAN \/ CLABE/);

  const editorModal = read('app/t/[slug]/(admin)/admin/settings/payment-method-editor-modal.tsx');
  assert.match(editorModal, /<PaymentMethodBankFields\b/);
  assert.doesNotMatch(editorModal, /secondaryCurrency\s*=\s*['"]VES['"]/);

  const posModal = read('app/t/[slug]/(pos)/pos/pos-checkout-modal.tsx');
  assert.match(posModal, /\{isLocalVe\s*&&\s*\(\s*<select/);

  const posCredit = read('app/t/[slug]/(pos)/pos/pos-checkout-credit-section.tsx');
  assert.match(posCredit, /\{isLocalVe\s*&&\s*\(\s*<select/);

  const cxcNew = read('app/t/[slug]/(admin)/admin/cxc/modals/new-account-modal.tsx');
  assert.match(cxcNew, /\{isLocalVenezuela\s*&&\s*\(\s*<select/);

  const checkoutForm = read('app/t/[slug]/(storefront)/checkout/checkout-form.tsx');
  assert.match(checkoutForm, /aria-label="Volver al carrito"/);
  assert.match(checkoutForm, /min-w-11 min-h-11/);

  for (const rel of [
    'app/t/[slug]/(storefront)/checkout/checkout-delivery-step.tsx',
    'app/t/[slug]/(storefront)/checkout/checkout-order-summary.tsx',
    'app/t/[slug]/(storefront)/components/storefront-catalog-filters.tsx',
    'app/t/[slug]/(storefront)/components/storefront-catalog-pagination.tsx',
    'app/t/[slug]/(storefront)/order-success/[orderId]/CopyOrderButton.tsx',
    'app/t/[slug]/(storefront)/order-success/[orderId]/OrderItemsModal.tsx',
  ]) {
    assert.match(read(rel), /min-h-11/, `Falta min-h-11 en ${rel}`);
  }

  const generalTab = read('app/t/[slug]/(admin)/admin/settings/settings-general-tab.tsx');
  assert.doesNotMatch(generalTab, /Solo USD activo/);

  const reportsPage = read('app/t/[slug]/(admin)/admin/reports/page.tsx');
  assert.doesNotMatch(reportsPage, /secCurParam\s*=.*['"]VES['"]/);
});

test('R4-18 Contratos Pass 3: cadena create-order -> dashboard-snapshot -> admin/page, submodales y touch >=44px residual', () => {
  const createOrder = read('app/actions/storefront/create-order.ts');
  assert.doesNotMatch(createOrder, /settingsRow\.secondary_currency\s*\|\|\s*['"]VES['"]/);
<<<<<<< ours
  assert.match(createOrder, /isLocalVenezuela\s*\?\s*['"]VES['"]\s*:\s*primaryCurrency/);
=======
  assert.match(createOrder, /resolveTenantSecondaryCurrency/);
>>>>>>> theirs
  assert.match(createOrder, /getCurrencySymbol\(primaryCurrency\)/);

  const snapshot = read('lib/admin/dashboard-snapshot.ts');
  assert.doesNotMatch(snapshot, /\|\|\s*['"]VES['"]/);
  assert.match(snapshot, /hasSecondary\s*=\s*Boolean\(rawSecondary && rawSecondary !== primaryCurrency\)/);

  const adminHome = read('app/t/[slug]/(admin)/admin/page.tsx');
  assert.match(adminHome, /hasSecondaryCurrency\s*=\s*Boolean/);
  assert.match(adminHome, /if\s*\(!hasSecondary\)\s*return\s+null/);

  const chartCanvas = read('app/t/[slug]/(admin)/admin/components/sales-chart-canvas.tsx');
  assert.doesNotMatch(chartCanvas, /secondaryCurrency\s*=\s*['"]VES['"]/);

  for (const rel of [
    'app/t/[slug]/(admin)/admin/payroll/modals/disburse-run-modal.tsx',
    'app/t/[slug]/(admin)/admin/payroll/modals/new-advance-modal.tsx',
    'app/t/[slug]/(admin)/admin/food-service/food-service-floor-plan.tsx',
  ]) {
    const src = read(rel);
    assert.doesNotMatch(src, /secondaryCurrency\s*=\s*['"]VES['"]/, `Default VES en ${rel}`);
    assert.match(
      src,
      /Boolean\(secondaryCurrency\s*&&\s*secondaryCurrency\s*!==\s*primaryCurrency/,
      `Falta guarda Boolean(secondaryCurrency) en ${rel}`
    );
  }

  const thermal = read('app/t/[slug]/(admin)/admin/orders/[id]/order-thermal-ticket-modal.tsx');
  assert.match(thermal, /hasSecondaryRate\s*=\s*showSecondary\s*&&\s*appliedRate\s*>\s*0/);

  const payrollViews = read('app/t/[slug]/(admin)/admin/payroll/payroll-tabs-views.tsx');
  assert.match(payrollViews, /showSecondary\s*&&\s*selectedRun\.exchange_rate_snapshot\s*>\s*0/);

  const newSupplier = read('app/t/[slug]/(admin)/admin/cxp/modals/new-supplier-modal.tsx');
  assert.match(newSupplier, /isLocalVenezuela\s*&&\s*\(\s*<select/);
  assert.doesNotMatch(newSupplier, /Distribuidora Central C\.A\./);

  const pmManager = read('app/t/[slug]/(admin)/admin/settings/payment-methods-manager.tsx');
  assert.match(pmManager, /isVeBankMethod\s*&&\s*bt\s*&&/);

  const settingsPage = read('app/t/[slug]/(admin)/admin/settings/page.tsx');
  assert.match(settingsPage, /secondary_currency:\s*s\.secondary_currency\s*\|\|\s*priCur/);

  const bankCard = read('components/storefront/bank-transfer-card.tsx');
  assert.match(bankCard, /isSecondaryMethod/);
  assert.match(bankCard, /\(1\s*\{priCurr\}\s*=/);

  const payCard = read('app/t/[slug]/(admin)/admin/orders/[id]/order-payments-card.tsx');
  assert.match(payCard, /value=\{rejectionReason\}[\s\S]{0,260}className="min-h-11/);
  assert.match(payCard, /min-h-11 sm:min-h-0 font-bold[\s\S]{0,120}Guardar Comprobante en Auditoría/);

  const storesPage = read('app/t/[slug]/(admin)/admin/stores/page.tsx');
  assert.match(storesPage, /min-h-11 sm:min-h-0[\s\S]*Nueva Sucursal/);

  const filters = read('app/t/[slug]/(storefront)/components/storefront-catalog-filters.tsx');
  assert.match(filters, /aria-label="Seleccionar sucursal"[\s\S]{0,200}min-h-11/);

  const drivers = read('components/admin/delivery/drivers-manager.tsx');
  assert.match(drivers, /homeZoneId[\s\S]{0,120}min-h-11/);
});

test('R4-18 Pass 4: aislamiento multi-país sin fallbacks VES residuales, totalSecondary=0 monomoneda y a11y checkbox', () => {
  // 1. resolveTenantSecondaryCurrency
  assert.equal(resolveTenantSecondaryCurrency(null, 'COP', false), 'COP');
  assert.equal(resolveTenantSecondaryCurrency('', 'USD', false), 'USD');
  assert.equal(resolveTenantSecondaryCurrency('COP', 'USD', false), 'COP');
  assert.equal(resolveTenantSecondaryCurrency(null, 'USD', true), 'VES');
  assert.equal(resolveTenantSecondaryCurrency(null, 'VES', true), 'USD');

  // 2. computeAuthoritativePosSaleTotals: monomoneda no-VE produce totalSecondary === 0
  const baseLine = [{ quantity: 1, unit_price_primary: 1000, total_price_primary: 1000, is_tax_exempt: false }];
  const coSale = computeAuthoritativePosSaleTotals({
    lines: baseLine,
    settingsValue: { tax_enabled: false },
    billingPolicy: DEFAULT_BILLING_POLICY,
    defaultRate: 1,
    primaryCurrency: 'COP',
    secondaryCurrency: 'COP',
    paymentMethod: 'CASH',
    paymentCurrency: 'COP',
    shippingPrimary: 0,
    fiscalDocumentType: 'NONE',
    discountsApplied: [],
    isLocalVenezuela: false,
    igtfEnabled: false,
  });
  assert.equal(coSale.totalPrimary, 1000);
  assert.equal(coSale.totalSecondary, 0);

  const mxNoSecSale = computeAuthoritativePosSaleTotals({
    lines: baseLine,
    settingsValue: { tax_enabled: false },
    billingPolicy: DEFAULT_BILLING_POLICY,
    defaultRate: 1,
    primaryCurrency: 'MXN',
    secondaryCurrency: null,
    paymentMethod: 'CASH',
    paymentCurrency: 'MXN',
    shippingPrimary: 0,
    fiscalDocumentType: 'NONE',
    discountsApplied: [],
    isLocalVenezuela: false,
    igtfEnabled: false,
  });
  assert.equal(mxNoSecSale.totalPrimary, 1000);
  assert.equal(mxNoSecSale.totalSecondary, 0);

  const multiCurrencySale = computeAuthoritativePosSaleTotals({
    lines: [{ quantity: 1, unit_price_primary: 10, total_price_primary: 10, is_tax_exempt: false }],
    settingsValue: { tax_enabled: false },
    billingPolicy: DEFAULT_BILLING_POLICY,
    defaultRate: 4000,
    primaryCurrency: 'USD',
    secondaryCurrency: 'COP',
    paymentMethod: 'TRANSFER',
    paymentCurrency: 'COP',
    shippingPrimary: 0,
    fiscalDocumentType: 'NONE',
    discountsApplied: [],
    isLocalVenezuela: false,
    igtfEnabled: false,
  });
  assert.equal(multiCurrencySale.totalPrimary, 10);
  assert.equal(multiCurrencySale.totalSecondary, 40000);
  assert.equal(multiCurrencySale.paymentAmount, 40000);

  // 3. computeAuthoritativeShiftMovementAmount: sin secondaryCurrency no asume 'VES'
  assert.throws(
    () =>
      computeAuthoritativeShiftMovementAmount({
        amountOriginal: 500,
        currency: 'VES',
        primaryCurrency: 'COP',
        secondaryCurrency: null,
        serverExchangeRate: 10,
      }),
    (err: unknown) => err instanceof TenantAuthError && err.statusCode === 400
  );

  // 4. Contratos estáticos Pass 4
  const ordersRoute = read('app/api/admin/[slug]/orders/route.ts');
  assert.match(ordersRoute, /resolveTenantSecondaryCurrency/);
  assert.doesNotMatch(ordersRoute, /secondary_currency\s*\|\|\s*['"]VES['"]/);

  const cxcManager = read('app/t/[slug]/(admin)/admin/cxc/cxc-manager.tsx');
  assert.match(
    cxcManager,
    /secondaryCurrency\s*&&\s*secondaryCurrency\s*!==\s*primaryCurrency[\s\S]{0,280}≈\s*\{formatBs\(/
  );

  const checkoutPay = read('app/t/[slug]/(storefront)/checkout/checkout-payment-step.tsx');
  assert.doesNotMatch(checkoutPay, /\|\|\s*['"]VES['"]/);
  assert.match(checkoutPay, /Monto a transferir \(\{primaryCurrency\}\)/);

  const suppliersRoute = read('app/api/admin/[slug]/cxp/suppliers/route.ts');
  assert.doesNotMatch(suppliersRoute, /z\.enum\(\s*\[\s*['"]USD['"]\s*,\s*['"]VES['"]\s*\]\s*\)/);
  assert.match(suppliersRoute, /\^\[A-Z\]\{3\}\$/);

  const cleanBackendRoutes = [
    'app/api/pos/sync/route.ts',
    'app/api/tenant/[slug]/pos/shift/route.ts',
    'app/api/tenant/[slug]/pos/shift/movements/route.ts',
    'app/api/admin/[slug]/cxc/accounts/route.ts',
    'app/api/admin/[slug]/cxp/payments/route.ts',
    'app/api/admin/[slug]/cxp/payment-accounts/route.ts',
    'app/api/admin/[slug]/payroll/advances/route.ts',
    'app/api/tenant/[slug]/treasury/transfers/route.ts',
    'app/api/tenant/[slug]/delivery/dispatches/route.ts',
    'app/api/tenant/[slug]/appointments/catalog/route.ts',
    'app/api/admin/[slug]/appointments/catalog/route.ts',
    'app/api/tenant/[slug]/inventory/batches/route.ts',
  ];
  for (const rel of cleanBackendRoutes) {
    const src = read(rel);
    assert.doesNotMatch(src, /COALESCE\([^)]*['"]VES['"]\)/, `COALESCE VES residual en ${rel}`);
    assert.doesNotMatch(src, /\|\|\s*['"]VES['"]/, `Fallback || 'VES' residual en ${rel}`);
    assert.doesNotMatch(src, /secondary_currency:\s*['"]VES['"]/, `Literal VES residual en ${rel}`);
  }

  const drivers = read('components/admin/delivery/drivers-manager.tsx');
  assert.match(
    drivers,
    /className="min-h-11 sm:min-h-0 flex items-center[\s\S]{0,280}checked=\{isActive\}/
  );

  const settingsPageSrc = read('app/t/[slug]/(admin)/admin/settings/page.tsx');
  assert.match(
    settingsPageSrc,
    /multicurrency_fx[\s\S]{0,160}form\.watch\('secondary_currency'\)/
  );
});
