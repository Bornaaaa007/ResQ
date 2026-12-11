/** Rebuilds the LOCAL test database from nothing: shim -> migrations -> seeds -> dev seeds.
 *  Needs PostgreSQL 16 + PostGIS reachable at TEST_DATABASE_URL (default: local resq_test). Never touches Supabase. */
import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { Client } from 'pg';

export default async function globalSetup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/resq_test';
  if (!/localhost|127\.0\.0\.1/.test(url)) throw new Error('Test database must be local. Refusing to run against ' + url);
  const root = path.resolve(__dirname, '..', '..');
  const c = new Client({ connectionString: url });
  await c.connect();
  await c.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO public; DROP SCHEMA IF EXISTS extensions CASCADE; DROP SCHEMA IF EXISTS auth CASCADE;');
  await c.query(fs.readFileSync(path.join(root, 'database/scripts/local_supabase_shim.sql'), 'utf8'));
  await c.end();
  const env = { ...process.env, DATABASE_URL: url, DATABASE_SSL: 'false', NODE_ENV: 'test' };
  for (const cmd of ['up', 'seed', 'seed-dev']) execSync(`node scripts/migrate.js ${cmd}`, { cwd: root, env, stdio: 'pipe' });
}
