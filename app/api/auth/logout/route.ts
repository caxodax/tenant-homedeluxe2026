import { createHash } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { assertValidTenantSchema, pool } from '@/lib/db';
import {
  LOGOUT_FLAG_COOKIE,
  STAFF_SESSION_COOKIE,
  verifySignedSessionToken,
} from '@/lib/auth/session';

export async function POST(request: NextRequest) {
  // SEC-08 / R3-11: Revocación real en BD incrementando token_version (o invalidando impersonación individual)
  try {
    const rawToken = request.cookies.get(STAFF_SESSION_COOKIE)?.value;
    const session = verifySignedSessionToken(rawToken);
    if (session?.staffId) {
      if (session.kind === 'tenant_staff' && session.schemaName) {
        if (!session.impersonatedBy?.adminId) {
          const safeSchema = assertValidTenantSchema(session.schemaName);
          await pool.query(
            `UPDATE "${safeSchema}".staff_profiles
             SET token_version = token_version + 1, updated_at = now()
             WHERE id = $1`,
            [session.staffId]
          );
        } else if (rawToken) {
          const impId =
            session.jti || createHash('sha256').update(rawToken).digest('hex').slice(0, 32);
          await pool.query(
            `SELECT platform.rpc_revoke_impersonation_jti($1, $2)`,
            [impId, 60 * 60 * 4]
          );
        }
      } else if (session.kind === 'super_admin' && typeof session.ver === 'number') {
        await pool.query(
          `SELECT platform.rpc_bump_super_admin_token_version($1::uuid, $2::integer)`,
          [session.staffId, session.ver]
        );
      }
    }
  } catch {
    // Asegurar cierre de cookies incluso si falla la revocación remota
  }

  const pendingCookies: Array<{ name: string; value: string; options?: Record<string, unknown> }> = [];
  try {
    if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
      const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        {
          cookies: {
            getAll: () => request.cookies.getAll(),
            setAll: (cookiesToSet) => {
              for (const c of cookiesToSet) {
                pendingCookies.push({ name: c.name, value: c.value, options: c.options });
              }
            },
          },
        }
      );
      await supabase.auth.signOut().catch(() => {});
    }
  } catch {
    // ignore supabase signout errors
  }

  const response = NextResponse.json({ success: true });
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Clear-Site-Data', '"cache"');
  for (const c of pendingCookies) {
    response.cookies.set(c.name, c.value, c.options as Parameters<typeof response.cookies.set>[2]);
  }
  for (const c of request.cookies.getAll()) {
    if (c.name.startsWith('sb-')) {
      response.cookies.delete(c.name);
    }
  }
  response.cookies.delete(STAFF_SESSION_COOKIE);
  response.cookies.set(LOGOUT_FLAG_COOKIE, '1', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  return response;
}
