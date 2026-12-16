import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantDb } from '@/lib/db';
import {
  getRequestClientIp,
  mapAppointmentSqlError,
  resolvePublicAppointmentsTenant,
} from '@/lib/plugins/appointments-server';
import { normalizeDigits } from '@/lib/plugins/appointments-booking';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import { verifyProofUploadReceipt } from '@/lib/auth/session';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { scheduleTenantAppointmentBroadcast } from '@/lib/realtime/server-broadcast';

export const dynamic = 'force-dynamic';

const publicPaymentSchema = z.object({
  booking_id: z.string().uuid(),
  customer_id_number: z.string().trim().min(5, 'Se requiere cédula o documento de identidad.'),
  phone_last4: z.string().trim().regex(/^\d{4}$/, 'Se requieren los últimos 4 dígitos del teléfono.'),
  payment_kind: z.enum(['DEPOSIT', 'FULL']).default('DEPOSIT'),
  method: z.string().trim().min(2).max(40),
  currency: z.string().trim().min(2).max(10).default('USD'),
  amount_original: z.coerce.number().positive(),
  exchange_rate_applied: z.coerce.number().positive().optional(),
  reference_number: z.string().trim().min(4, 'Ingresa al menos 4 caracteres de referencia').max(80),
  bank_source: z.string().trim().max(40).optional(),
  proof_file_hash: z.string().trim().max(128).optional().nullable(),
  proof_r2_key: z.string().trim().max(300).optional().nullable(),
  proof_receipt: z.string().trim().max(512).optional().nullable(),
  idempotency_key: z.string().trim().max(120).optional().nullable(),
});

function validateAndNormalizeProofKey(
  rawProof: string | null | undefined,
  tenantSlug: string
): string | null | undefined {
  if (rawProof === undefined) return undefined;
  if (rawProof === null || rawProof.trim() === '') return null;

  const trimmed = rawProof.trim();
  const normalized = trimmed.startsWith('/api/media/')
    ? trimmed.slice('/api/media/'.length)
    : trimmed;

  if (
    !normalized ||
    normalized.startsWith('/') ||
    normalized.includes('..') ||
    normalized.includes('\\') ||
    normalized.includes('\0') ||
    normalized.includes('?') ||
    normalized.includes('#')
  ) {
    return undefined;
  }

  const escapedSlug = tenantSlug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${escapedSlug}/proofs/[a-zA-Z0-9._-]+$`);
  if (!pattern.test(normalized)) {
    return undefined;
  }

  const fileSegment = normalized.slice(`${tenantSlug}/proofs/`.length);
  if (fileSegment === '.' || fileSegment === '..') {
    return undefined;
  }

  return normalized;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const apptCtx = await resolvePublicAppointmentsTenant(slug);
    if (!apptCtx) {
      return NextResponse.json({ error: 'Módulo de citas no disponible.' }, { status: 404 });
    }

    const ip = getRequestClientIp(req);
    const rl = await checkRateLimit(`appt_pay:${apptCtx.slug}:${ip}`, 15, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.resetAt, 'Demasiados intentos. Espera un minuto.');
    }

    const body = await req.json();
    const idempKey = extractIdempotencyKey(body?.idempotency_key, req.headers);
    const parsed = publicPaymentSchema.safeParse({
      ...body,
      idempotency_key: idempKey ?? body?.idempotency_key,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos de pago inválidos' },
        { status: 400 }
      );
    }
    const d = parsed.data;

    let canonicalProofKey: string | null = null;
    if (d.proof_r2_key !== undefined && d.proof_r2_key !== null && d.proof_r2_key.trim() !== '') {
      const normalizedProof = validateAndNormalizeProofKey(d.proof_r2_key, apptCtx.slug);
      if (normalizedProof === undefined) {
        return NextResponse.json(
          { error: 'Ruta de comprobante inválida.' },
          { status: 400 }
        );
      }
      canonicalProofKey = normalizedProof;
    }

    const hasAnyProofField = Boolean(
      canonicalProofKey ||
        (d.proof_file_hash && d.proof_file_hash.trim() !== '') ||
        (d.proof_receipt && d.proof_receipt.trim() !== '')
    );
    if (
      hasAnyProofField &&
      (!canonicalProofKey ||
        !d.proof_file_hash ||
        !verifyProofUploadReceipt(
          d.proof_receipt,
          apptCtx.slug,
          `/api/media/${canonicalProofKey}`,
          d.proof_file_hash
        ))
    ) {
      return NextResponse.json(
        { error: 'Comprobante de pago inválido o alterado. Vuelve a subir la captura.' },
        { status: 400 }
      );
    }

    const {
      exchange_rate_applied: _ignoredClientRate,
      proof_receipt: _ignoredProofReceipt,
      ...restPayload
    } = d;
    void _ignoredClientRate;
    void _ignoredProofReceipt;
    const sanitizedPayload = {
      ...restPayload,
      proof_r2_key: canonicalProofKey,
      idempotency_key: idempKey || d.idempotency_key || null,
    };

    const resData = await withTenantDb(apptCtx.dbSchemaName, null, async (client) => {
      const ownerCheck = await client.query(
        `SELECT customer_id_digits, customer_phone_digits FROM appt_bookings WHERE id = $1 LIMIT 1`,
        [d.booking_id]
      );
      const bk = ownerCheck.rows[0];
      const inputIdDigits = normalizeDigits(d.customer_id_number);
      const bkIdDigits = normalizeDigits(String(bk?.customer_id_digits || ''));
      const bkPhoneLast4 = normalizeDigits(String(bk?.customer_phone_digits || '')).slice(-4);
      const verified =
        Boolean(bk) &&
        inputIdDigits.length >= 5 &&
        bkIdDigits === inputIdDigits &&
        bkPhoneLast4.length === 4 &&
        bkPhoneLast4 === d.phone_last4;

      if (!verified) {
        return NextResponse.json(
          {
            error:
              'No pudimos verificar los datos de la cita. Verifica tu cédula y últimos 4 dígitos del teléfono.',
          },
          { status: 403 }
        );
      }

      const rpcRes = await client.query(
        `SELECT platform.rpc_appt_submit_payment($1, $2, $3::jsonb, NULL) AS res`,
        [apptCtx.dbSchemaName, apptCtx.tenantId, JSON.stringify(sanitizedPayload)]
      );
      return rpcRes.rows[0].res;
    });

    if (resData instanceof NextResponse) return resData;

    scheduleTenantAppointmentBroadcast(apptCtx.slug, {
      type: 'PAYMENT_REPORTED',
      bookingId: resData.booking?.id,
      bookingCode: resData.booking?.booking_code,
      status: resData.booking?.status,
      storeId: resData.booking?.store_id,
    });

    return NextResponse.json(resData, { status: resData?.idempotent ? 200 : 201 });
  } catch (err) {
    return mapAppointmentSqlError(err);
  }
}
