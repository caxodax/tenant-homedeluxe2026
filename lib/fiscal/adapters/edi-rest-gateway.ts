import type { EdiProviderAdapter, EdiSubmissionResult } from '../types';
import { safeExternalFetch } from '@/lib/security/safe-fetch';

function formatIsoToDdMmYyyy(isoDate: unknown): string {
  const raw =
    isoDate instanceof Date
      ? isoDate.toISOString().slice(0, 10)
      : String(isoDate || '').slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : raw;
}

function mapTaxBucketCode(taxCategory: string): 'G' | 'R' | 'A' | 'E' {
  const c = taxCategory.toUpperCase();
  if (c === 'REDUCED') return 'R';
  if (c === 'ADDITIONAL' || c === 'SURCHARGE') return 'A';
  if (c === 'EXEMPT' || c === 'ZERO_RATED') return 'E';
  return 'G';
}

function mapDocTipo(docType: string): 'factura' | 'notaCredito' | 'notaDebito' {
  if (docType === 'CREDIT_NOTE') return 'notaCredito';
  if (docType === 'DEBIT_NOTE') return 'notaDebito';
  return 'factura';
}

export const ediRestGatewayAdapter: EdiProviderAdapter = {
  providerCode: 'edi_rest_gateway',
  async submitDocument({ entityType, config, universalPayload }) {
    const base = config.baseUrl.replace(/\/+$/, '');
    const endpoint = base.endsWith('/api/v1/documentos') ? base : `${base}/api/v1/documentos`;

    let gatewayPayload: Record<string, unknown>;

    if (entityType === 'WAYBILL') {
      const wb = universalPayload.header as Record<string, unknown>;
      const lines = (universalPayload.lines as Array<Record<string, unknown>>) || [];
      gatewayPayload = {
        tipo: 'guia',
        numero: String(wb.sequence_number || 1).replace(/\D/g, '').slice(0, 19) || '1',
        fechaEmision: formatIsoToDdMmYyyy(wb.departure_at || wb.created_at),
        moneda: String(wb.currency || 'BSD'),
        serie: String(wb.series_code || ''),
        sucursal: String(wb.branch_fiscal_code || config.extraConfig?.branchCode || '0001'),
        comprador: {
          tipoIdentificacion: String(wb.recipient_tax_id_type || 'J'),
          numeroIdentificacion: String(wb.recipient_tax_id_number || '00000000'),
          razonSocial: String(wb.recipient_name || 'Destinatario'),
          direccion: String(wb.destination_address || ''),
          pais: String(wb.recipient_country_code || 'VE'),
          telefonos: wb.recipient_phone ? [String(wb.recipient_phone)] : ['0000000'],
          correos: wb.recipient_email ? [String(wb.recipient_email)] : ['facturacion@comercio.local'],
        },
        guia: {
          motivoTraslado: String(wb.transfer_reason || 'SALE'),
          descripcionServicio: String(wb.service_description || 'Traslado de mercancía'),
          tipoProducto: String(wb.merchandise_type || 'MERCANCIA GENERAL'),
          origenProducto: String(wb.merchandise_origin || 'DOMESTIC'),
          pesoOVolumenTotal: `${Number(wb.gross_weight_or_volume || 1).toFixed(2)} ${wb.weight_unit || 'KG'}`,
          destinoProducto: String(wb.destination_address || ''),
          conductor: {
            nombreCompleto: String(wb.driver_name || ''),
            tipoIdentificacion: String(wb.driver_id_type || 'V'),
            numeroIdentificacion: String(wb.driver_id_number || '00000000'),
            tipoLicencia: String(wb.driver_license_category || '3RA'),
            infoContacto: String(wb.driver_phone || '0000000'),
          },
          vehiculo: {
            tipoVehiculo: String(wb.vehicle_type || 'VEHICULO'),
            numeroTransporte: String(wb.vehicle_unit_number || '01'),
            numeroPlaca: String(wb.vehicle_plate || ''),
          },
          transportista: {
            razonSocial: String(wb.carrier_name || 'Flota Propia'),
            numeroIdentificacion: String(wb.carrier_tax_id_number || '00000000'),
            domicilioFiscal: String(wb.carrier_fiscal_address || wb.origin_address || ''),
          },
        },
        items: lines.map((l) => ({
          descripcion: String(l.description || 'Ítem'),
          cantidad: Number(l.quantity || 1).toFixed(2),
          precioUnitario: Number(l.unit_price_primary || 0).toFixed(2),
          codigoImpuesto: mapTaxBucketCode(String(l.tax_category || 'EXEMPT')),
          tasaIva: Number(l.tax_rate_percent || 0).toFixed(2),
          valorIva: Number(l.tax_amount_primary || 0).toFixed(2),
          valorTotal: Number(l.line_total_primary || 0).toFixed(2),
        })),
      };
    } else if (entityType === 'WITHHOLDING_VOUCHER') {
      const v = universalPayload.header as Record<string, unknown>;
      const lines = (universalPayload.lines as Array<Record<string, unknown>>) || [];
      const isIslr = v.tax_category === 'INCOME_TAX';
      gatewayPayload = {
        tipo: isIslr ? 'islr' : 'retencionIva',
        numero: String(v.sequence_number || 1).replace(/\D/g, '').slice(0, 19) || '1',
        fechaEmision: formatIsoToDdMmYyyy(v.issued_at),
        moneda: String(v.currency || 'BSD'),
        serie: String(v.series_code || ''),
        sucursal: String(config.extraConfig?.branchCode || '0001'),
        comprador: {
          tipoIdentificacion: String(v.party_tax_id_type || 'J'),
          numeroIdentificacion: String(v.party_tax_id_number || '00000000'),
          razonSocial: String(v.party_name || 'Sujeto Retenido'),
          direccion: String(v.party_fiscal_address || ''),
          pais: String(v.party_country_code || 'VE'),
          telefonos: v.party_phone ? [String(v.party_phone)] : ['0000000'],
          correos: v.party_email ? [String(v.party_email)] : ['retenciones@comercio.local'],
        },
        retencion: {
          totalBaseImponible: Number(v.total_base_primary || 0).toFixed(2),
          numeroCompRetencion: String(v.certificate_number || v.sequence_number || '1').replace(/\D/g, '').slice(0, 19) || '1',
          fechaEmisionCR: formatIsoToDdMmYyyy(v.issued_at),
          ...(isIslr
            ? { totalIslr: Number(v.total_withheld_primary || 0).toFixed(2), tipoComprobante: String(v.voucher_type_code || '2') }
            : { totalIva: Number(v.total_tax_primary || 0).toFixed(2), totalRetenido: Number(v.total_withheld_primary || 0).toFixed(2) }),
          lineas: lines.map((l) => ({
            fechaDocumento: formatIsoToDdMmYyyy(l.referenced_doc_date),
            tipoDocumento: '01',
            numeroDocumento: String(l.referenced_doc_sequence || ''),
            numeroControl: String(l.referenced_doc_control_code || ''),
            montoTotal: Number(l.doc_total_primary || 0).toFixed(2),
            ...(isIslr ? { codigoConcepto: String(l.external_concept_code || '055') } : {
              montoExento: Number(l.doc_exempt_primary || 0).toFixed(2),
              montoIva: Number(l.doc_tax_amount_primary || 0).toFixed(2),
            }),
            baseImponible: Number(l.taxable_base_primary || 0).toFixed(2),
            porcentaje: Number(l.doc_tax_rate_percent || 0).toFixed(2),
            porcentajeRetencion: Number(l.withholding_rate_percent || 0).toFixed(2),
            sustraendo: Number(l.subtracted_amount_primary || 0).toFixed(2),
            retenido: Number(l.withheld_amount_primary || 0).toFixed(2),
            percibido: Number(l.perceived_amount_primary || 0).toFixed(2),
            moneda: String(v.currency || 'BSD'),
          })),
        },
      };
    } else {
      const doc = universalPayload.header as Record<string, unknown>;
      const origin = universalPayload.originDocument as Record<string, unknown> | null;
      const lines = (universalPayload.lines as Array<Record<string, unknown>>) || [];
      gatewayPayload = {
        tipo: mapDocTipo(String(doc.document_type || 'INVOICE')),
        numero: String(doc.sequence_number || 1).replace(/\D/g, '').slice(0, 19) || '1',
        fechaEmision: formatIsoToDdMmYyyy(doc.issue_date),
        moneda: String(doc.currency || 'BSD'),
        serie: String(doc.series_code || ''),
        sucursal: String(doc.branch_fiscal_code || '0001'),
        tipoDePago: doc.payment_condition === 'CREDIT' ? 'Credito' : 'Inmediato',
        tipoDeVenta: doc.operation_scope === 'EXPORT' ? 'Exportacion' : 'Interna',
        ...(origin
          ? {
              facturaAfectada: {
                serie: String(origin.series_code || ''),
                numero: String(origin.sequence_number || ''),
                fecha: formatIsoToDdMmYyyy(origin.issue_date),
                monto: Number(origin.total_primary || 0).toFixed(2),
                comentario: String(doc.reason_notes || 'Ajuste sobre documento'),
              },
            }
          : {}),
        comprador: {
          tipoIdentificacion: String(doc.party_tax_id_type || 'V'),
          numeroIdentificacion: String(doc.party_tax_id_number || '00000000'),
          razonSocial: String(doc.party_name || 'Cliente'),
          direccion: String(doc.party_fiscal_address || ''),
          pais: String(doc.party_country_code || 'VE'),
          telefonos: doc.party_phone ? [String(doc.party_phone)] : ['0000000'],
          correos: doc.party_email ? [String(doc.party_email)] : ['cliente@comercio.local'],
        },
        items: lines.map((l) => ({
          descripcion: String(l.description || 'Ítem'),
          cantidad: Number(l.quantity || 1).toFixed(2),
          precioUnitario: Number(l.unit_price_primary || 0).toFixed(2),
          codigoImpuesto: mapTaxBucketCode(String(l.tax_category || 'STANDARD')),
          tasaIva: Number(l.tax_rate_percent || 0).toFixed(2),
          valorIva: Number(l.tax_amount_primary || 0).toFixed(2),
          valorTotal: Number(l.line_total_primary || 0).toFixed(2),
        })),
        totales: {
          montoGravado: Number(doc.subtotal_taxable_primary || 0).toFixed(2),
          montoExento: Number(doc.subtotal_exempt_primary || 0).toFixed(2),
          subtotal: (Number(doc.subtotal_taxable_primary || 0) + Number(doc.subtotal_exempt_primary || 0)).toFixed(2),
          totalIva: Number(doc.line_tax_total_primary || 0).toFixed(2),
          totalAPagar: Number(doc.total_primary || 0).toFixed(2),
        },
      };
    }

    try {
      const res = await safeExternalFetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiToken}`,
        },
        body: JSON.stringify(gatewayPayload),
        timeoutMs: 15000,
      });
      let json: Record<string, unknown> = {};
      try {
        json = res.json<Record<string, unknown>>();
      } catch {
        json = {};
      }
      const outcome: EdiSubmissionResult['outcome'] =
        res.status === 200 || res.status === 201
          ? 'ACCEPTED'
          : [400, 401, 403, 422].includes(res.status)
            ? 'REJECTED'
            : 'RETRYABLE_ERROR';
      const docOut = (json.documento as Record<string, unknown> | undefined) || {};
      const errObj = (json.error as Record<string, unknown> | undefined) || {};
      return {
        outcome,
        httpStatus: res.status,
        assignedControlCode: typeof docOut.numeroControl === 'string' ? docOut.numeroControl : undefined,
        signedXmlOrJson: outcome === 'ACCEPTED' ? Buffer.from(JSON.stringify(json, null, 2), 'utf8') : undefined,
        providerRequestId: typeof json.requestId === 'string' ? json.requestId : undefined,
        errorCode: typeof errObj.code === 'string' ? errObj.code : outcome === 'ACCEPTED' ? undefined : `HTTP_${res.status}`,
        errorDetails: typeof errObj.details === 'object' && errObj.details ? (errObj.details as Record<string, unknown>) : undefined,
        errorMessage: typeof errObj.message === 'string' ? errObj.message : undefined,
        requestPayload: gatewayPayload,
        responsePayload: json,
      };
    } catch (err) {
      return {
        outcome: 'RETRYABLE_ERROR',
        httpStatus: 0,
        errorCode: 'NETWORK_ERROR',
        errorMessage: err instanceof Error ? err.message : 'Timeout gateway EDI REST',
        requestPayload: gatewayPayload,
      };
    }
  },
  async cancelDocument() {
    return { cancelled: false, errorMessage: 'Anulación requiere Nota de Crédito ante el gateway.' };
  },
  async queryStatus() {
    return { status: 'PROCESSING' };
  },
};
