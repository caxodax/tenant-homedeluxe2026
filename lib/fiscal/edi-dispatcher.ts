import fs from 'node:fs/promises';
import path from 'node:path';
import { assertValidTenantSchema, withTenantDb } from '@/lib/db';
import { putMediaObject, resolveSafeLocalPath } from '@/lib/r2';
import { decryptEdiSecret } from './crypto';
import { ublGenericAdapter } from './adapters/ubl-generic';
import { ediRestGatewayAdapter } from './adapters/edi-rest-gateway';
import type { EdiEntityType, EdiProviderAdapter } from './types';

const ADAPTER_REGISTRY: Record<string, EdiProviderAdapter> = {
  ubl_generic: ublGenericAdapter,
  edi_rest_gateway: ediRestGatewayAdapter,
};

export function registerEdiAdapter(adapter: EdiProviderAdapter): void {
  ADAPTER_REGISTRY[adapter.providerCode] = adapter;
}

export async function storePrivateFiscalArtifact(
  tenantSlug: string,
  filename: string,
  buf: Buffer,
  contentType: string
): Promise<string> {
  const normalizedSlug = tenantSlug.toLowerCase().trim();
  const key = `${normalizedSlug}/fiscal/${filename}`;
  const res = await putMediaObject({
    tenantSlug: normalizedSlug,
    folder: 'fiscal',
    key,
    body: buf,
    contentType,
    cacheControl: 'private, no-store',
  });
  if (res.stored) {
    return key;
  }
  const localRoot = path.resolve(process.cwd(), '.private-media');
  const safePath = resolveSafeLocalPath(localRoot, key);
  if (safePath) {
    await fs.mkdir(path.dirname(safePath), { recursive: true });
    await fs.writeFile(safePath, buf);
  }
  return key;
}

