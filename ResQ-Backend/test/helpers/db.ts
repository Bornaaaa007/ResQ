import { Pool, PoolClient } from 'pg';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/resq_test';
export const pool = new Pool({ connectionString: TEST_DB, max: 8, options: '-c search_path=public,extensions' });

/** Privileged (owner) connection = what the backend's `withService` uses. */
export const q = (sql: string, params: any[] = []) => pool.query(sql, params);

/** Runs fn exactly like the backend's user-scoped transaction: JWT claims + SET LOCAL ROLE authenticated. */
export async function asUser<T>(uid: string | null, fn: (c: PoolClient) => Promise<T>, role = 'authenticated'): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(uid ? { sub: uid, role: 'authenticated' } : {})]);
    await c.query(`SET LOCAL ROLE ${role}`);
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}

export const uid = (p: string) => `${p}_${Math.random().toString(36).slice(2, 10)}`;
export const uuid = () => (require('crypto') as typeof import('crypto')).randomUUID();

export async function makeUser(prefix = 'u', opts: { phone?: string; roles?: string[] } = {}) {
  const id = uid(prefix);
  await q('SELECT fn_register_user($1,$2,$3,$4,$5,$6)', [id, `Test ${prefix}`, opts.phone ?? null, `${id}@example.test`, 'en', false]);
  for (const r of opts.roles ?? []) await q('INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE code=$2 ON CONFLICT DO NOTHING', [id, r]);
  return id;
}
export async function contactRow(userId: string, phone: string, extra = {}) {
  const r = await q(`INSERT INTO emergency_contacts (user_id, contact_name, phone, relationship_type_id, priority)
                     VALUES ($1,'Contact Person',$2,(SELECT relationship_type_id FROM relationship_types WHERE code='FRIEND'),1) RETURNING contact_id`, [userId, phone]);
  return r.rows[0].contact_id as string;
}
/** expects the statement to be rejected; returns the error message */
export async function denied(fn: () => Promise<unknown>): Promise<string> {
  try { await fn(); } catch (e: any) { return String(e.message); }
  throw new Error('Expected the database to reject this, but it succeeded');
}
export const closePool = () => pool.end();
