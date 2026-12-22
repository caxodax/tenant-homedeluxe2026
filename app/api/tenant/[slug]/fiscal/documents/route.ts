import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { hasPermission } from '@/lib/auth/rbac';
import {
  assertValidUuid,
  isGlobalStoreAccess,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { writeTenantAuditLog } from '@/lib/payment-methods';
import { tryAutoDispatchEntity } from '@/lib/fiscal/edi-dispatcher';
import { scheduleAfterResponse } from '@/lib/realtime/server-broadcast';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { invalidateTenantCache } from '@/lib/tenant';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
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
    is_contingency: z.boolean().optional(),
    contingency_reason: z.string().trim().max(400).optional().nullable(),
    contingency_pdf_r2_key: z.string().trim().max(400).optional().nullable(),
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
  z.object({
    action: z.literal('MARK_CONTINGENCY_REPORTED'),
    document_id: z.string().uuid().optional(),
    document_ids: z.array(z.string().uuid()).min(1).optional(),
    contingency_pdf_r2_key: z.string().trim().max(400).optional().nullable(),
  }).refine(
    (d) => Boolean(d.document_id || (d.document_ids && d.document_ids.length > 0)),
    { message: 'Debe indicar document_id o document_ids.' }
  ),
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
      !hasPermission(ctx.staff.role, 'reports', ctx.staff.custom_permissions) &&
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

        const linesRes = await client.query(
          `SELECT * FROM commercial_document_lines WHERE document_id = $1 ORDER BY line_no ASC`,
          [detailId]
        );
        const settingsRes = await client.query(
          `SELECT business_name, primary_currency, secondary_currency FROM settings WHERE key = 'general' LIMIT 1`
        );
        const dispatchRes = await client.query(
          `SELECT id, entity_type, entity_id, action, status, attempt_count, next_retry_at,
<<<<<<< ours
                  external_id, qr_verification_url, cufe, error_code, last_error, created_at, updated_at
=======
                  external_uuid, assigned_control_code, qr_verification_url, signed_pdf_r2_key,
                  error_code, last_error, created_at, updated_at
>>>>>>> theirs
           FROM edi_dispatches
           WHERE entity_type = 'DOCUMENT' AND entity_id = $1
           ORDER BY created_at DESC LIMIT 1`,
          [detailId]
        );

        return NextResponse.json({
          success: true,
          document: doc,
          lines: linesRes.rows,
          settings: settingsRes.rows[0] || null,
          edi_dispatch: dispatchRes.rows[0] || null,
        });
      });
    }

    // Server-side sorted page pagination (con compatibilidad keyset si se pasa cursorCreatedAt/cursorId)
    const direction = sp.get('direction');
    const docType = sp.get('documentType');
    const status = sp.get('status');
    const contingencyPending = ['true', '1'].includes((sp.get('contingency_pending') || '').trim().toLowerCase());
    const search = (sp.get('search') || '').trim();
    const cursorTs = sp.get('cursorCreatedAt');
    const cursorId = sp.get('cursorId');
    const hasCursor = Boolean(cursorTs && cursorId);
    const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '25', 10) || 25));
    const offset = (page - 1) * limit;
    const FISCAL_SORT_ALLOWLIST: Record<string, string> = {
      document: 'd.document_number',
      party: 'd.party_name',
      date: 'd.issue_date',
      total: 'd.total_primary',
      status: 'd.status',
    };
    const sortByKey = (sp.get('sort_by') || '').trim().toLowerCase();
    const sortDir = (sp.get('sort_dir') || '').trim().toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
    const orderByClause =
      !hasCursor && FISCAL_SORT_ALLOWLIST[sortByKey]
        ? `${FISCAL_SORT_ALLOWLIST[sortByKey]} ${sortDir}, d.created_at DESC, d.id DESC`
        : 'd.created_at DESC, d.id DESC';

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
      if (contingencyPending) {
        conds.push(`d.is_contingency = true AND d.contingency_reported_at IS NULL AND d.status = 'ISSUED'`);
      }
      if (search) {
        conds.push(`(d.document_number ILIKE $${i} OR d.party_name ILIKE $${i} OR d.party_tax_id_number ILIKE $${i} OR d.control_code ILIKE $${i})`);
        vals.push(`%${search}%`);
        i++;
      }
      if (cursorTs && cursorId) {
        conds.push(`(d.created_at, d.id) < ($${i++}::timestamptz, $${i++}::uuid)`);
        vals.push(cursorTs, cursorId);
      }

      if (hasCursor) {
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
<<<<<<< ours
=======
                  d.is_contingency, d.contingency_reason, d.contingency_pdf_r2_key, d.contingency_reported_at,
>>>>>>> theirs
                  d.status, d.edi_status, d.issue_date, d.created_at
           FROM commercial_documents d
           JOIN stores s ON s.id = d.store_id
           WHERE ${conds.join(' AND ')}
           ORDER BY ${orderByClause}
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
      }

      const limitIdx = i++;
      const offsetIdx = i++;
      const pagedSql = `
        WITH paged_docs AS (
          SELECT d.id, d.direction, d.document_type, d.store_id,
                 d.series_code, d.sequence_number, d.document_number, d.control_code,
                 d.source_order_id, d.origin_document_id, d.converted_to_invoice_id,
                 d.party_name, d.party_tax_id_type, d.party_tax_id_number,
                 d.currency, d.exchange_rate_applied,
                 d.subtotal_exempt_primary, d.subtotal_taxable_primary, d.line_tax_total_primary,
                 d.payment_surcharge_tax_primary, d.withheld_total_primary,
                 d.total_primary, d.total_secondary, d.balance_due_primary,
<<<<<<< ours
=======
                 d.is_contingency, d.contingency_reason, d.contingency_pdf_r2_key, d.contingency_reported_at,
>>>>>>> theirs
                 d.status, d.edi_status, d.issue_date, d.created_at,
                 COUNT(*) OVER()::int AS _total_count
          FROM commercial_documents d
          WHERE ${conds.join(' AND ')}
          ORDER BY ${orderByClause}
          LIMIT $${limitIdx} OFFSET $${offsetIdx}
        )
        SELECT d.*, s.name AS store_name
        FROM paged_docs d
        JOIN stores s ON s.id = d.store_id
        ORDER BY ${orderByClause}
      `;
      const q = await client.query(pagedSql, [...vals, limit, offset]);
      let total = Number(q.rows[0]?._total_count ?? 0);
      if (page > 1 && q.rows.length === 0) {
        const cntRes = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total FROM commercial_documents d WHERE ${conds.join(' AND ')}`,
          vals
        );
        total = Number(cntRes.rows[0]?.total ?? 0);
      }
      const rows = q.rows.map((r: Record<string, unknown>) => {
        const rest = { ...r };
        delete rest._total_count;
        return rest;
      });
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const last = rows[rows.length - 1];

      return NextResponse.json({
        success: true,
        documents: rows,
        nextCursor:
          page < totalPages && last ? { createdAt: last.created_at, id: last.id } : null,
        pagination: {
          page,
          limit,
          total,
          totalPages,
        },
      });
    });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error consultando documentos', {
      defaultStatus: 500,
      logLabel: '[fiscal/documents GET]',
    });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug);
    const parsed = postDocSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Datos inválidos', details: parsed.error.flatten() }, { status: 400 });
    }
    const payload = parsed.data;
    const schema = ctx.tenant.db_schema_name;
    const staffId = ctx.staffProfileId;
    const hasFinance = ctx.isSuperAdmin || hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions);
    const hasPosBilling =
      hasFinance || (hasPermission(ctx.staff.role, 'pos', ctx.staff.custom_permissions) && ctx.staff.role !== 'WAITER');

    const requiresFinance =
      payload.action === 'VOID' ||
      payload.action === 'CREDIT_NOTE' ||
      payload.action === 'DEBIT_NOTE' ||
      payload.action === 'FIX_REJECTED_PARTY' ||
<<<<<<< ours
=======
      payload.action === 'MARK_CONTINGENCY_REPORTED' ||
>>>>>>> theirs
      (payload.action === 'ISSUE' && (payload.direction === 'PURCHASE' || Boolean(payload.source_cxp_bill_id)));

    if (requiresFinance && !hasFinance) {
      throw new TenantAuthError('Solo Finanzas, Gerencia o Propietario puede ejecutar esta operación fiscal.', 403);
    }
    if (!requiresFinance && !hasPosBilling) {
      throw new TenantAuthError('Sin permisos para emitir documentos fiscales.', 403);
    }

    const scope = await resolveAccessibleStoreScope(ctx);
    const isGlobal = isGlobalStoreAccess(ctx);

    const rpcResult = await withTenantDb(schema, staffId, async (client) => {
      if (payload.action === 'ISSUE') {
        assertStoreInScope(scope, payload.store_id, 'sucursal');
        if (payload.source_order_id) {
          const ordRes = await client.query<{ store_id: string }>(`SELECT store_id FROM orders WHERE id = $1 LIMIT 1`, [
            payload.source_order_id,
          ]);
          if ((ordRes.rowCount || 0) === 0) throw new TenantAuthError('Pedido origen no encontrado.', 404);
          assertStoreInScope(scope, ordRes.rows[0].store_id, 'pedido origen');
        }
        if (payload.offline_ticket_ref) {
          const offRes = await client.query<{ store_id: string }>(
            `SELECT store_id FROM orders WHERE offline_ticket_ref = $1 LIMIT 1`,
            [payload.offline_ticket_ref]
          );
          if ((offRes.rowCount || 0) > 0) {
            assertStoreInScope(scope, offRes.rows[0].store_id, 'ticket offline');
          }
        }
        if (payload.delivery_note_ids && payload.delivery_note_ids.length > 0) {
          const dnRes = await client.query<{ id: string; store_id: string }>(
            `SELECT id, store_id FROM commercial_documents WHERE id = ANY($1::uuid[])`,
            [payload.delivery_note_ids]
          );
          if ((dnRes.rowCount || 0) !== payload.delivery_note_ids.length) {
            throw new TenantAuthError('Una o más notas de entrega indicadas no existen.', 404);
          }
          for (const dn of dnRes.rows) {
            assertStoreInScope(scope, dn.store_id, 'nota de entrega');
          }
        }
        if (payload.source_cxp_bill_id) {
          const cxpRes = await client.query<{ store_id: string | null }>(
            `SELECT gr.store_id
             FROM cxp_bills b
             LEFT JOIN cxp_goods_receipts gr ON gr.id = b.goods_receipt_id
             WHERE b.id = $1 LIMIT 1`,
            [payload.source_cxp_bill_id]
          );
          if ((cxpRes.rowCount || 0) === 0) throw new TenantAuthError('Factura CxP origen no encontrada.', 404);
          const billStore = cxpRes.rows[0].store_id;
          if (billStore) {
            assertStoreInScope(scope, billStore, 'factura CxP');
          } else if (!isGlobal) {
            throw new TenantAuthError('Solo acceso global puede vincular facturas CxP corporativas.', 403);
          }
        }
        if (payload.series_id) {
          const serRes = await client.query<{ store_id: string | null }>(
            `SELECT store_id FROM document_series WHERE id = $1 LIMIT 1`,
            [payload.series_id]
          );
          if ((serRes.rowCount || 0) === 0) throw new TenantAuthError('Serie fiscal no encontrada.', 404);
          assertStoreInScope(scope, serRes.rows[0].store_id, 'serie fiscal');
        }

        const scopedStoreId = payload.store_id
          ? await resolveOperationalStoreId(ctx, payload.store_id, { client })
          : await resolveOperationalStoreId(ctx, null, { allowConsolidatedForManagers: true, client });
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
        return { kind: 'DOCUMENT' as const, data: out, storeId: rpcIn.store_id ?? out?.document?.store_id ?? null };
      }

      if (payload.action === 'CREDIT_NOTE') {
        const origRes = await client.query<{ store_id: string }>(
          `SELECT store_id FROM commercial_documents WHERE id = $1 LIMIT 1`,
          [payload.origin_document_id]
        );
        if ((origRes.rowCount || 0) === 0) throw new TenantAuthError('Documento origen no encontrado.', 404);
        assertStoreInScope(scope, origRes.rows[0].store_id, 'documento origen');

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
        return { kind: 'DOCUMENT' as const, data: out, storeId: origRes.rows[0].store_id };
      }

      if (payload.action === 'DEBIT_NOTE') {
        const origRes = await client.query<{ store_id: string }>(
          `SELECT store_id FROM commercial_documents WHERE id = $1 LIMIT 1`,
          [payload.origin_document_id]
        );
        if ((origRes.rowCount || 0) === 0) throw new TenantAuthError('Documento origen no encontrado.', 404);
        assertStoreInScope(scope, origRes.rows[0].store_id, 'documento origen');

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
        return { kind: 'DOCUMENT' as const, data: out, storeId: origRes.rows[0].store_id };
      }

      if (payload.action === 'VOID') {
        const docRes = await client.query<{ store_id: string }>(
          `SELECT store_id FROM commercial_documents WHERE id = $1 LIMIT 1`,
          [payload.document_id]
        );
        if ((docRes.rowCount || 0) === 0) throw new TenantAuthError('Documento fiscal no encontrado.', 404);
        assertStoreInScope(scope, docRes.rows[0].store_id, 'documento fiscal');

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
        return { kind: 'DOCUMENT' as const, data: out, storeId: docRes.rows[0].store_id };
<<<<<<< ours
=======
      }

      if (payload.action === 'MARK_CONTINGENCY_REPORTED') {
        const targetIds = Array.from(
          new Set([
            ...(payload.document_ids || []),
            ...(payload.document_id ? [payload.document_id] : []),
          ])
        );
        const targetRes = await client.query<{ id: string; store_id: string; is_contingency: boolean; status: string }>(
          `SELECT id, store_id, is_contingency, status FROM commercial_documents WHERE id = ANY($1::uuid[])`,
          [targetIds]
        );
        if ((targetRes.rowCount || 0) !== targetIds.length) {
          throw new TenantAuthError('Uno o más documentos de contingencia no fueron encontrados.', 404);
        }
        for (const r of targetRes.rows) {
          assertStoreInScope(scope, r.store_id, 'documento de contingencia');
          if (!r.is_contingency || r.status !== 'ISSUED') {
            throw new TenantAuthError('Solo documentos emitidos en Contingencia Art. 7 pueden marcarse como remitidos.', 409);
          }
        }
        const up = await client.query(
          `UPDATE commercial_documents
           SET contingency_reported_at = COALESCE(contingency_reported_at, now()),
               contingency_pdf_r2_key = COALESCE(NULLIF($2, ''), contingency_pdf_r2_key)
           WHERE id = ANY($1::uuid[]) AND is_contingency = true AND status = 'ISSUED'
           RETURNING *`,
          [targetIds, payload.contingency_pdf_r2_key || '']
        );
        await writeTenantAuditLog(client, {
          actorId: ctx.staff.id,
          actorName: ctx.staff.full_name,
          actorRole: ctx.staff.role,
          action: 'CONTINGENCY_MARKED_REPORTED',
          entity: 'commercial_document',
          entityId: targetIds[0],
          newData: { document_ids: targetIds, updated_count: up.rowCount },
        });
        return {
          kind: 'DOCUMENT' as const,
          data: {
            success: true,
            updated_count: up.rowCount || 0,
            documents: up.rows,
            document: up.rows[0] || null,
          },
          storeId: targetRes.rows[0]?.store_id ?? null,
        };
>>>>>>> theirs
      }

      // FIX_REJECTED_PARTY: corregir datos de receptor tras rechazo EDI 400/422 conservando sequence_number
      const targetRes = await client.query<{ store_id: string }>(
        `SELECT store_id FROM commercial_documents WHERE id = $1 LIMIT 1`,
        [payload.document_id]
      );
      if ((targetRes.rowCount || 0) === 0) throw new TenantAuthError('Documento fiscal no encontrado.', 404);
      assertStoreInScope(scope, targetRes.rows[0].store_id, 'documento fiscal');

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
      await writeTenantAuditLog(client, {
        actorId: ctx.staff.id,
        actorName: ctx.staff.full_name,
        actorRole: ctx.staff.role,
        action: 'FISCAL_DOCUMENT_PARTY_FIXED',
        entity: 'commercial_document',
        entityId: payload.document_id,
        newData: { party_name: payload.party_name, party_tax_id_number: payload.party_tax_id_number },
      });
      return {
        kind: 'DOCUMENT' as const,
        data: { success: true, document: up.rows[0] },
        storeId: targetRes.rows[0].store_id,
      };
    });

    if (
      payload.action === 'ISSUE' ||
      payload.action === 'CREDIT_NOTE' ||
      payload.action === 'VOID'
    ) {
      invalidateTenantCache(slug, 'overlay', 'immediate', rpcResult.storeId);
    }

    const doc = rpcResult.data?.document;
    let ediDispatchResult: { queued: boolean } | null = null;
    if (doc?.id && doc.edi_status === 'PENDING_SEND') {
      const docId = doc.id;
      scheduleAfterResponse(() =>
        tryAutoDispatchEntity(schema, slug, 'DOCUMENT', docId).catch((err) => {
          console.error('[fiscal/documents after EDI dispatch]', err);
          return null;
        })
      );
      ediDispatchResult = { queued: true };
    }

    return NextResponse.json(
      { ...rpcResult.data, edi_dispatch_result: ediDispatchResult },
      {
        status:
          payload.action === 'VOID' ||
          payload.action === 'FIX_REJECTED_PARTY' ||
          payload.action === 'MARK_CONTINGENCY_REPORTED'
            ? 200
            : 201,
      }
    );
  } catch (err) {
    return safeApiErrorResponse(err, 'Error procesando documento fiscal', {
      defaultStatus: 400,
      logLabel: '[fiscal/documents POST]',
    });
  }
}
