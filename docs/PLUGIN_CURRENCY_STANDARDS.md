# Estándar Arquitectónico Multimoneda para Plugins de Negocio (MarketOS)

## 1. Principio Fundamental
En toda base de datos multi-inquilino de MarketOS, **queda terminantemente prohibido quemar (hardcodear) nombres de monedas físicas (`_usd`, `_ves`, `_eur`, `_cop`) en columnas de tablas transaccionales o esquemas DDL de plugins.**

Cualquier comercio puede operar con cualquier moneda base como moneda primaria (`USD`, `EUR`, `COP`, etc.) y cualquier moneda local secundaria (`VES`, `PEN`, etc.).

---

## 2. Nomenclatura Canónica Obligatoria

| Propósito | Sufijo Canónico | Tipo SQL | Descripción |
| :--- | :--- | :--- | :--- |
| **Monto Base** | `*_primary` | `NUMERIC(10,2)` / `(12,2)` | Monto expresado en la moneda principal configurada por el comercio (`tenant.settings.primary_currency`). |
| **Monto Local / Secundario** | `*_secondary` | `NUMERIC(14,2)` / `(16,2)` | Monto liquidado o estimado en la moneda secundaria local (`tenant.settings.secondary_currency`). |
| **Monto Original Transado** | `*_original` | `NUMERIC(14,2)` | Monto en la divisa real recibida por el cajero/banco cuando el cliente paga en una moneda distinta. |
| **Divisa de Transacción** | `currency` | `TEXT` | Código ISO de la divisa utilizada en el comprobante (ej. `USD`, `VES`, `EUR`). |
| **Tasa Snapshot** | `exchange_rate_applied` | `NUMERIC(12,4)` | Tasa de cambio oficial o acordada en el instante exacto de la operación. |

---

## 3. Estado en Plugins Implementados

### 3.1 Fase 15 (`sales_team` / Fuerza de Ventas & Cotizaciones)
- **`sales_quotes`**: `items_subtotal_primary`, `additional_services_primary`, `subtotal_primary`, `discount_primary`, `tax_primary`, `total_primary`, `total_secondary`, `exchange_rate_applied`.
- **`sales_quote_items`**: `unit_price_primary`, `total_price_primary`.
- **`sales_commissions`**: `sale_total_primary`, `commission_amount_primary`.
- **`sales_rep_profiles`**: `monthly_target_primary`.

### 3.2 Fase 16 (`credit_cxc` / Cuentas por Cobrar & Cartera)
- **`cxc_customer_profiles`**: `credit_limit_primary` (con alias `credit_limit_usd` sincronizado vía trigger).
- **`cxc_accounts`**: `original_amount_primary`, `down_payment_primary`, `financed_amount_primary`, `balance_primary`, `total_paid_primary` (con alias `*_usd` sincronizados automáticamente vía `platform.fn_sync_cxc_accounts_multicurrency()`).
- **`cxc_financing_tranches`**: `expected_amount_primary`, `settled_amount_primary`, `fee_amount_primary`.
- **`cxc_payments`**: `amount_primary`, `amount_original`, `currency`, `balance_before_primary`, `balance_after_primary`.

### 3.3 Fase 17 (`payables_cxp` / Cuentas por Pagar a Proveedores)
- **`cxp_bills`**: `total_primary`, `balance_primary`.
- **`cxp_goods_receipt_items`**: `unit_cost_primary`, `total_cost_primary`.
- **`cxp_advances`**: `amount_primary`, `balance_primary`.
- **`cxp_payments`**: `amount_primary`.
- **`cxp_compensations`**: `amount_primary`.

