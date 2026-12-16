import type { EdiProviderAdapter, EdiSubmissionResult } from '../types';
import { safeExternalFetch } from '@/lib/security/safe-fetch';

function classifyHttpStatus(status: number, body: Record<string, unknown>): EdiSubmissionResult['outcome'] {
  if (status >= 200 && status < 300) return 'ACCEPTED';
  if (status === 400 || status === 401 || status === 403 || status === 422) {
    return 'REJECTED';
  }
  if (body?.error && typeof body.error === 'object') {
    const code = String((body.error as Record<string, unknown>).code || '');
    if (['VALIDATION_ERROR', 'UNAUTHORIZED', 'DOCUMENTO_RECHAZADO'].includes(code)) {
      return 'REJECTED';
    }
  }
  return 'RETRYABLE_ERROR';
}

export const ublGenericAdapter: EdiProviderAdapter = {
  providerCode: 'ubl_generic',
  async submitDocument({ dispatchId, entityType, config, universalPayload }) {
    const endpoint = `${config.baseUrl.replace(/\/+$/, '')}/documents`;
    const reqBody = { dispatchId, entityType, ...universalPayload };
    try {
      const res = await safeExternalFetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiToken}`,
        },
        body: JSON.stringify(reqBody),
        timeoutMs: 15000,
      });
      const text = res.text();
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(text);
      } catch {
        json = { raw: text };
      }
      const outcome = classifyHttpStatus(res.status, json);
      const errObj = (json.error as Record<string, unknown> | undefined) || {};
      return {
        outcome,
        httpStatus: res.status,
        externalUuid: typeof json.uuid === 'string' ? json.uuid : undefined,
        assignedControlCode:
          typeof json.controlCode === 'string'
            ? json.controlCode
            : typeof json.assigned_control_code === 'string'
              ? json.assigned_control_code
              : undefined,
        qrVerificationUrl: typeof json.qrUrl === 'string' ? json.qrUrl : undefined,
        signedXmlOrJson:
          outcome === 'ACCEPTED' ? Buffer.from(JSON.stringify(json, null, 2), 'utf8') : undefined,
        providerRequestId: typeof json.requestId === 'string' ? json.requestId : undefined,
        errorCode: typeof errObj.code === 'string' ? errObj.code : outcome === 'ACCEPTED' ? undefined : `HTTP_${res.status}`,
        errorDetails: typeof errObj.details === 'object' && errObj.details ? (errObj.details as Record<string, unknown>) : undefined,
        errorMessage: typeof errObj.message === 'string' ? errObj.message : undefined,
        requestPayload: reqBody,
        responsePayload: json,
      };
    } catch (err) {
      return {
        outcome: 'RETRYABLE_ERROR',
        httpStatus: 0,
        errorCode: 'NETWORK_ERROR',
        errorMessage: err instanceof Error ? err.message : 'Timeout conectando al gateway EDI',
        requestPayload: reqBody,
      };
    }
  },
  async cancelDocument({ externalUuid, reason, config }) {
    const res = await safeExternalFetch(
      `${config.baseUrl.replace(/\/+$/, '')}/documents/${encodeURIComponent(externalUuid)}/void`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiToken}` },
        body: JSON.stringify({ reason }),
        timeoutMs: 15000,
      }
    );
    return { cancelled: res.ok, errorMessage: res.ok ? undefined : `HTTP ${res.status}` };
  },
  async queryStatus({ externalUuid, config }) {
    const res = await safeExternalFetch(
      `${config.baseUrl.replace(/\/+$/, '')}/documents/${encodeURIComponent(externalUuid)}`,
      {
        headers: { Authorization: `Bearer ${config.apiToken}` },
        timeoutMs: 10000,
      }
    );
    let json: Record<string, unknown> = {};
    try {
      json = res.json<Record<string, unknown>>();
    } catch {
      json = {};
    }
    return {
      status: json.status === 'ACCEPTED' ? 'ACCEPTED' : json.status === 'REJECTED' ? 'REJECTED' : 'PROCESSING',
      assignedControlCode: typeof json.controlCode === 'string' ? json.controlCode : undefined,
    };
  },
};
