import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import {
  createSignedSessionToken,
  LOGOUT_FLAG_COOKIE,
  STAFF_SESSION_COOKIE,
  verifyImpersonationToken,
} from '@/lib/auth/session';
import { isAllowedSuperAdminEmail } from '@/lib/auth/tenant-guard';
import { getTrustedClientIp } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(
    { error: 'Method Not Allowed. Usa POST para canjear el token de impersonación.' },
    { status: 405, headers: { Allow: 'POST' } }
  );
}

async function extractImpersonationToken(request: NextRequest): Promise<string | null> {
  const ctype = (request.headers.get('content-type') || '').toLowerCase();
  if (ctype.includes('application/json')) {
    const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
    return typeof body?.token === 'string' ? body.token : null;
  }
  if (ctype.includes('application/x-www-form-urlencoded') || ctype.includes('multipart/form-data')) {
    const fd = await request.formData().catch(() => null);
    const val = fd?.get('token');
    return typeof val === 'string' ? val : null;
  }
  const raw = await request.text().catch(() => '');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { token?: unknown };
    if (typeof parsed?.token === 'string') return parsed.token;
  } catch {
    const params = new URLSearchParams(raw);
    const t = params.get('token');
    if (t) return t;
  }
  return null;
}

export async function POST(request: NextRequest) {
  try {
    const token = await extractImpersonationToken(request);
    if (!token) {
      return NextResponse.json({ error: 'Token de impersonación requerido' }, { status: 400 });
    }

    const payload = verifyImpersonationToken(token);
    if (!payload) {
      return NextResponse.json(
        { error: 'Token de impersonación inválido o expirado' },
        { status: 401 }
      );
    }

    const tenantSlug = payload.tenant_slug.toLowerCase().trim();
    const lockedTenantSlug = process.env.NEXT_PUBLIC_DEFAULT_TENANT_SLUG?.toLowerCase().trim();
    if (lockedTenantSlug && tenantSlug !== lockedTenantSlug) {
      return NextResponse.json(
        { error: 'Token de impersonación emitido para otro comercio' },
        { status: 403 }
      );
    }

    if (!isAllowedSuperAdminEmail(payload.admin_email)) {
      return NextResponse.json({ error: 'Super Admin no autorizado para impersonar' }, { status: 403 });
    }

    // SEC-08 / R4-02: Validación y redención atómica vía RPC SECURITY DEFINER en platform
    const ipAddress = getTrustedClientIp(request.headers);
    type RedeemResult = {
      ok?: boolean;
      status?: number;
      error?: string;
      admin?: { id: string; email: string; full_name: string; token_version: number };
      tenant?: { id: string; slug: string; db_schema_name: string; status: string };
      owner?: { id: string; email: string; full_name: string; role: string; token_version: number };
    };
    const rpcRes = await pool.query<{ res: RedeemResult }>(
      `SELECT platform.rpc_redeem_impersonation($1::uuid, $2, $3, $4) AS res`,
      [
        payload.admin_id,
        tenantSlug,
        payload.jti,
        ipAddress === 'unknown' ? null : ipAddress,
      ]
    );
    const redeem = rpcRes.rows[0]?.res;
    if (!redeem?.ok || !redeem.admin || !redeem.tenant || !redeem.owner) {
      return NextResponse.json(
        { error: redeem?.error || 'No se pudo procesar impersonación' },
        { status: Number(redeem?.status || 403) }
      );
    }

    const { admin, tenant, owner } = redeem;
    if (!isAllowedSuperAdminEmail(admin.email)) {
      return NextResponse.json({ error: 'Super Admin no autorizado para impersonar' }, { status: 403 });
    }

    const adminTokenVersion =
      typeof payload.admin_ver === 'number' && payload.admin_ver >= 1
        ? payload.admin_ver
        : typeof admin.token_version === 'number' && admin.token_version >= 1
          ? admin.token_version
          : 1;

    // 5. Emitir cookie de sesión firmada del comercio conservando impersonatedBy + token_version (TTL 4h)
    const sessionToken = createSignedSessionToken(
      {
        kind: 'tenant_staff',
        staffId: owner.id,
        tenantSlug: tenant.slug,
        schemaName: tenant.db_schema_name,
        role: owner.role,
        email: owner.email,
        fullName: owner.full_name,
        ver: Number(owner.token_version ?? 1),
        jti: payload.jti,
        impersonatedBy: {
          adminId: admin.id,
          adminEmail: admin.email,
          adminVer: adminTokenVersion,
        },
      },
      60 * 60 * 4
    );

    const response = NextResponse.redirect(new URL(`/t/${tenant.slug}/admin`, request.url), {
      status: 303,
    });
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.headers.set('Cache-Control', 'private, no-store');
    response.cookies.set(STAFF_SESSION_COOKIE, sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 4,
    });
    response.cookies.delete(LOGOUT_FLAG_COOKIE);
    for (const c of request.cookies.getAll()) {
      if (c.name.startsWith('sb-')) {
        response.cookies.delete(c.name);
      }
    }
    return response;
  } catch (error) {
    console.error('Impersonate error:', error);
    return NextResponse.json(
      { error: 'Error procesando impersonación' },
      { status: 500 }
    );
  }
}
