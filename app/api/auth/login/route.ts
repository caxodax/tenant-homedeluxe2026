import { NextRequest, NextResponse } from 'next/server';
import { assertValidTenantSchema, pool } from '@/lib/db';
import { createClient } from '@/lib/supabase/server';
import {
  createSignedSessionToken,
  isSuperAdminMfaEnforced,
  LOGOUT_FLAG_COOKIE,
  STAFF_SESSION_COOKIE,
  SUPER_ADMIN_SESSION_TTL_SECONDS,
  verifyPassword,
} from '@/lib/auth/session';
import { decryptTotpSecret, verifyTotpCode } from '@/lib/auth/totp';
import { isAllowedSuperAdminEmail } from '@/lib/auth/tenant-guard';
import { getDefaultLandingPath } from '@/lib/auth/rbac';
import {
  checkRateLimit,
  getClientIpSubnetPrefix,
  getTrustedClientIp,
  peekRateLimit,
  rateLimitExceededResponse,
} from '@/lib/rate-limit';
import { z } from 'zod';

function clearSbCookies(request: NextRequest, response: NextResponse) {
  for (const c of request.cookies.getAll()) {
    if (c.name.startsWith('sb-')) {
      response.cookies.delete(c.name);
    }
  }
}

const loginSchema = z.object({
  email: z.string().trim().email('Correo electrónico inválido'),
  password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(128),
  slug: z.string().trim().optional(),
  totpCode: z.string().trim().max(16).optional(),
});

async function verifySuperAdminPassword(email: string, password: string): Promise<{
  id: string;
  email: string;
  full_name: string;
  token_version: number;
  must_change_password: boolean;
  mfa_enabled: boolean;
  mfa_totp_secret_enc: string | null;
  mfa_last_used_step: number | null;
} | null> {
  if (!isAllowedSuperAdminEmail(email)) return null;

  let res;
  try {
    res = await pool.query(
      `SELECT id, email, full_name, password_hash, token_version,
              COALESCE(must_change_password, false) AS must_change_password,
              COALESCE(mfa_enabled, false) AS mfa_enabled,
              mfa_totp_secret_enc,
              mfa_last_used_step
       FROM platform.super_admins
       WHERE lower(email) = lower($1) AND is_active = true
       LIMIT 1`,
      [email]
    );
  } catch (err) {
    // En deployments aislados con role_tenant_*, platform.super_admins está denegado (42501)
    if ((err as { code?: string })?.code === '42501') {
      return null;
    }
    throw err;
  }
  if ((res.rowCount || 0) === 0) return null;
  const admin = res.rows[0];
  const base = {
    id: admin.id as string,
    email: admin.email as string,
    full_name: admin.full_name as string,
    token_version: Number(admin.token_version ?? 1),
    must_change_password: Boolean(admin.must_change_password),
    mfa_enabled: Boolean(admin.mfa_enabled),
    mfa_totp_secret_enc: (admin.mfa_totp_secret_enc as string | null) ?? null,
    mfa_last_used_step: admin.mfa_last_used_step != null ? Number(admin.mfa_last_used_step) : null,
  };

  if (await verifyPassword(password, admin.password_hash)) {
    return base;
  }

  // Verificar hashes bcrypt/pgcrypto generados desde SQL inicial
  if (admin.password_hash && admin.password_hash.startsWith('$2')) {
    const pgCheck = await pool.query(
      `SELECT (password_hash = crypt($1, password_hash)) AS ok FROM platform.super_admins WHERE id = $2`,
      [password, admin.id]
    );
    if (pgCheck.rows[0]?.ok === true) {
      return base;
    }
  }

  // No hacer fallback saliente a Supabase Auth si ya existe un hash scrypt$ local
  if (!admin.password_hash?.startsWith('scrypt$')) {
    try {
      const supabase = await createClient();
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (!error && data.user && Boolean(data.user.email_confirmed_at)) {
        return base;
      }
    } catch {
      // ignore
    }
  }

  return null;
}

type SuperAdminRecord = NonNullable<Awaited<ReturnType<typeof verifySuperAdminPassword>>>;

async function validateSuperAdminLoginGate(
  superAdmin: SuperAdminRecord,
  totpCode?: string
): Promise<
  | { ok: true; aal: 'aal1' | 'aal2'; mfaVerifiedAt?: number }
  | { ok: false; response: NextResponse }
