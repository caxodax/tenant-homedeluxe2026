import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { hasPermission } from '@/lib/auth/rbac';
import {
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { writeTenantAuditLog } from '@/lib/payment-methods';
import { tryAutoDispatchEntity } from '@/lib/fiscal/edi-dispatcher';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const lineSchema = z.object({
  origin_line_id: z.string().uuid().optional().nullable(),
  product_id: z.string().uuid().optional().nullable(),
  variant_id: z.string().uuid().optional().nullable(),
  description: z.string().trim().min(1).max(300),
  quantity: z.number().positive(),
  unit_price_primary: z.number().min(0),
  discount_primary: z.number().min(0).optional(),
  tax_rate_id: z.string().uuid().optional().nullable(),
  tax_rate_code: z.string().trim().max(40).optional().nullable(),
  tax_rate_percent: z.number().min(0).max(100).optional(),
  tax_category: z.enum(['STANDARD', 'REDUCED', 'ADDITIONAL', 'EXEMPT', 'ZERO_RATED', 'SURCHARGE']).optional(),
  is_exempt: z.boolean().optional(),
  is_inclusive: z.boolean().optional(),
});

const postDocSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ISSUE'),
    idempotency_key: z.string().uuid().optional(),
    direction: z.enum(['SALE', 'PURCHASE']).default('SALE'),
    document_type: z.enum(['DELIVERY_NOTE', 'INVOICE']).default('INVOICE'),
    channel: z.enum(['ALL', 'POS', 'WEB', 'B2B_ADMIN', 'LOGISTICS', 'PURCHASE']).optional(),
    store_id: z.string().uuid().optional().nullable(),
    series_id: z.string().uuid().optional().nullable(),
    source_order_id: z.string().uuid().optional().nullable(),
    offline_ticket_ref: z.string().trim().optional().nullable(),
    source_cxp_bill_id: z.string().uuid().optional().nullable(),
    delivery_note_ids: z.array(z.string().uuid()).optional(),
    deduct_stock: z.boolean().optional(),
    payment_condition: z.enum(['IMMEDIATE', 'CREDIT', 'MIXED']).optional(),
    operation_scope: z.enum(['DOMESTIC', 'EXPORT']).optional(),
    party_id: z.string().uuid().optional().nullable(),
    party_name: z.string().trim().max(180).optional(),
    party_tax_id_type: z.string().trim().max(16).optional().nullable(),
    party_tax_id_number: z.string().trim().max(40).optional(),
    party_tax_regime: z.string().trim().max(40).optional(),
    party_country_code: z.string().trim().max(2).optional().nullable(),
    party_fiscal_address: z.string().trim().max(300).optional().nullable(),
    party_phone: z.string().trim().max(40).optional().nullable(),
    party_email: z.string().trim().max(120).optional().nullable(),
    control_code: z.string().trim().max(64).optional().nullable(),
    currency: z.string().trim().max(10).optional(),
    exchange_rate_applied: z.number().positive().optional(),
    issue_date: z.string().optional(),
    reason_notes: z.string().trim().max(400).optional().nullable(),
    lines: z.array(lineSchema).optional(),
  }),
  z.object({
    action: z.literal('CREDIT_NOTE'),
    idempotency_key: z.string().uuid().optional(),
    origin_document_id: z.string().uuid(),
    restock_mode: z.enum(['NONE', 'AVAILABLE', 'QUARANTINE']).default('NONE'),
    reason_notes: z.string().trim().min(3).max(400),
    lines: z.array(lineSchema).optional(),
  }),
  z.object({
    action: z.literal('DEBIT_NOTE'),
    idempotency_key: z.string().uuid().optional(),
    origin_document_id: z.string().uuid(),
    reason_notes: z.string().trim().min(3).max(400),
    lines: z.array(lineSchema).min(1),
  }),
  z.object({
    action: z.literal('VOID'),
    document_id: z.string().uuid(),
    reason: z.string().trim().min(3).max(300),
  }),
  z.object({
    action: z.literal('FIX_REJECTED_PARTY'),
    document_id: z.string().uuid(),
    party_name: z.string().trim().min(2).max(180),
    party_tax_id_type: z.string().trim().max(16).optional().nullable(),
    party_tax_id_number: z.string().trim().min(2).max(40),
    party_fiscal_address: z.string().trim().max(300).optional().nullable(),
    party_phone: z.string().trim().max(40).optional().nullable(),
    party_email: z.string().trim().max(120).optional().nullable(),
  }),
]);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug);
    if (
      !ctx.isSuperAdmin &&
      !hasPermission(ctx.staff.role, 'orders', ctx.staff.custom_permissions) &&
      !hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions) &&
      !hasPermission(ctx.staff.role, 'pos', ctx.staff.custom_permissions)
    ) {
      throw new TenantAuthError('Sin permisos para consultar documentos fiscales.', 403);
    }

    const sp = request.nextUrl.searchParams;
    const scope = await resolveAccessibleStoreScope(ctx, sp.get('storeId'));
    const schema = ctx.tenant.db_schema_name;

    if (sp.get('summary') === '1') {
      return await withTenantDb(schema, null, async (client) => {
        const res = await client.query(
          `SELECT platform.rpc_core_fiscal_summary($1, $2::uuid[], NULLIF($3, '')::date, NULLIF($4, '')::date) AS summary`,
          [schema, scope.storeIds, sp.get('dateFrom') || '', sp.get('dateTo') || '']
        );
        return NextResponse.json({ success: true, summary: res.rows[0].summary });
      });
    }

    const detailId = sp.get('id');
    if (detailId) {
      assertValidUuid(detailId, 'document_id');
      return await withTenantDb(schema, null, async (client) => {
        const docRes = await client.query(
          `SELECT d.*, s.name AS store_name, s.fiscal_name AS emitter_fiscal_name,
                  s.tax_id_type AS emitter_tax_id_type, s.tax_id_number AS emitter_tax_id_number,
                  s.fiscal_address AS emitter_fiscal_address, s.phone AS emitter_phone,
                  s.timezone AS store_timezone,
                  orig.document_number AS origin_document_number,
                  orig.series_code AS origin_series_code,
                  orig.sequence_number AS origin_sequence_number,
                  orig.issue_date AS origin_issue_date,
                  orig.total_primary AS origin_total_primary,
                  conv.document_number AS converted_to_invoice_number
           FROM commercial_documents d
           JOIN stores s ON s.id = d.store_id
           LEFT JOIN commercial_documents orig ON orig.id = d.origin_document_id
           LEFT JOIN commercial_documents conv ON conv.id = d.converted_to_invoice_id
           WHERE d.id = $1 LIMIT 1`,
          [detailId]
        );
        const doc = docRes.rows[0];
        if (!doc) return NextResponse.json({ error: 'Documento no encontrado' }, { status: 404 });
        if (scope.storeIds && !scope.storeIds.includes(doc.store_id)) {
          return NextResponse.json({ error: 'No autorizado para esta sucursal' }, { status: 403 });
        }

        const [linesRes, settingsRes, dispatchRes] = await Promise.all([
          client.query(`SELECT * FROM commercial_document_lines WHERE document_id = $1 ORDER BY line_no ASC`, [detailId]),
          client.query(`SELECT business_name, primary_currency, secondary_currency FROM settings WHERE key = 'general' LIMIT 1`),
          client.query(`SELECT * FROM edi_dispatches WHERE entity_type = 'DOCUMENT' AND entity_id = $1 ORDER BY created_at DESC LIMIT 1`, [detailId]),
        ]);

        return NextResponse.json({
          success: true,
          document: doc,
          lines: linesRes.rows,
          settings: settingsRes.rows[0] || null,
          edi_dispatch: dispatchRes.rows[0] || null,
        });
      });
    }

    // Keyset pagination (< 12 KB scalar headers only, zero lines/payloads)
    const direction = sp.get('direction');
    const docType = sp.get('documentType');
    const status = sp.get('status');
    const search = (sp.get('search') || '').trim();
    const cursorTs = sp.get('cursorCreatedAt');
    const cursorId = sp.get('cursorId');
    const limit = Math.min(50, Math.max(1, parseInt(sp.get('limit') || '25', 10)));

    return await withTenantDb(schema, null, async (client) => {
      const conds: string[] = ['1=1'];
      const vals: unknown[] = [];
      let i = 1;

      if (scope.storeIds) {
        conds.push(`d.store_id = ANY($${i++}::uuid[])`);
        vals.push(scope.storeIds);
      }
      if (direction && direction !== 'ALL') {
        conds.push(`d.direction = $${i++}`);
        vals.push(direction);
      }
      if (docType && docType !== 'ALL') {
        conds.push(`d.document_type = $${i++}`);
        vals.push(docType);
      }
      if (status && status !== 'ALL') {
        conds.push(`d.status = $${i++}`);
        vals.push(status);
      }
      if (search) {
        conds.push(`(d.document_number ILIKE $${i} OR d.party_name ILIKE $${i} OR d.party_tax_id_number ILIKE $${i} OR COALESCE(d.control_code, '') ILIKE $${i})`);
        vals.push(`%${search}%`);
        i++;
      }
      if (cursorTs && cursorId) {
        conds.push(`(d.created_at, d.id) < ($${i++}::timestamptz, $${i++}::uuid)`);
        vals.push(cursorTs, cursorId);
      }

      vals.push(limit + 1);
      const q = await client.query(
        `SELECT d.id, d.direction, d.document_type, d.store_id, s.name AS store_name,
                d.series_code, d.sequence_number, d.document_number, d.control_code,
                d.source_order_id, d.origin_document_id, d.converted_to_invoice_id,
                d.party_name, d.party_tax_id_type, d.party_tax_id_number,
                d.currency, d.exchange_rate_applied,
                d.subtotal_exempt_primary, d.subtotal_taxable_primary, d.line_tax_total_primary,
                d.payment_surcharge_tax_primary, d.withheld_total_primary,
                d.total_primary, d.total_secondary, d.balance_due_primary,
                d.status, d.edi_status, d.issue_date, d.created_at
         FROM commercial_documents d
         JOIN stores s ON s.id = d.store_id
         WHERE ${conds.join(' AND ')}
         ORDER BY d.created_at DESC, d.id DESC
         LIMIT $${i}`,
        vals
      );

      const hasMore = q.rows.length > limit;
      const rows = hasMore ? q.rows.slice(0, limit) : q.rows;
      const last = rows[rows.length - 1];

      return NextResponse.json({
        success: true,
        documents: rows,
        nextCursor: hasMore && last ? { createdAt: last.created_at, id: last.id } : null,
      });
    });
  } catch (err) {
    if (err instanceof TenantAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Error consultando documentos' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug);
    if (
      !ctx.isSuperAdmin &&
      !hasPermission(ctx.staff.role, 'orders', ctx.staff.custom_permissions) &&
      !hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions) &&
      !hasPermission(ctx.staff.role, 'pos', ctx.staff.custom_permissions)
    ) {
      throw new TenantAuthError('Sin permisos para emitir o modificar documentos fiscales.', 403);
    }

    const parsed = postDocSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Datos inválidos', details: parsed.error.flatten() }, { status: 400 });
    }
    const payload = parsed.data;
    const schema = ctx.tenant.db_schema_name;
    const staffId = ctx.staffProfileId;

    if (payload.action === 'VOID' || payload.action === 'CREDIT_NOTE' || payload.action === 'DEBIT_NOTE') {
      const canFiscalAdjust =
        ctx.isSuperAdmin ||
        hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions) ||
        hasPermission(ctx.staff.role, 'orders', ctx.staff.custom_permissions);
      if (!canFiscalAdjust) {
        throw new TenantAuthError('No tienes permisos para anular o ajustar documentos fiscales.', 403);
      }
    }

    const rpcResult = await withTenantDb(schema, staffId, async (client) => {
      if (payload.action === 'ISSUE') {
        const scopedStoreId = payload.store_id
          ? await resolveOperationalStoreId(ctx, payload.store_id)
          : await resolveOperationalStoreId(ctx, null, { allowConsolidatedForManagers: true });
        const rpcIn = { ...payload, store_id: payload.store_id || scopedStoreId || undefined };
        const res = await client.query(`SELECT platform.rpc_core_issue_document($1, $2::jsonb, $3) AS res`, [
          schema,
          JSON.stringify(rpcIn),
          staffId,
        ]);
        const out = res.rows[0].res;
        await writeTenantAuditLog(client, {
          actorId: ctx.staff.id,
          actorName: ctx.staff.full_name,
          actorRole: ctx.staff.role,
          action: `FISCAL_${payload.document_type}_ISSUED`,
          entity: 'commercial_document',
          entityId: out.document.id,
          newData: { document_number: out.document.document_number, total_primary: out.document.total_primary },
        });
        return { kind: 'DOCUMENT' as const, data: out };
      }

      if (payload.action === 'CREDIT_NOTE') {
        const res = await client.query(`SELECT platform.rpc_core_issue_credit_note($1, $2::jsonb, $3) AS res`, [
          schema,
          JSON.stringify(payload),
          staffId,
        ]);
        const out = res.rows[0].res;
        await writeTenantAuditLog(client, {
          actorId: ctx.staff.id,
          actorName: ctx.staff.full_name,
          actorRole: ctx.staff.role,
          action: 'FISCAL_CREDIT_NOTE_ISSUED',
          entity: 'commercial_document',
          entityId: out.document.id,
          newData: { origin_document_id: payload.origin_document_id, total_primary: out.document.total_primary },
        });
        return { kind: 'DOCUMENT' as const, data: out };
      }

      if (payload.action === 'DEBIT_NOTE') {
        const res = await client.query(`SELECT platform.rpc_core_issue_debit_note($1, $2::jsonb, $3) AS res`, [
          schema,
          JSON.stringify(payload),
          staffId,
        ]);
        const out = res.rows[0].res;
        await writeTenantAuditLog(client, {
          actorId: ctx.staff.id,
          actorName: ctx.staff.full_name,
          actorRole: ctx.staff.role,
          action: 'FISCAL_DEBIT_NOTE_ISSUED',
          entity: 'commercial_document',
          entityId: out.document.id,
          newData: { origin_document_id: payload.origin_document_id, total_primary: out.document.total_primary },
        });
        return { kind: 'DOCUMENT' as const, data: out };
      }

      if (payload.action === 'VOID') {
        const res = await client.query(`SELECT platform.rpc_core_void_document($1, $2, $3, $4) AS res`, [
          schema,
          payload.document_id,
          payload.reason,
          staffId,
        ]);
        const out = res.rows[0].res;
        await writeTenantAuditLog(client, {
          actorId: ctx.staff.id,
          actorName: ctx.staff.full_name,
          actorRole: ctx.staff.role,
          action: 'FISCAL_DOCUMENT_VOIDED',
          entity: 'commercial_document',
          entityId: payload.document_id,
          newData: { reason: payload.reason },
        });
        return { kind: 'DOCUMENT' as const, data: out };
      }

      // FIX_REJECTED_PARTY: corregir datos de receptor tras rechazo EDI 400/422 conservando sequence_number
      const up = await client.query(
        `UPDATE commercial_documents
         SET party_name = $1,
             party_tax_id_type = $2,
             party_tax_id_number = $3,
             party_fiscal_address = $4,
             party_phone = $5,
             party_email = $6,
             edi_status = 'PENDING_SEND'
         WHERE id = $7 AND edi_status = 'REJECTED'
         RETURNING *`,
        [
          payload.party_name,
          payload.party_tax_id_type || null,
          payload.party_tax_id_number,
          payload.party_fiscal_address || null,
          payload.party_phone || null,
          payload.party_email || null,
          payload.document_id,
        ]
      );
      if ((up.rowCount || 0) === 0) {
        throw new TenantAuthError('Solo pueden corregirse terceros de documentos en estado EDI REJECTED.', 409);
      }
      await client.query(
        `UPDATE edi_dispatches SET status = 'QUEUED', error_code = NULL, last_error = NULL, next_retry_at = NULL
         WHERE entity_type = 'DOCUMENT' AND entity_id = $1 AND action = 'ISSUE'`,
        [payload.document_id]
      );
      return { kind: 'DOCUMENT' as const, data: { success: true, document: up.rows[0] } };
    });

    const doc = rpcResult.data?.document;
    let ediDispatchResult = null;
    if (doc?.id && doc.edi_status === 'PENDING_SEND') {
      ediDispatchResult = await tryAutoDispatchEntity(schema, slug, 'DOCUMENT', doc.id);
    }

    return NextResponse.json(
      { ...rpcResult.data, edi_dispatch_result: ediDispatchResult },
      { status: payload.action === 'VOID' || payload.action === 'FIX_REJECTED_PARTY' ? 200 : 201 }
    );
  } catch (err) {
    if (err instanceof TenantAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Error procesando documento fiscal' }, { status: 400 });
  }
}
