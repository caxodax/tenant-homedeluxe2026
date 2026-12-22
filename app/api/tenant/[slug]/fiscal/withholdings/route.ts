import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { hasPermission } from '@/lib/auth/rbac';
import {
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { writeTenantAuditLog } from '@/lib/payment-methods';
import { tryAutoDispatchEntity } from '@/lib/fiscal/edi-dispatcher';
import { scheduleAfterResponse } from '@/lib/realtime/server-broadcast';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { isValidTenantScopedMediaRef } from '@/lib/r2';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { assertStoreInScope } from '@/lib/security/rbac-policy';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const createWithholdingSchema = z.object({
  idempotency_key: z.string().uuid().optional(),
  direction: z.enum(['INBOUND_SALE', 'OUTBOUND_PURCHASE']),
  tax_category: z.enum(['INDIRECT_TAX', 'INCOME_TAX', 'LOCAL_TAX']).optional(),
  certificate_number: z.string().trim().max(48).optional().nullable(),
  require_control_code: z.boolean().optional(),
  tax_period: z.string().trim().max(10).optional(),
  tax_period_half: z.number().int().min(1).max(2).optional(),
  issued_at: z.string().optional(),
  shift_id: z.string().uuid().optional().nullable(),
  proof_r2_key: z.string().trim().max(300).optional().nullable(),
  record_order_payment: z.boolean().optional(),
  document_id: z.string().uuid().optional(),
  concept_id: z.string().uuid().optional().nullable(),
  lines: z
    .array(
      z.object({
        document_id: z.string().uuid(),
        concept_id: z.string().uuid().optional().nullable(),
        taxable_base_primary: z.number().min(0).optional(),
        doc_tax_amount_primary: z.number().min(0).optional(),
        withholding_rate_percent: z.number().positive().max(100).optional(),
        subtracted_amount_primary: z.number().min(0).optional(),
        referenced_doc_control_code: z.string().trim().max(64).optional().nullable(),
        external_concept_code: z.string().trim().max(32).optional().nullable(),
      })
    )
    .optional(),
});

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
      !hasPermission(ctx.staff.role, 'cxc', ctx.staff.custom_permissions)
    ) {
      throw new TenantAuthError('Sin permisos para consultar retenciones.', 403);
    }

    const sp = request.nextUrl.searchParams;
    const scope = await resolveAccessibleStoreScope(ctx, sp.get('storeId'));
    const schema = ctx.tenant.db_schema_name;
    const detailId = sp.get('id');

    return await withTenantDb(schema, null, async (client) => {
      if (detailId) {
        assertValidUuid(detailId, 'voucher_id');
        const vRes = await client.query(
          `SELECT w.*, s.name AS store_name, s.fiscal_name AS emitter_fiscal_name,
                  s.tax_id_type AS emitter_tax_id_type, s.tax_id_number AS emitter_tax_id_number,
                  s.fiscal_address AS emitter_fiscal_address, s.timezone AS store_timezone
           FROM tax_withholding_vouchers w
           JOIN stores s ON s.id = w.store_id
           WHERE w.id = $1 LIMIT 1`,
          [detailId]
        );
        const voucher = vRes.rows[0];
        if (!voucher) return NextResponse.json({ error: 'Comprobante no encontrado' }, { status: 404 });
        if (scope.storeIds && !scope.storeIds.includes(voucher.store_id)) {
          return NextResponse.json({ error: 'No autorizado para esta sucursal' }, { status: 403 });
        }
        const linesRes = await client.query(
          `SELECT wl.*, wc.code AS concept_code, wc.name AS concept_name
           FROM tax_withholding_lines wl
           LEFT JOIN withholding_concepts wc ON wc.id = wl.concept_id
           WHERE wl.voucher_id = $1`,
          [detailId]
        );
        return NextResponse.json({ success: true, voucher, lines: linesRes.rows });
      }

      const direction = sp.get('direction');
      const conds: string[] = ['1=1'];
      const vals: unknown[] = [];
      let i = 1;
      if (scope.storeIds) {
        conds.push(`w.store_id = ANY($${i++}::uuid[])`);
        vals.push(scope.storeIds);
      }
      if (direction && direction !== 'ALL') {
        conds.push(`w.direction = $${i++}`);
        vals.push(direction);
      }
      const res = await client.query(
        `SELECT w.id, w.direction, w.tax_category, w.store_id, s.name AS store_name,
                w.certificate_number, w.party_name, w.party_tax_id_type, w.party_tax_id_number,
                w.tax_period, w.tax_period_half, w.currency,
                w.total_base_primary, w.total_tax_primary, w.total_withheld_primary, w.total_withheld_secondary,
                w.status, w.edi_status, w.proof_r2_key, w.issued_at, w.created_at
         FROM tax_withholding_vouchers w
         JOIN stores s ON s.id = w.store_id
         WHERE ${conds.join(' AND ')}
         ORDER BY w.created_at DESC
         LIMIT 50`,
        vals
      );
      return NextResponse.json({ success: true, vouchers: res.rows });
    });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error listando retenciones', {
      defaultStatus: 500,
      logLabel: '[fiscal/withholdings GET]',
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
    const rawBody = (await request.json()) as Record<string, unknown> | null;
    const idempKey = extractIdempotencyKey(rawBody?.idempotency_key, request.headers);
    const parsed = createWithholdingSchema.safeParse({
      ...(rawBody || {}),
      ...(idempKey ? { idempotency_key: idempKey } : {}),
    });
    if (!parsed.success) {
      return NextResponse.json({ error: 'Datos inválidos', details: parsed.error.flatten() }, { status: 400 });
    }
    const schema = ctx.tenant.db_schema_name;
    const data = parsed.data;
    if (
      data.proof_r2_key &&
      !isValidTenantScopedMediaRef(data.proof_r2_key, slug, [
        'fiscal',
        'proofs',
        'payment-proofs',
      ])
    ) {
      return NextResponse.json(
        { error: 'proof_r2_key inválido o fuera del ámbito del comercio.' },
        { status: 400 }
      );
    }
    const hasFinance = ctx.isSuperAdmin || hasPermission(ctx.staff.role, 'finance', ctx.staff.custom_permissions);
    const hasCxc = hasPermission(ctx.staff.role, 'cxc', ctx.staff.custom_permissions);
    const allowed =
      data.direction === 'OUTBOUND_PURCHASE' ? hasFinance : hasFinance || hasCxc;

    if (!allowed) {
      throw new TenantAuthError('Sin permisos para registrar comprobantes de retención fiscal.', 403);
    }

    const scope = await resolveAccessibleStoreScope(ctx);
    const out = await withTenantDb(schema, ctx.staffProfileId, async (client) => {
      const docIds = Array.from(
        new Set(
          [data.document_id, ...(data.lines?.map((l) => l.document_id) || [])].filter(Boolean) as string[]
        )
      );
      if (docIds.length > 0) {
        const docsRes = await client.query<{ id: string; store_id: string }>(
          `SELECT id, store_id FROM commercial_documents WHERE id = ANY($1::uuid[])`,
          [docIds]
        );
        if ((docsRes.rowCount || 0) !== docIds.length) {
          throw new TenantAuthError('Documento fiscal asociado no encontrado.', 404);
        }
        for (const doc of docsRes.rows) {
          assertStoreInScope(scope, doc.store_id, 'documento fiscal');
        }
      }
      if (data.shift_id) {
        const shiftRes = await client.query<{ store_id: string }>(
          `SELECT cr.store_id
           FROM cash_shifts cs
           JOIN cash_registers cr ON cr.id = cs.register_id
           WHERE cs.id = $1 LIMIT 1`,
          [data.shift_id]
        );
        if ((shiftRes.rowCount || 0) === 0) throw new TenantAuthError('Turno de caja no encontrado.', 404);
        assertStoreInScope(scope, shiftRes.rows[0].store_id, 'turno de caja');
      }

      const res = await client.query(`SELECT platform.rpc_core_record_withholding($1, $2::jsonb, $3) AS res`, [
        schema,
        JSON.stringify(data),
        ctx.staffProfileId,
      ]);
      const payload = res.rows[0].res;
      await writeTenantAuditLog(client, {
        actorId: ctx.staff.id,
        actorName: ctx.staff.full_name,
        actorRole: ctx.staff.role,
        action: `WITHHOLDING_${data.direction}_POSTED`,
        entity: 'tax_withholding_voucher',
        entityId: payload.voucher.id,
        newData: {
          certificate_number: payload.voucher.certificate_number,
          total_withheld_primary: payload.voucher.total_withheld_primary,
        },
      });
      return payload;
    });

    if (out?.voucher?.id && out.voucher.edi_status === 'PENDING_SEND') {
      const voucherId = out.voucher.id;
      scheduleAfterResponse(() =>
        tryAutoDispatchEntity(schema, slug, 'WITHHOLDING_VOUCHER', voucherId).catch((err) => {
          console.error('[fiscal/withholdings after EDI dispatch]', err);
          return null;
        })
      );
    }

    return NextResponse.json(out, { status: 201 });
  } catch (err) {
    return safeApiErrorResponse(err, 'Error registrando retención', {
      defaultStatus: 400,
      logLabel: '[fiscal/withholdings POST]',
    });
  }
}