> {
  if (superAdmin.must_change_password) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'Debes rotar la contraseña inicial en el Control Plane antes de ingresar.',
          code: 'MUST_CHANGE_PASSWORD',
        },
        { status: 403 }
      ),
    };
  }

  const mfaRequired = isSuperAdminMfaEnforced() || superAdmin.mfa_enabled;
  if (!mfaRequired) {
    return { ok: true, aal: 'aal1' };
  }

  if (!superAdmin.mfa_enabled || !superAdmin.mfa_totp_secret_enc) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'Debes activar MFA (TOTP) en el Control Plane antes de ingresar como Super Admin.',
          code: 'MFA_ENROLL_REQUIRED',
        },
        { status: 403 }
      ),
    };
  }

  if (!totpCode) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Ingresa tu código MFA de 6 dígitos.', code: 'MFA_REQUIRED' },
        { status: 403 }
      ),
    };
  }

  let secret: string;
  try {
    secret = decryptTotpSecret(superAdmin.mfa_totp_secret_enc);
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'Ingresa desde el Control Plane con MFA y utiliza impersonación segura.',
          code: 'MFA_CONTROL_PLANE_ONLY',
        },
        { status: 403 }
      ),
    };
  }

  const check = verifyTotpCode(secret, totpCode, {
    lastUsedStep: superAdmin.mfa_last_used_step,
  });
  if (!check.valid || check.step == null) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Código MFA inválido o ya utilizado.' },
        { status: 401 }
      ),
    };
  }

  const casRes = await pool.query(
    `UPDATE platform.super_admins
     SET mfa_last_used_step = $1, last_login_at = now()
     WHERE id = $2
       AND (mfa_last_used_step IS NULL OR mfa_last_used_step < $1)
     RETURNING id`,
    [check.step, superAdmin.id]
  );
  if ((casRes.rowCount || 0) === 0) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Código MFA inválido o ya utilizado.' },
        { status: 401 }
      ),
    };
  }

  return {
    ok: true,
    aal: 'aal2',
    mfaVerifiedAt: Math.floor(Date.now() / 1000),
  };
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Credenciales inválidas' },
        { status: 400 }
      );
    }

    const { email, password, slug, totpCode } = parsed.data;
    const isProd = process.env.NODE_ENV === 'production';

    const clientIp = getTrustedClientIp(request.headers);
    const subnetPrefix = getClientIpSubnetPrefix(clientIp);
    const emailLower = email.toLowerCase();
    const ipKey = `login-ip:${clientIp}`;
    const idKey = `login-id:${clientIp}:${emailLower}`;
    const acctKey = `login-acct:${subnetPrefix}:${emailLower}`;

    const ipRl = await peekRateLimit(ipKey, 20, 10 * 60_000);
    if (!ipRl.allowed) {
      return rateLimitExceededResponse(ipRl.resetAt, 'Demasiados intentos de inicio de sesión. Espera unos minutos.');
    }
    const idRl = await peekRateLimit(idKey, 10, 10 * 60_000);
    if (!idRl.allowed) {
      return rateLimitExceededResponse(idRl.resetAt, 'Demasiados intentos para este usuario. Espera unos minutos.');
    }
    const acctRl = await peekRateLimit(acctKey, 15, 15 * 60_000);
    if (!acctRl.allowed) {
      return rateLimitExceededResponse(
        acctRl.resetAt,
        'Cuenta bloqueada temporalmente por demasiados intentos. Espera 15 minutos.'
      );
    }

    const recordFailedAttempt = async () => {
      await Promise.all([
        checkRateLimit(ipKey, 20, 10 * 60_000),
        checkRateLimit(idKey, 10, 10 * 60_000),
        checkRateLimit(acctKey, 15, 15 * 60_000),
      ]);
    };

    if (slug) {
      const normalizedSlug = slug.toLowerCase().trim();
      const tRes = await pool.query(
        `SELECT id, slug, db_schema_name, status, COALESCE(hidden_modules, '{}'::text[]) AS hidden_modules FROM platform.tenants WHERE slug = $1 LIMIT 1`,
        [normalizedSlug]
      );
      if ((tRes.rowCount || 0) === 0) {
        await recordFailedAttempt();
        return NextResponse.json({ error: 'Comercio no encontrado' }, { status: 404 });
      }
      const tenant = tRes.rows[0];
      tenant.db_schema_name = assertValidTenantSchema(tenant.db_schema_name);
      if (tenant.status !== 'active' && tenant.status !== 'trial') {
        return NextResponse.json({ error: 'Comercio inactivo o suspendido' }, { status: 403 });
      }

      // 1. Buscar staff del comercio
      const staffRes = await pool.query(
        `SELECT id, email, full_name, role, password_hash, auth_user_id, token_version
         FROM "${tenant.db_schema_name}".staff_profiles
         WHERE lower(email) = lower($1) AND is_active = true
         LIMIT 1`,
        [email]
      );

      if ((staffRes.rowCount || 0) > 0) {
        const staff = staffRes.rows[0];
        let authenticated = await verifyPassword(password, staff.password_hash);

        if (!authenticated && !staff.password_hash?.startsWith('scrypt$')) {
          try {
            const supabase = await createClient();
            const { data, error } = await supabase.auth.signInWithPassword({ email, password });
            if (!error && data.user && Boolean(data.user.email_confirmed_at)) {
              authenticated = true;
              if (!staff.auth_user_id) {
                await pool.query(
                  `UPDATE "${tenant.db_schema_name}".staff_profiles SET auth_user_id = $1, updated_at = now() WHERE id = $2`,
                  [data.user.id, staff.id]
                );
              }
            }
          } catch {
            // ignore
          }
        }

        if (authenticated) {
          const token = createSignedSessionToken({
            kind: 'tenant_staff',
            staffId: staff.id,
            email: staff.email,
            fullName: staff.full_name,
            role: staff.role,
            tenantSlug: tenant.slug,
            schemaName: tenant.db_schema_name,
            ver: Number(staff.token_version ?? 1),
          });

          const response = NextResponse.json({
            success: true,
            redirectTo: getDefaultLandingPath(tenant.slug, staff.role, tenant.hidden_modules),
            staff: {
              id: staff.id,
              email: staff.email,
              full_name: staff.full_name,
              role: staff.role,
            },
          });

          response.cookies.set(STAFF_SESSION_COOKIE, token, {
            httpOnly: true,
            sameSite: 'lax',
            secure: isProd,
            path: '/',
            maxAge: 60 * 60 * 24 * 7,
          });
          response.cookies.delete(LOGOUT_FLAG_COOKIE);
          clearSbCookies(request, response);
          return response;
        }
      }

      // 2. Verificar si es Super Admin supervisando ese comercio
      const superAdmin = await verifySuperAdminPassword(email, password);
      if (superAdmin) {
        const gate = await validateSuperAdminLoginGate(superAdmin, totpCode);
        if (!gate.ok) {
          if (gate.response.status === 401) await recordFailedAttempt();
          return gate.response;
        }

        const token = createSignedSessionToken({
          kind: 'super_admin',
          staffId: superAdmin.id,
          email: superAdmin.email,
          fullName: superAdmin.full_name,
          role: 'OWNER',
          ver: superAdmin.token_version,
          aal: gate.aal,
          ...(gate.mfaVerifiedAt ? { mfaVerifiedAt: gate.mfaVerifiedAt } : {}),
        });
        const response = NextResponse.json({
          success: true,
          redirectTo: `/t/${tenant.slug}/admin`,
          staff: { id: 'super_admin', email: superAdmin.email, full_name: superAdmin.full_name, role: 'OWNER' },
        });
        response.cookies.set(STAFF_SESSION_COOKIE, token, {
          httpOnly: true,
          sameSite: 'lax',
          secure: isProd,
          path: '/',
          maxAge: SUPER_ADMIN_SESSION_TTL_SECONDS,
        });
        response.cookies.delete(LOGOUT_FLAG_COOKIE);
        clearSbCookies(request, response);
        return response;
      }

      await recordFailedAttempt();
      return NextResponse.json(
        { error: 'Correo o contraseña incorrectos, o usuario sin acceso a este comercio.' },
        { status: 401 }
      );
    }

    // Login global (/login -> /)
    const superAdmin = await verifySuperAdminPassword(email, password);
    if (!superAdmin) {
      await recordFailedAttempt();
      return NextResponse.json(
        { error: 'Credenciales de administrador inválidas.' },
        { status: 401 }
      );
    }
    const gate = await validateSuperAdminLoginGate(superAdmin, totpCode);
    if (!gate.ok) {
      if (gate.response.status === 401) await recordFailedAttempt();
      return gate.response;
    }

    const token = createSignedSessionToken({
      kind: 'super_admin',
      staffId: superAdmin.id,
      email: superAdmin.email,
      fullName: superAdmin.full_name,
      role: 'SUPER_ADMIN',
      ver: superAdmin.token_version,
      aal: gate.aal,
      ...(gate.mfaVerifiedAt ? { mfaVerifiedAt: gate.mfaVerifiedAt } : {}),
    });

    const response = NextResponse.json({
      success: true,
      redirectTo: '/',
      user: {
        id: superAdmin.id,
        email: superAdmin.email,
        full_name: superAdmin.full_name,
        aal: gate.aal,
      },
    });
    response.cookies.set(STAFF_SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      path: '/',
      maxAge: SUPER_ADMIN_SESSION_TTL_SECONDS,
    });
    response.cookies.delete(LOGOUT_FLAG_COOKIE);
    clearSbCookies(request, response);
    return response;
  } catch (error) {
    console.error('Login error:', error);
    return NextResponse.json({ error: 'Error al iniciar sesión' }, { status: 500 });
  }
}