export async function dispatchEdiById(
  schema: string,
  tenantSlug: string,
  dispatchId: string
): Promise<{ status: string; assignedControlCode?: string | null; errorMessage?: string | null }> {
  const safeSchema = assertValidTenantSchema(schema);

  const loaded = await withTenantDb(safeSchema, null, async (client) => {
    const claimedRes = await client.query(
      `UPDATE edi_dispatches d
       SET status = 'PROCESSING', updated_at = now()
       WHERE d.id = $1
         AND d.status IN ('QUEUED', 'ERROR_RETRYABLE')
         AND EXISTS (
           SELECT 1 FROM edi_provider_configs c
           WHERE c.is_active = true AND c.provider_code = d.provider_code
         )
       RETURNING d.*`,
      [dispatchId]
    );
    let dispatch = claimedRes.rows[0];
    if (!dispatch) {
      const dRes = await client.query(`SELECT * FROM edi_dispatches WHERE id = $1 LIMIT 1`, [dispatchId]);
      dispatch = dRes.rows[0];
      if (!dispatch) return null;
      if (dispatch.status === 'ACCEPTED') {
        return { terminal: true as const, status: 'ACCEPTED', dispatch };
      }
      if (dispatch.status === 'PROCESSING') {
        return { inFlight: true as const, dispatch };
      }
      if (dispatch.status === 'REJECTED' || dispatch.status === 'ERROR_FATAL') {
        return { terminal: true as const, status: dispatch.status as string, dispatch };
      }
      return { missingConfig: true as const, dispatch };
    }

    const cfgRes = await client.query(
      `SELECT * FROM edi_provider_configs
       WHERE is_active = true AND provider_code = $1
       ORDER BY (environment = 'PRODUCTION') DESC, updated_at DESC LIMIT 1`,
      [dispatch.provider_code]
    );
    const cfg = cfgRes.rows[0];
    if (!cfg) return { missingConfig: true as const, dispatch };

    let payload: Record<string, unknown> = {};
    const etype = dispatch.entity_type as EdiEntityType;
    if (etype === 'DOCUMENT') {
      const hRes = await client.query(`SELECT * FROM commercial_documents WHERE id = $1 LIMIT 1`, [dispatch.entity_id]);
      const lRes = await client.query(
        `SELECT * FROM commercial_document_lines WHERE document_id = $1 ORDER BY line_no ASC`,
        [dispatch.entity_id]
      );
      let orig: Record<string, unknown> | null = null;
      if (hRes.rows[0]?.origin_document_id) {
        const oRes = await client.query(`SELECT * FROM commercial_documents WHERE id = $1 LIMIT 1`, [
          hRes.rows[0].origin_document_id,
        ]);
        orig = oRes.rows[0] || null;
      }
      payload = { header: hRes.rows[0], originDocument: orig, lines: lRes.rows };
    } else if (etype === 'WAYBILL') {
      const hRes = await client.query(`SELECT * FROM dispatch_waybills WHERE id = $1 LIMIT 1`, [dispatch.entity_id]);
      const lRes = await client.query(`SELECT * FROM dispatch_waybill_lines WHERE waybill_id = $1`, [
        dispatch.entity_id,
      ]);
      payload = { header: hRes.rows[0], lines: lRes.rows };
    } else {
      const hRes = await client.query(`SELECT * FROM tax_withholding_vouchers WHERE id = $1 LIMIT 1`, [
        dispatch.entity_id,
      ]);
      const lRes = await client.query(`SELECT * FROM tax_withholding_lines WHERE voucher_id = $1`, [
        dispatch.entity_id,
      ]);
      payload = { header: hRes.rows[0], lines: lRes.rows };
    }

    return { terminal: false as const, inFlight: false as const, missingConfig: false as const, dispatch, cfg, payload };
  });

  if (!loaded) throw new Error('Despacho EDI no encontrado');
  if (loaded.terminal) {
    return {
      status: loaded.status,
      assignedControlCode: loaded.dispatch.assigned_control_code,
      errorMessage: loaded.dispatch.last_error || null,
    };
  }
  if (loaded.inFlight) {
    return { status: 'PROCESSING', assignedControlCode: loaded.dispatch.assigned_control_code };
  }
  if (loaded.missingConfig) {
    return { status: loaded.dispatch.status, errorMessage: 'No hay proveedor EDI configurado/activo para esta serie.' };
  }

  const adapter = ADAPTER_REGISTRY[loaded.dispatch.provider_code] || ublGenericAdapter;
  const apiToken = decryptEdiSecret(loaded.cfg.api_token_encrypted);

  const nextAttempt = Number(loaded.dispatch.attempt_count || 0) + 1;
  let result;
  try {
    result = await adapter.submitDocument({
      schema: safeSchema,
      dispatchId,
      entityType: loaded.dispatch.entity_type,
      config: {
        baseUrl: loaded.cfg.base_url,
        apiToken,
        extraConfig: loaded.cfg.extra_config || {},
      },
      universalPayload: loaded.payload,
    });
  } catch (adapterErr) {
    const errMsg = adapterErr instanceof Error ? adapterErr.message : 'Error invocando proveedor EDI';
    const isFatal = nextAttempt >= 5;
    const delayMin = Math.min(60, Math.pow(2, nextAttempt));
    await withTenantDb(safeSchema, null, async (client) => {
      await client.query(
        `UPDATE edi_dispatches
         SET status = $1,
             error_code = 'ADAPTER_EXCEPTION',
             last_error = $2,
             attempt_count = $3,
             next_retry_at = CASE WHEN $1 = 'ERROR_FATAL' THEN NULL ELSE now() + ($4 || ' minutes')::interval END
         WHERE id = $5`,
        [isFatal ? 'ERROR_FATAL' : 'ERROR_RETRYABLE', errMsg, nextAttempt, String(delayMin), dispatchId]
      );
    });
    throw adapterErr;
  }

  let artifactKey: string | null = null;
  let pdfKey: string | null = null;
  if (result.outcome === 'ACCEPTED' && result.signedXmlOrJson) {
    artifactKey = await storePrivateFiscalArtifact(
      tenantSlug,
      `${loaded.dispatch.entity_type.toLowerCase()}-${loaded.dispatch.entity_id}.json`,
      result.signedXmlOrJson,
      'application/json'
    );
  }
  if (result.outcome === 'ACCEPTED' && result.signedPdf) {
    pdfKey = await storePrivateFiscalArtifact(
      tenantSlug,
      `${loaded.dispatch.entity_type.toLowerCase()}-${loaded.dispatch.entity_id}.pdf`,
      result.signedPdf,
      'application/pdf'
    );
  }

  const targetTable =
    loaded.dispatch.entity_type === 'DOCUMENT'
      ? 'commercial_documents'
      : loaded.dispatch.entity_type === 'WAYBILL'
        ? 'dispatch_waybills'
        : 'tax_withholding_vouchers';

  await withTenantDb(safeSchema, null, async (client) => {
    if (result.outcome === 'ACCEPTED') {
      await client.query(
        `UPDATE edi_dispatches
         SET status = 'ACCEPTED', http_status = $1, external_uuid = $2,
             assigned_control_code = $3, qr_verification_url = $4,
             provider_request_id = $5, request_payload_jsonb = $6,
             response_payload_jsonb = $7, signed_artifact_r2_key = COALESCE($8, signed_artifact_r2_key),
             signed_pdf_r2_key = COALESCE($9, signed_pdf_r2_key),
             attempt_count = $10, certified_at = now(), last_error = NULL,
             error_code = NULL, error_details = NULL
         WHERE id = $11`,
        [
          result.httpStatus,
          result.externalUuid || null,
          result.assignedControlCode || null,
          result.qrVerificationUrl || null,
          result.providerRequestId || null,
          result.requestPayload ? JSON.stringify(result.requestPayload) : null,
          result.responsePayload ? JSON.stringify(result.responsePayload) : null,
          artifactKey,
          pdfKey,
          nextAttempt,
          dispatchId,
        ]
      );
      await client.query(
        `UPDATE ${targetTable}
         SET edi_status = 'ACCEPTED',
             control_code = COALESCE($1, control_code)
             ${loaded.dispatch.entity_type !== 'WITHHOLDING_VOUCHER' ? ', pdf_r2_key = COALESCE($2, pdf_r2_key)' : ''}
         WHERE id = $${loaded.dispatch.entity_type !== 'WITHHOLDING_VOUCHER' ? 3 : 2}`,
        loaded.dispatch.entity_type !== 'WITHHOLDING_VOUCHER'
          ? [result.assignedControlCode || null, pdfKey, loaded.dispatch.entity_id]
          : [result.assignedControlCode || null, loaded.dispatch.entity_id]
      );
    } else if (result.outcome === 'REJECTED') {
      // 400 / 401 / 422 -> REJECTED sin reintento automático ciego; conserva sequence_number
      await client.query(
        `UPDATE edi_dispatches
         SET status = 'REJECTED', http_status = $1, provider_request_id = $2,
             error_code = $3, error_details = $4, last_error = $5,
             request_payload_jsonb = $6, response_payload_jsonb = $7,
             attempt_count = $8, next_retry_at = NULL
         WHERE id = $9`,
        [
          result.httpStatus,
          result.providerRequestId || null,
          result.errorCode || 'REJECTED',
          result.errorDetails ? JSON.stringify(result.errorDetails) : null,
          result.errorMessage || 'Documento rechazado por validación del proveedor EDI',
          result.requestPayload ? JSON.stringify(result.requestPayload) : null,
          result.responsePayload ? JSON.stringify(result.responsePayload) : null,
          nextAttempt,
          dispatchId,
        ]
      );
      await client.query(`UPDATE ${targetTable} SET edi_status = 'REJECTED' WHERE id = $1`, [
        loaded.dispatch.entity_id,
      ]);
    } else {
      // 429 / 5xx / timeout -> backoff exponencial; > 5 intentos -> ERROR_FATAL + DLQ
      const isFatal = nextAttempt >= 5;
      const delayMin = Math.min(60, Math.pow(2, nextAttempt));
      await client.query(
        `UPDATE edi_dispatches
         SET status = $1, http_status = $2, provider_request_id = $3,
             error_code = $4, last_error = $5,
             request_payload_jsonb = $6, response_payload_jsonb = $7,
             attempt_count = $8,
             next_retry_at = CASE WHEN $1 = 'ERROR_FATAL' THEN NULL ELSE now() + ($9 || ' minutes')::interval END
         WHERE id = $10`,
        [
          isFatal ? 'ERROR_FATAL' : 'ERROR_RETRYABLE',
          result.httpStatus,
          result.providerRequestId || null,
          result.errorCode || 'RETRYABLE_ERROR',
          result.errorMessage || 'Error temporal en proveedor EDI',
          result.requestPayload ? JSON.stringify(result.requestPayload) : null,
          result.responsePayload ? JSON.stringify(result.responsePayload) : null,
          nextAttempt,
          String(delayMin),
          dispatchId,
        ]
      );
      if (isFatal) {
        await client.query(
          `INSERT INTO platform.job_dead_letter_queue (queue_name, job_payload, retry_count, error_message)
           VALUES ('edi_dispatches', $1::jsonb, $2, $3)`,
          [
            JSON.stringify({ schema: safeSchema, dispatchId, entityId: loaded.dispatch.entity_id }),
            nextAttempt,
            result.errorMessage || 'Máximo de reintentos EDI agotado',
          ]
        );
      }
    }
  });

  return {
    status: result.outcome === 'ACCEPTED' ? 'ACCEPTED' : result.outcome === 'REJECTED' ? 'REJECTED' : nextAttempt >= 5 ? 'ERROR_FATAL' : 'ERROR_RETRYABLE',
    assignedControlCode: result.assignedControlCode || null,
    errorMessage: result.errorMessage || null,
  };
}

export async function tryAutoDispatchEntity(
  schema: string,
  tenantSlug: string,
  entityType: EdiEntityType,
  entityId: string
): Promise<{ dispatchId?: string; status?: string; assignedControlCode?: string | null; errorMessage?: string | null }> {
  const safeSchema = assertValidTenantSchema(schema);
  const row = await withTenantDb(safeSchema, null, async (client) => {
    const r = await client.query(
      `SELECT d.id, EXISTS(
         SELECT 1 FROM edi_provider_configs c WHERE c.provider_code = d.provider_code AND c.is_active = true
       ) AS has_cfg
       FROM edi_dispatches d
       WHERE d.entity_type = $1 AND d.entity_id = $2 AND d.status = 'QUEUED'
       ORDER BY d.created_at DESC LIMIT 1`,
      [entityType, entityId]
    );
    return r.rows[0] || null;
  });
  if (!row || !row.has_cfg) return {};
  try {
    const res = await dispatchEdiById(safeSchema, tenantSlug, row.id);
    return { dispatchId: row.id, ...res };
  } catch (err) {
    return { dispatchId: row.id, errorMessage: err instanceof Error ? err.message : 'Error EDI' };
  }
}
