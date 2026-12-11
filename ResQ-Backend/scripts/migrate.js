#!/usr/bin/env node
/* ResQ migration runner.  Usage: node scripts/migrate.js <up|status|seed|seed-dev|reset-local>
 * - plain ordered SQL files (001..011, 101..106), one transaction per file
 * - checksum recorded; an already-applied file that changed is refused (no second, competing history)
 * - DATABASE_URL is read from the environment (or .env via dotenv if installed) */
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
try { require('dotenv').config(); } catch (_) { /* optional */ }
const { Client } = require('pg');

const root = path.resolve(__dirname, '..', 'database');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const files = (dir, re) => fs.readdirSync(path.join(root, dir)).filter((f) => re.test(f)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10));

async function main() {
  const cmd = process.argv[2] || 'status';
  const url = process.env.DATABASE_URL;
  if (!url) { console.error('DATABASE_URL is not set'); process.exit(2); }
  const local = /localhost|127\.0\.0\.1/.test(url);
  const c = new Client({ connectionString: url, ssl: process.env.DATABASE_SSL === 'false' || (local && process.env.DATABASE_SSL !== 'true') ? false : { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (name TEXT PRIMARY KEY, checksum CHAR(64) NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const applied = new Map((await c.query('SELECT name, checksum FROM public.schema_migrations')).rows.map((r) => [r.name, r.checksum]));
    if (cmd === 'status') {
      for (const f of files('migrations', /^\d+_.*\.sql$/)) console.log(applied.has(f) ? '[applied]' : '[pending]', f);
    } else if (cmd === 'up') {
      let n = 0;
      for (const f of files('migrations', /^\d+_.*\.sql$/)) {
        const sql = fs.readFileSync(path.join(root, 'migrations', f), 'utf8'); const sum = sha(sql);
        if (applied.has(f)) { if (applied.get(f) !== sum) throw new Error(`${f} was modified after being applied. Add a new migration instead.`); continue; }
        process.stdout.write(`applying ${f} ... `);
        await c.query('BEGIN');
        try {
          await c.query('SET LOCAL search_path = public, extensions');
          await c.query(sql);
          await c.query('INSERT INTO public.schema_migrations (name, checksum) VALUES ($1,$2)', [f, sum]);
          await c.query('COMMIT'); console.log('ok'); n++;
        } catch (e) { await c.query('ROLLBACK'); console.log('FAILED'); throw e; }
      }
      console.log(n ? `${n} migration(s) applied` : 'database is up to date');
    } else if (cmd === 'seed' || cmd === 'seed-dev') {
      if (cmd === 'seed-dev' && process.env.NODE_ENV === 'production') throw new Error('Refusing to load synthetic data with NODE_ENV=production');
      const list = files('seeds', /^\d+_.*\.sql$/).filter((f) => cmd === 'seed-dev' || !f.includes('dev_sample'));
      for (const f of list) {
        await c.query('BEGIN');
        try { await c.query('SET LOCAL search_path = public, extensions'); await c.query(fs.readFileSync(path.join(root, 'seeds', f), 'utf8')); await c.query('COMMIT'); console.log('seeded', f); }
        catch (e) { await c.query('ROLLBACK'); throw e; }
      }
    } else if (cmd === 'reset-local') {
      if (!/localhost|127\.0\.0\.1/.test(url)) throw new Error('reset-local only runs against a local database');
      await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public; DROP SCHEMA IF EXISTS extensions CASCADE;');
      console.log('local schema reset (run local_supabase_shim.sql, then up)');
    } else { console.error('unknown command', cmd); process.exit(2); }
  } finally { await c.end(); }
}
main().catch((e) => { console.error('\n' + e.message); process.exit(1); });
