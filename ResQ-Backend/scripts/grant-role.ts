/** Bootstrap the first administrator (there is intentionally no API for it).
 *  Usage: npm run admin:grant -- <firebase-uid> ADMIN
 *  The user must already have signed in once (so a profile exists). Uses the privileged DATABASE_URL and writes an audit row. */
import 'dotenv/config';
import { Client } from 'pg';

async function main() {
  const [uid, role = 'ADMIN'] = process.argv.slice(2);
  if (!uid) { console.error('usage: npm run admin:grant -- <firebase-uid> [ROLE]'); process.exit(2); }
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false } });
  await c.connect();
  try {
    const u = await c.query('SELECT 1 FROM users WHERE user_id = $1 AND account_status = $2', [uid, 'ACTIVE']);
    if (!u.rowCount) throw new Error('No active ResQ profile for that uid. Sign in with the app once first.');
    const r = await c.query('INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE code = $2 ON CONFLICT DO NOTHING', [uid, role.toUpperCase()]);
    await c.query(`SELECT fn_audit(NULL, 'role.grant', 'user', $1, $2::jsonb)`, [uid, JSON.stringify({ role: role.toUpperCase(), via: 'cli' })]);
    console.log(r.rowCount ? `Granted ${role.toUpperCase()} to ${uid}` : `${uid} already has ${role.toUpperCase()}`);
  } finally { await c.end(); }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
