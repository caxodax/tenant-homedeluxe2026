export type TaxScope = 'LINE_TAX' | 'PAYMENT_METHOD_TAX';
export type TaxCategory = 'STANDARD' | 'REDUCED' | 'ADDITIONAL' | 'EXEMPT' | 'ZERO_RATED' | 'SURCHARGE';
export type DocumentDirection = 'SALE' | 'PURCHASE';
export type DocumentType = 'DELIVERY_NOTE' | 'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
export type AutoEmitDocMode = 'DELIVERY_NOTE' | 'INVOICE' | 'NONE';
export type SeriesDocumentType = DocumentType | 'WAYBILL' | 'WITHHOLDING_CERT';
export type EmissionMode = 'STANDARD_INTERNAL' | 'HARDWARE_FISCAL' | 'ELECTRONIC_EDI';
export type EdiEntityType = 'DOCUMENT' | 'WAYBILL' | 'WITHHOLDING_VOUCHER';

export interface TenantBillingPolicy {
  pos_default_document: AutoEmitDocMode;
  pos_allow_cashier_switch: boolean;
  credit_sale_document: 'DELIVERY_NOTE' | 'INVOICE';
  web_order_auto_document: AutoEmitDocMode;
}

export const DEFAULT_BILLING_POLICY: TenantBillingPolicy = {
  pos_default_document: 'DELIVERY_NOTE',
  pos_allow_cashier_switch: true,
  credit_sale_document: 'DELIVERY_NOTE',
  web_order_auto_document: 'DELIVERY_NOTE',
};

export interface LocalizationFiscalPreset {
  countryCode: string;
  defaultTaxRates: Array<{
    code: string;
    name: string;
    taxScope: TaxScope;
    taxCategory: TaxCategory;
    ratePercent: number;
    isExempt?: boolean;
    appliesToCurrencies?: string[];
    appliesToMethods?: string[];
  }>;
  defaultWithholdingConcepts: Array<{
    code: string;
    name: string;
    taxCategory: 'INDIRECT_TAX' | 'INCOME_TAX' | 'LOCAL_TAX';
    externalConceptCode?: string;
    voucherTypeCode?: string;
    baseType: 'TAX_AMOUNT' | 'TAXABLE_SUBTOTAL';
    minBasePrimary: number;
    ratePercent: number;
    fixedSubtractPrimary?: number;
  }>;
  validateTaxId: (type: string, value: string) => boolean;
  exporters: Array<{ id: string; label: string; mimeType: string }>;
}

export interface EdiSubmissionResult {
  outcome: 'ACCEPTED' | 'REJECTED' | 'RETRYABLE_ERROR';
  httpStatus: number;
  externalUuid?: string;
  assignedControlCode?: string;
  qrVerificationUrl?: string;
  signedXmlOrJson?: Buffer;
  signedPdf?: Buffer;
  providerRequestId?: string;
  errorCode?: string;
  errorDetails?: Record<string, unknown>;
  errorMessage?: string;
  requestPayload?: unknown;
  responsePayload?: unknown;
}

export interface EdiProviderAdapter {
  providerCode: string;
  submitDocument: (ctx: {
    schema: string;
    dispatchId: string;
    entityType: EdiEntityType;
    config: { baseUrl: string; apiToken: string; extraConfig: Record<string, unknown> };
    universalPayload: Record<string, unknown>;
  }) => Promise<EdiSubmissionResult>;
  cancelDocument: (ctx: {
    schema: string;
    externalUuid: string;
    reason: string;
    config: { baseUrl: string; apiToken: string; extraConfig: Record<string, unknown> };
  }) => Promise<{ cancelled: boolean; errorMessage?: string }>;
  queryStatus: (ctx: {
    schema: string;
    externalUuid: string;
    config: { baseUrl: string; apiToken: string; extraConfig: Record<string, unknown> };
  }) => Promise<{ status: 'ACCEPTED' | 'REJECTED' | 'PROCESSING'; assignedControlCode?: string }>;
}
