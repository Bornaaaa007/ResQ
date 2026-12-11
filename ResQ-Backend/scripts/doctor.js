#!/usr/bin/env node
/* ResQ backend "doctor": a preflight you run before starting the server and after every deploy.
 *
 *   npm run doctor                          .env values, Firebase key, database, migrations, seeds, RLS identity switch,
 *                                           PostGIS under the `authenticated` role, live Firebase Admin credential check
 *   npm run doctor -- --skip-firebase       same, without the call to Google (offline)
 *   npm run doctor -- --skip-db             only check the environment variables
 *   npm run doctor -- --url https://my-api  ALSO check a deployed server (health, readiness, auth guard)
 *
 * Exit code 0 = no failures (warnings allowed), 1 = at least one failure.
 * Nothing here writes to the database: the RLS test runs inside a transaction that is always rolled back.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
try { require('dotenv').config(); } catch (_) { /* dotenv is optional */ }

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };

const results = { ok: 0, warn: 0, fail: 0 };
const tag = { ok: '[ OK ]', warn: '[WARN]', fail: '[FAIL]' };
function say(level, msg, hint) {
  results[level]++;
  console.log(`${tag[level]} ${msg}`);
  if (hint) for (const line of String(hint).split('\n')) console.log(`       -> ${line}`);
}
const section = (t) => console.log(`\n== ${t}`);
const env = process.env;
const PLACEHOLDER = /your-firebase-project-id|PASTE_KEY_HERE|PROJECT_REF|YOUR_DB_PASSWORD|YOUR-PASSWORD|REPLACE_ME|xxxxx|<[^>]+>/i;
const unquote = (s) => String(s || '').trim().replace(/^(["'])([\s\S]*)\1$/, '$2');

function checkEnvironment() {
  section('1. Environment variables');
  if (!env.PUBLIC_BASE_URL && env.RENDER_EXTERNAL_URL) env.PUBLIC_BASE_URL = env.RENDER_EXTERNAL_URL;
  const required = ['PUBLIC_BASE_URL', 'FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY', 'DATABASE_URL'];
  let missing = 0;
  for (const k of required) {
    if (!env[k]) { missing++; say('fail', `${k} is not set`, 'Copy .env.example to .env and fill it in (docs/ENVIRONMENT_VARIABLES.md).'); }
    else if (PLACEHOLDER.test(env[k])) { missing++; say('fail', `${k} still contains a placeholder value`, 'Replace the example text with your real value.'); }
  }
  if (missing) return false;
  say('ok', 'all required variables are set');

  // Firebase key
  const key = unquote(env.FIREBASE_PRIVATE_KEY).replace(/\\n/g, '\n');
  try { crypto.createPrivateKey(key); say('ok', 'FIREBASE_PRIVATE_KEY parses as a valid private key'); }
  catch (e) {
    say('fail', 'FIREBASE_PRIVATE_KEY is not a valid private key', 'Paste the whole "private_key" value from the service-account JSON, including BEGIN/END lines.\nKeep it on one line with literal \\n sequences (the app converts them).');
    return false;
  }
  if (!/@.+\.iam\.gserviceaccount\.com$/.test(env.FIREBASE_CLIENT_EMAIL)) say('warn', 'FIREBASE_CLIENT_EMAIL does not look like a service-account address', 'Expected firebase-adminsdk-xxxxx@<project>.iam.gserviceaccount.com');
  else if (!env.FIREBASE_CLIENT_EMAIL.includes(`@${env.FIREBASE_PROJECT_ID}.`)) say('warn', 'FIREBASE_CLIENT_EMAIL belongs to a different project than FIREBASE_PROJECT_ID', 'The app and the backend must use the same Firebase project, or every login returns 401.');
  else say('ok', `Firebase project id "${env.FIREBASE_PROJECT_ID}" matches the service account`);

  // Public URL
  try {
    const u = new URL(env.PUBLIC_BASE_URL);
    if (/^(localhost|127\.|192\.168\.|10\.)/.test(u.hostname)) say('warn', `PUBLIC_BASE_URL is ${u.origin}: contacts outside your network cannot open live-location links`, 'Use the deployed https address once the backend is online.');
    else if (u.protocol !== 'https:') say('warn', 'PUBLIC_BASE_URL is not https', 'Links sent to contacts should be https.');
    else say('ok', `PUBLIC_BASE_URL = ${u.origin}`);
  } catch { say('fail', 'PUBLIC_BASE_URL is not a valid URL', 'Example: https://resq-api.onrender.com (no trailing slash)'); return false; }

  // Database URL
  const raw = env.DATABASE_URL;
  const m = /^postgres(?:ql)?:\/\/([^:]+):(.*)@([^@/?#]+)\/([^?]*)/.exec(raw);
  if (!m) { say('fail', 'DATABASE_URL is not in the form postgresql://user:password@host:port/database'); return false; }
  const [, user, pass, hostport] = m;
  if (/[@#/?[\]\s]/.test(pass)) say('fail', 'The database password contains characters that must be URL-encoded (@ # / ? [ ] or spaces)', 'Remove the [ ] brackets Supabase shows around [YOUR-PASSWORD], and percent-encode special characters (@ becomes %40, # becomes %23).\nOr reset the database password to letters and digits only.');
  const host = hostport.replace(/:\d+$/, ''); const port = (/:(\d+)$/.exec(hostport) || [])[1];
  if (/pooler\.supabase\.com$/.test(host) && !/^postgres\.[a-z0-9]+$/.test(user)) say('warn', `Pooler username is "${user}" but Supabase poolers expect postgres.<project-ref>`, 'Copy the connection string from Supabase > Connect > Session pooler.');
  if (port === '6543') say('warn', 'DATABASE_URL uses the transaction pooler (port 6543)', 'Fine for the running API. Run db:migrate through the session pooler (port 5432) instead.');
  if (/^db\.[a-z0-9]+\.supabase\.co$/.test(host)) say('warn', 'DATABASE_URL uses the Supabase direct host', 'It is IPv6-only on many networks. If the database check below fails to connect, use the Session pooler string.');
  say('ok', `database host ${host}${port ? ':' + port : ''}`);
  return true;
}

function sslOption() {
  if (env.DATABASE_SSL === 'false') return false;
  const ca = (env.DATABASE_SSL_CA || '').replace(/\\n/g, '\n');
  return ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: false };
}

const KEY_TABLES = ['users', 'user_settings', 'emergency_contacts', 'sos_events', 'sos_notifications', 'location_pings', 'location_share_links',
  'journeys', 'places', 'incident_reports', 'notifications', 'road_segments', 'segment_safety_scores', 'audit_logs', 'evidence_items'];

function connectHint(e) {
  const c = e && e.code; const msg = String((e && e.message) || e);
  if (c === 'ENOTFOUND') return 'The host name was not found. Re-copy the connection string from Supabase.';
  if (c === 'ENETUNREACH' || c === 'EADDRNOTAVAIL') return 'Your network cannot reach this address (often IPv6-only). Use the Session pooler connection string.';
  if (c === 'ETIMEDOUT' || /timeout/i.test(msg)) return 'Timed out. Check the port (5432 session pooler), your internet, and that the Supabase project is not paused.';
  if (c === 'ECONNREFUSED') return 'Connection refused: wrong port or the database is not running.';
  if (c === '28P01') return 'Password rejected. Reset it in Supabase > Project Settings > Database and update DATABASE_URL.';
  if (/Tenant or user not found/i.test(msg)) return 'Wrong pooler username or region. Use the exact Session pooler string (user is postgres.<project-ref>).';
  if (/SSL|certificate/i.test(msg)) return 'TLS problem. Keep DATABASE_SSL=true (leave DATABASE_SSL_CA empty unless you have the Supabase CA).';
  return 'Check DATABASE_URL.';
}

async function checkDatabase() {
  section('2. Database (Supabase PostgreSQL)');
  let Client;
  try { ({ Client } = require('pg')); } catch { say('fail', 'The "pg" package is not installed', 'Run: npm ci'); return; }
  const c = new Client({ connectionString: env.DATABASE_URL, ssl: sslOption(), connectionTimeoutMillis: 15000 });
  try { await c.connect(); }
  catch (e) { say('fail', `Cannot connect: ${e.code || ''} ${e.message}`.trim(), connectHint(e)); return; }
  try {
    say('ok', 'connected');

    let postgis = null;
    for (const q of ['SELECT extensions.postgis_version() AS v', 'SELECT postgis_version() AS v']) {
      try { postgis = (await c.query(q)).rows[0].v; break; } catch (_) { /* try next */ }
    }
    if (postgis) say('ok', `PostGIS ${String(postgis).split(' ')[0]}`); else say('fail', 'PostGIS is not available', 'Migration 001 installs it. Run npm run db:migrate.');

    const jwt = (await c.query(`SELECT to_regprocedure('auth.jwt()') AS f`)).rows[0].f;
    if (jwt) say('ok', 'auth.jwt() exists (Supabase)'); else say('fail', 'auth.jwt() was not found', 'This must run on Supabase (or load database/scripts/local_supabase_shim.sql locally).');

    // migrations
    const dir = path.resolve(__dirname, '..', 'database', 'migrations');
    const wanted = fs.readdirSync(dir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
    const hasTable = (await c.query(`SELECT to_regclass('public.schema_migrations') AS t`)).rows[0].t;
    if (!hasTable) say('fail', 'No migrations have been applied yet', 'Run: npm run db:migrate && npm run db:seed');
    else {
      const applied = new Set((await c.query('SELECT name FROM public.schema_migrations')).rows.map((r) => r.name));
      const pending = wanted.filter((f) => !applied.has(f));
      if (pending.length) say('fail', `${pending.length} migration(s) pending: ${pending.join(', ')}`, 'Run: npm run db:migrate');
      else say('ok', `all ${wanted.length} migrations applied`);
    }

    // tables
    const missing = [];
    for (const t of KEY_TABLES) if (!(await c.query('SELECT to_regclass($1) AS t', [`public.${t}`])).rows[0].t) missing.push(t);
    if (missing.length) say('fail', `missing tables: ${missing.join(', ')}`, 'Run: npm run db:migrate'); else say('ok', `${KEY_TABLES.length} key tables present`);

    // seeds
    if (!missing.includes('users') && hasTable) {
      const count = async (t) => { try { return (await c.query(`SELECT count(*)::int AS n FROM public.${t}`)).rows[0].n; } catch { return -1; } };
      const [roles, cats, weights, places] = [await count('roles'), await count('incident_categories'), await count('safety_weight_configs'), await count('places')];
      if (roles > 0 && cats > 0 && weights > 0) say('ok', `reference data seeded (roles ${roles}, incident categories ${cats}, weight configs ${weights})`);
      else say('fail', 'reference data is missing', 'Run: npm run db:seed');
      if (places === 0) say('warn', 'no help places yet (Zones tab will be empty)', 'For development: npm run db:seed:dev adds 5 labelled synthetic places near Dhanmondi.');
      else say('ok', `${places} help place(s) in the database`);
    }

    // RLS identity switch exactly as DatabaseService.withUser does it
    try {
      await c.query('BEGIN');
      await c.query('SET LOCAL search_path = public, extensions');
      await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: 'doctor-check', role: 'authenticated' })]);
      await c.query('SET LOCAL ROLE authenticated');
      const uid = (await c.query('SELECT public.fn_uid() AS uid')).rows[0].uid;
      if (uid === 'doctor-check') say('ok', 'role switch works: PostgreSQL sees the verified user id'); else say('fail', `fn_uid() returned ${JSON.stringify(uid)} instead of the test id`);
      const n = (await c.query('SELECT count(*)::int AS n FROM public.emergency_contacts')).rows[0].n;
      if (n === 0) say('ok', 'row level security: an unknown user sees 0 contacts'); else say('fail', `row level security is NOT filtering: an unknown user sees ${n} contact row(s)`, 'Re-run migrations; 106_row_level_security.sql must be applied.');
      try { await c.query('SELECT ST_AsText(ST_SetSRID(ST_MakePoint(90.4, 23.7), 4326))'); say('ok', 'PostGIS functions are usable by the app role'); }
      catch (e) { say('fail', `PostGIS is not usable by the app role: ${e.message}`, 'The extensions schema must be on the search_path and granted to authenticated.'); }
    } catch (e) {
      say('fail', `role switch failed: ${e.message}`, 'The connecting user must be allowed to SET ROLE authenticated. On Supabase use the postgres user (postgres.<ref> on the pooler).');
    } finally { await c.query('ROLLBACK').catch(() => undefined); }
  } catch (e) { say('fail', `database check crashed: ${e.message}`); }
  finally { await c.end().catch(() => undefined); }
}

async function checkFirebase() {
  section('3. Firebase Admin credentials (live call to Google)');
  let admin;
  try { admin = require('firebase-admin'); } catch { say('fail', 'The "firebase-admin" package is not installed', 'Run: npm ci'); return; }
  let app;
  try {
    app = admin.initializeApp({ credential: admin.credential.cert({ projectId: env.FIREBASE_PROJECT_ID, clientEmail: env.FIREBASE_CLIENT_EMAIL, privateKey: unquote(env.FIREBASE_PRIVATE_KEY).replace(/\\n/g, '\n') }), projectId: env.FIREBASE_PROJECT_ID }, `doctor-${Date.now()}`);
    const r = await Promise.race([app.auth().listUsers(1), new Promise((_, rej) => setTimeout(() => rej(new Error('timed out after 20 s (no internet?)')), 20000))]);
    say('ok', `Google accepted the service-account key (${r.users.length ? 'users exist' : 'no users yet'})`);
  } catch (e) {
    say('fail', `Firebase rejected the credentials: ${e.code || ''} ${e.message}`.trim(),
      'The key may have been revoked (for example after rotating it), belong to another project, or the machine has no internet.\nGenerate a new key: Firebase console > Project settings > Service accounts.');
  } finally { if (app) await app.delete().catch(() => undefined); }
}

async function checkRemote(base) {
  section(`4. Deployed server ${base}`);
  base = base.replace(/\/+$/, '');
  if (!/^https:\/\//.test(base) && !/localhost|127\.0\.0\.1|192\.168\./.test(base)) say('warn', 'The server address is not https', 'Android release builds block plain http.');
  const get = async (p) => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 70000);
    try { const r = await fetch(base + p, { signal: ctl.signal }); let body = null; try { body = await r.json(); } catch (_) { /* not json */ } return { status: r.status, body }; }
    finally { clearTimeout(t); }
  };
  try {
    console.log('       (the first request can take up to a minute while a free-tier server wakes up)');
    const live = await get('/api/v1/health');
    if (live.status === 200) say('ok', 'GET /api/v1/health -> 200 (server is up)'); else say('fail', `GET /api/v1/health -> ${live.status}`, 'Check the deploy logs.');
    const ready = await get('/api/v1/health/ready');
    const checks = JSON.stringify((ready.body && (ready.body.data || ready.body.detail || ready.body.error)) || ready.body);
    if (ready.status === 200) say('ok', `GET /api/v1/health/ready -> ready ${checks}`); else say('fail', `GET /api/v1/health/ready -> ${ready.status} ${checks}`, 'The server is up but the database or Firebase is not usable. Read its logs.');
    const guard = await get('/api/v1/users/me');
    const code = guard.body && ((guard.body.error && guard.body.error.code) || guard.body.code);
    if (guard.status === 401) say('ok', `GET /api/v1/users/me without a token -> 401 ${code || ''}`.trim()); else say('fail', `GET /api/v1/users/me without a token -> ${guard.status} (expected 401)`, 'The authentication guard must reject anonymous requests.');
  } catch (e) { say('fail', `Could not reach ${base}: ${e.name === 'AbortError' ? 'timed out' : e.message}`, 'Check the URL, that the service finished deploying, and that it is not still starting.'); }
}

(async () => {
  console.log('ResQ backend doctor');
  const envOk = checkEnvironment();
  if (envOk && !flag('--skip-db')) await checkDatabase();
  if (envOk && !flag('--skip-firebase')) await checkFirebase();
  const url = opt('--url');
  if (url) await checkRemote(url);
  console.log(`\nSummary: ${results.ok} ok, ${results.warn} warning(s), ${results.fail} failure(s)`);
  if (results.fail) console.log('Fix the [FAIL] lines (top to bottom) and run it again.');
  else console.log(results.warn ? 'No failures. Read the warnings once, then you are good to go.' : 'All good.');
  process.exit(results.fail ? 1 : 0);
})().catch((e) => { console.error('doctor crashed:', e); process.exit(2); });