### 3.4 Fase 18 (`payroll_hr` / Nómina & Personal)
- **`pay_employees`**: `base_salary_primary`, `default_payment_method`.
- **`pay_advances`**: `requested_amount_primary`, `approved_amount_primary`, `pending_amount_primary`.
- **`pay_runs` / `pay_run_lines`**: `base_salary_primary`, `commissions_primary`, `gross_earnings_primary`, `net_salary_primary`, `net_salary_secondary`, `exchange_rate_snapshot`.
- **`pay_disbursements` / `pay_cash_shift_refs`**: `amount_primary`, `amount_secondary`, `currency_paid`, `exchange_rate_snapshot`.

### 3.5 Fase 21 (`4.2.0-core` / Multi-Sucursal, Mermas, Turnos POS & Tesorería Core + Reportes)
- **Promoción de `cxp_payment_accounts` al Core (`02` / `040`):** columna obligatoria `currency TEXT` heredada dinámicamente de `settings.primary_currency` / `secondary_currency` (**cero** `DEFAULT 'USD'` fijos), `current_balance_original` y `current_balance_primary`.
- **`store_product_overrides`**: `promo_price_primary` (sin columna duplicada de override base).
- **`stock_transfers` / `stock_transfer_items` / `stock_shrinkages`**: `unit_cost_primary`, `unit_cost_secondary`, `total_cost_primary`, `total_cost_secondary`, `exchange_rate_applied`.
- **`cash_shifts` / `cash_shift_movements`**: `opening_balance_primary`, `opening_balance_secondary`, `amount_original`, `amount_primary`, `amount_secondary`, `currency`, `exchange_rate_applied`.
- **`treasury_internal_transfers` / `treasury_account_ledger`**: `sent_currency`, `sent_amount_original`, `sent_amount_primary`, `received_currency`, `received_amount_original`, `received_amount_primary`, `fee_amount_original`, `fee_amount_primary`, `fx_variance_primary`, `delta_original`, `balance_after_original`, `delta_primary`.
- **Reportes (`/admin/reports`):** saneados al 100% hacia métricas `_primary` / `_secondary` y moneda dinámica de `settings` (0 literales `'USD'`, `'VES'` o `'Bs.'` quemados).

### 3.6 Fase 22 (`4.3.0-core` / Motor ERP Internacional de Facturación, Retenciones & Guías)
- **`commercial_documents` / `commercial_document_lines`**: `currency`, `exchange_rate_applied`, `subtotal_exempt_primary/_secondary`, `subtotal_taxable_primary/_secondary`, `discount_total_primary`, `line_tax_total_primary/_secondary`, `payment_surcharge_base_primary`, `payment_surcharge_tax_primary`, `withheld_total_primary`, `total_primary/_secondary`, `balance_due_primary` (ajuste residual determinístico en última línea `_secondary`).
- **Regla `DELIVERY_NOTE` vs `INVOICE` y Política `billing_policy`**: las Notas de Entrega calculan `0%` IVA y `0%` recargo (`tax_breakdown = []`, excluidas de libros fiscales) y aplican impuestos vigentes únicamente al convertirse a `INVOICE`; el comportamiento automático en POS/CxC/Web se persiste en `settings.value->'billing_policy'`.
- **`withholding_concepts` / `tax_withholding_vouchers` / `tax_withholding_lines`**: `min_base_primary`, `fixed_subtract_primary`, `taxable_base_primary/_secondary`, `withheld_amount_primary/_secondary`, `total_withheld_primary/_secondary` (aisladas de gaveta POS `CF-04`).
- **`dispatch_waybills` / `dispatch_waybill_lines`**: carga valorizada `_primary` / `_secondary` sin columnas de divisa o país fijos.

---

## 4. Triggers de Retrocompatibilidad (Blast Radius = 0)
Para proteger integraciones previas o reportes antiguos que consultaban `*_usd`, la migración `025_credit_cxc_multicurrency_standard.sql` incorporó triggers bidireccionales en el esquema `platform`. 

Si un cliente o consulta envía datos a `*_primary`, el trigger rellena automáticamente `*_usd`. Si una consulta externa lee `*_usd`, recibe el valor exacto de `*_primary`.
