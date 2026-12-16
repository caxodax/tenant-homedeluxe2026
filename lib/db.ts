// lib/db.ts — Conexión transaccional PostgreSQL con aislamiento de esquemas (Blast Radius = 0)
import { Pool, type PoolClient, type QueryResultRow } from 'pg';

let warnedTlsFallback = false;

export function buildPgSslConfig(
  env: Record<string, string | undefined> = process.env
): false | { rejectUnauthorized: boolean; ca?: string } | undefined {
  const caCert = env.DATABASE_CA_CERT?.trim();
  if (caCert) {
    return {
      rejectUnauthorized: true,
      ca: caCert.replace(/\\n/g, '\n'),
    };
  }
  if (env.DATABASE_TLS_REJECT_UNAUTHORIZED === 'true') {
    return { rejectUnauthorized: true };
  }
  const prod = env.NODE_ENV === 'production';
  const cloud =
    Boolean(env.DATABASE_URL?.includes('supabase')) ||
    Boolean(env.DATABASE_URL?.includes('pooler'));
  if (env.DATABASE_TLS_ALLOW_INSECURE === 'true') {
    if (!warnedTlsFallback && (prod || cloud)) {
      warnedTlsFallback = true;
      console.warn('[pg tls] DATABASE_TLS_ALLOW_INSECURE=true activa TLS sin verificación de CA.');
    }
    return { rejectUnauthorized: false };
  }
  if (prod || cloud) {
    return { rejectUnauthorized: true };
  }
  return undefined;
}

const globalForPg = globalThis as unknown as { marketosAppPool?: Pool };

const pool =
  globalForPg.marketosAppPool ??
  new Pool({
    connectionString: process.env.DATABASE_URL,
    max: process.env.VERCEL ? 4 : 15,
    idleTimeoutMillis: 15000,
    connectionTimeoutMillis: 8000,
    statement_timeout: 15000,
    query_timeout: 15000,
    keepAlive: true,
    ssl: buildPgSslConfig(),
  });

if (!globalForPg.marketosAppPool) {
  pool.on('error', (err) => {
    console.warn('[MarketOS pg pool] conexión inactiva cerrada:', err.message);
  });
  globalForPg.marketosAppPool = pool;
}

const TENANT_SCHEMA_REGEX = /^tenant_[a-z0-9_]{3,63}$/;
const UUID_STRICT_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertValidTenantSchema(schema: string): string {
  const normalized = String(schema || '').trim();
  if (!TENANT_SCHEMA_REGEX.test(normalized)) {
    throw new Error(`Schema name inválido: ${schema}`);
  }
  return normalized;
}

/**
 * Ejecuta una operación de base de datos aislada en el esquema del inquilino.
 * Inyecta SET LOCAL search_path dentro de un bloque BEGIN ... COMMIT.
 * Garantiza que ninguna conexión devuelta al pool retenga variables o esquemas anteriores.
 */
export interface WithTenantDbOptions {
  dbPool?: Pick<Pool, 'connect'>;
}

export async function withTenantDb<T>(
  tenantSchema: string,
  userId: string | null,
  callback: (client: PoolClient) => Promise<T>,
  options?: WithTenantDbOptions
): Promise<T> {
  // Validación estricta del nombre de esquema para evitar inyección SQL
  const safeSchema = assertValidTenantSchema(tenantSchema);
  const targetPool = options?.dbPool ?? pool;

  const client = await targetPool.connect();
  let destroyClient = false;
  try {
    await client.query('BEGIN');

    // Inyección combinada en 1 solo roundtrip PG (vida exclusiva durante la transacción)
    const hasInlineUuid = Boolean(userId && UUID_STRICT_RE.test(userId));
    const baseSet =
      process.env.DISABLE_TENANT_SET_ROLE === 'true'
        ? `SET LOCAL search_path TO "${safeSchema}", platform, public, pg_temp`
        : `SET LOCAL search_path TO "${safeSchema}", platform, public, pg_temp; SET LOCAL ROLE "role_${safeSchema}"`;
    const userSetClause = hasInlineUuid ? `; SET LOCAL "app.current_user_id" = '${userId}'` : '';
    const setupSql = `${baseSet}; SET LOCAL lock_timeout = '5s'; SET LOCAL idle_in_transaction_session_timeout = '30s'${userSetClause}`;
    await client.query(setupSql);

    if (userId && !hasInlineUuid) {
      await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [userId]);
    }

    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      destroyClient = true;
    }
    throw error;
  } finally {
    // Liberación inmediata al pool (SET LOCAL search_path, ROLE y app.current_user_id expiran en COMMIT/ROLLBACK)
    client.release(destroyClient);
  }
}

const SAVEPOINT_NAME_REGEX = /^[a-zA-Z_][a-zA-Z0-9_]{0,60}$/;

/**
 * Ejecuta una consulta opcional (tablas de plugins o tablas auxiliares) dentro de
 * una transacción existente aislada con SAVEPOINT, evitando que un error SQL
 * (p. ej. 42P01 relación inexistente) aborte toda la transacción con 25P02.
 * IMPORTANTE: Invocar secuencialmente tras Promise.all, nunca en paralelo sobre el mismo PoolClient.
 */
export async function queryOptionalWithSavepoint<
  T extends QueryResultRow = Record<string, unknown>,
>(
  client: PoolClient,
  savepointName: string,
  sql: string,
  params: unknown[] = []
): Promise<{ rows: T[]; rowCount: number } | null> {
  if (!SAVEPOINT_NAME_REGEX.test(savepointName)) {
    throw new Error(`Nombre de SAVEPOINT inválido: ${savepointName}`);
  }

  await client.query(`SAVEPOINT ${savepointName}`);
  try {
    const res = await client.query<T>(sql, params);
    await client.query(`RELEASE SAVEPOINT ${savepointName}`);
    return {
      rows: res.rows,
      rowCount: res.rowCount ?? res.rows.length,
    };
  } catch {
    await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
    await client.query(`RELEASE SAVEPOINT ${savepointName}`);
    return null;
  }
}

export { pool };
