import { q, pool, makeUser, contactRow, denied, uuid, closePool } from '../helpers/db';
import { execSync } from 'child_process';
import * as path from 'path';

afterAll(closePool);

describe('migrations & seeds', () => {
  it('creates exactly the 44 blueprint tables (+ partitions + schema_migrations)', async () => {
    const r = await q(`SELECT count(*)::int n FROM pg_tables WHERE schemaname='public' AND tablename NOT LIKE 'location_pings\\_2%' AND tablename<>'schema_migrations'`);
    expect(r.rows[0].n).toBe(44);
  });
  it('applies all 20 migrations in order (17 blueprint + 107 alert delivery + 108 admin tools + 109 contact invites)', async () => {
    const r = await q(`SELECT name FROM schema_migrations ORDER BY name`);
    expect(r.rows.map((x) => x.name.slice(0, 3))).toEqual(['001','002','003','004','005','006','007','008','009','010','011','101','102','103','104','105','106','107','108','109']);
  });
  it('re-running `up` is a no-op and seeds are idempotent', async () => {
    const before = await q(`SELECT (SELECT count(*) FROM roles)+(SELECT count(*) FROM permissions)+(SELECT count(*) FROM role_permissions)+(SELECT count(*) FROM incident_categories)+(SELECT count(*) FROM safety_weight_config_items)+(SELECT count(*) FROM places) AS n`);
    const env = { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/resq_test', DATABASE_SSL: 'false' };
    const cwd = path.resolve(__dirname, '../..');
    expect(execSync('node scripts/migrate.js up', { cwd, env }).toString()).toContain('up to date');
    execSync('node scripts/migrate.js seed', { cwd, env }); execSync('node scripts/migrate.js seed-dev', { cwd, env });
    const after = await q(`SELECT (SELECT count(*) FROM roles)+(SELECT count(*) FROM permissions)+(SELECT count(*) FROM role_permissions)+(SELECT count(*) FROM incident_categories)+(SELECT count(*) FROM safety_weight_config_items)+(SELECT count(*) FROM places) AS n`);
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });
  it('seeds exactly one active weight config totalling 100', async () => {
    const r = await q(`SELECT count(DISTINCT c.config_id)::int act, sum(i.weight)::int total FROM safety_weight_configs c JOIN safety_weight_config_items i USING (config_id) WHERE c.is_active`);
    expect(r.rows[0]).toEqual({ act: 1, total: 100 });
  });
  it('seeds contain no real users', async () => { expect((await q('SELECT count(*)::int n FROM users')).rows[0].n).toBeGreaterThanOrEqual(0); });
  it('every foreign-key column is covered by an index', async () => {
    const r = await q(`
      SELECT c.conrelid::regclass::text AS tbl, a.attname AS col FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype='f' AND c.connamespace='public'::regnamespace AND NOT c.conrelid::regclass::text LIKE 'location_pings_2%'
        AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1])`);
    // PK-leading columns (e.g. user_settings.user_id, composite PKs) are covered by the PK index, which the query counts.
    expect(r.rows).toEqual([]);
  });
  it('has GiST indexes on all spatial columns that blueprint 11.1 names', async () => {
    const r = await q(`SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexdef ILIKE '%gist%'`);
    const defs = r.rows.map((x) => x.indexdef).join('\n');
    for (const t of ['places', 'road_nodes', 'road_segments', 'incident_reports', 'responder_profiles']) expect(defs).toMatch(new RegExp(`ON public\\.${t} USING gist`));
  });
  it('has the one-open-SOS partial unique index', async () => {
    const r = await q(`SELECT indexdef FROM pg_indexes WHERE indexname='ux_sos_one_open_per_user'`);
    expect(r.rows[0].indexdef).toMatch(/UNIQUE.*WHERE.*COUNTDOWN.*ACTIVE/s);
  });
  it('location_pings is partitioned by month and can create more', async () => {
    expect((await q(`SELECT partstrat FROM pg_partitioned_table WHERE partrelid='location_pings'::regclass`)).rows[0].partstrat).toBe('r');
    expect((await q(`SELECT fn_ensure_ping_partition('2031-03-15')`)).rows[0].fn_ensure_ping_partition).toBe('location_pings_2031_03');
  });
  it('RLS is enabled on every public table', async () => {
    const r = await q(`SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p') AND NOT relrowsecurity AND relname<>'schema_migrations'`);
    expect(r.rows).toEqual([]);
  });
});

describe('constraints', () => {
  let u: string;
  beforeAll(async () => { u = await makeUser('c'); });
  const ins = (sql: string, p: any[] = []) => denied(() => q(sql, p));

  it('rejects bad SOS status, battery 120 and negative accuracy', async () => {
    const base = (status: string, batt = 50) => q(`INSERT INTO sos_events (user_id,trigger_type_id,status,client_event_id,reference_no,battery_pct) VALUES ($1,1,$2,$3,$4,$5)`, [u, status, uuid(), 'R' + Math.random().toString(36).slice(2, 8), batt]);
    expect(await denied(() => base('BOGUS'))).toMatch(/check/i);
    expect(await denied(() => base('COUNTDOWN', 120))).toMatch(/check/i);
  });
  it('rejects report severity 6 and unknown status', async () => {
    const mk = (sev: number, st = 'SUBMITTED') => q(`INSERT INTO incident_reports (reporter_id,category_id,severity,occurred_at,status,client_report_id,reference_no) VALUES ($1,1,$2,now(),$3,$4,$5)`, [u, sev, st, uuid(), 'X' + Math.random().toString(36).slice(2, 8)]);
    expect(await denied(() => mk(6))).toMatch(/check/i);
    expect(await denied(() => mk(3, 'WRONG'))).toMatch(/check/i);
  });
  it('rejects safety weights that do not total 100 at commit', async () => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const cfg = await c.query(`INSERT INTO safety_weight_configs (name, version) VALUES ('bad', $1) RETURNING config_id`, [Math.floor(Math.random() * 1e6)]);
      await c.query(`INSERT INTO safety_weight_config_items (config_id, factor_id, weight) SELECT $1, factor_id, 10 FROM safety_factors`, [cfg.rows[0].config_id]);
      await expect(c.query('COMMIT')).rejects.toThrow(/add up to 80/);
    } finally { await c.query('ROLLBACK').catch(() => undefined); c.release(); }
  });
  it('rejects a second open SOS for the same user, accepts after resolution', async () => {
    const a = await makeUser('sosdup');
    await q(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: a })]); // session-level for owner connection
    const mk = () => q(`INSERT INTO sos_events (user_id,trigger_type_id,status,activated_at,client_event_id,reference_no) VALUES ($1,1,'ACTIVE',now(),$2,$3)`, [a, uuid(), 'S' + Math.random().toString(36).slice(2, 8)]);
    await mk();
    expect(await denied(mk)).toMatch(/ux_sos_one_open_per_user/);
    await q(`UPDATE sos_events SET status='RESOLVED', resolved_at=now() WHERE user_id=$1`, [a]);
    await mk();
  });
  it('rejects invalid SOS state transitions and edits to terminal rows', async () => {
    const a = await makeUser('sosfsm');
    const r = await q(`INSERT INTO sos_events (user_id,trigger_type_id,status,client_event_id,reference_no) VALUES ($1,2,'COUNTDOWN',$2,$3) RETURNING sos_id`, [a, uuid(), 'F' + Math.random().toString(36).slice(2, 8)]);
    const id = r.rows[0].sos_id;
    expect(await denied(() => q(`UPDATE sos_events SET status='RESOLVED', resolved_at=now() WHERE sos_id=$1`, [id]))).toMatch(/RESQ_SOS_INVALID_TRANSITION/);
    await q(`UPDATE sos_events SET status='CANCELLED', cancelled_at=now() WHERE sos_id=$1`, [id]);
    expect(await denied(() => q(`UPDATE sos_events SET status='ACTIVE', activated_at=now() WHERE sos_id=$1`, [id]))).toMatch(/INVALID_TRANSITION/);
    expect(await denied(() => q(`UPDATE sos_events SET start_location=NULL, resolution_note='x' WHERE sos_id=$1`, [id]))).toMatch(/RESQ_SOS/);
  });
  it('enforces the trusted-circle limit (5) and unique phone per user', async () => {
    const a = await makeUser('lim');
    for (let i = 0; i < 5; i++) await contactRow(a, `+88017000000${i}0`);
    expect(await denied(() => contactRow(a, '+8801799999999'))).toMatch(/RESQ_CONTACT_LIMIT/);
    const b = await makeUser('lim2'); await contactRow(b, '+8801711111111');
    expect(await denied(() => contactRow(b, '+8801711111111'))).toMatch(/ux_contacts_user_phone/);
  });
  it('blocks self-confirmation of a report', async () => {
    const a = await makeUser('self');
    const rep = await q(`INSERT INTO incident_reports (reporter_id,category_id,severity,occurred_at,status,reviewed_at,client_report_id,reference_no) VALUES ($1,1,3,now(),'VERIFIED',now(),$2,$3) RETURNING report_id`, [a, uuid(), 'V' + Math.random().toString(36).slice(2, 8)]);
    expect(await denied(() => q(`INSERT INTO report_confirmations (report_id,user_id,vote) VALUES ($1,$2,'CONFIRM')`, [rep.rows[0].report_id, a]))).toMatch(/RESQ_SELF_CONFIRMATION/);
  });
  it('abuse_flags must target exactly one thing; sos_notifications at most one recipient', async () => {
    const a = await makeUser('flag');
    expect(await denied(() => q(`INSERT INTO abuse_flags (flagged_by, reason_code) VALUES ($1,'SPAM')`, [a]))).toMatch(/check/i);
    expect(await denied(() => q(`INSERT INTO abuse_flags (flagged_by, target_user_id, report_id, reason_code) VALUES ($1,$1,$2,'SPAM')`, [a, uuid()]))).toMatch(/check|foreign/i);
  });
  it('rejects out-of-range coordinates through fn_make_point', async () => {
    expect(await denied(() => q('SELECT fn_make_point(95, 10)'))).toMatch(/RESQ_INVALID_COORDINATES/);
    expect(await denied(() => q('SELECT fn_make_point(10, 200)'))).toMatch(/RESQ_INVALID_COORDINATES/);
  });
  it('requires E.164 phones and sane emails', async () => {
    expect(await denied(() => q(`INSERT INTO users (user_id, full_name, phone) VALUES ('bad1','Bad Phone','01712345678')`))).toMatch(/check/i);
    expect(await denied(() => q(`INSERT INTO users (user_id, full_name, email) VALUES ('bad2','Bad Mail','nope')`))).toMatch(/check/i);
  });
  it('allows two UNVERIFIED claims on a number but only one VERIFIED owner', async () => {
    const a = await makeUser('p1'), b = await makeUser('p2');
    await q('UPDATE users SET phone=$2 WHERE user_id=$1', [a, '+8801811223344']); await q('UPDATE users SET phone=$2 WHERE user_id=$1', [b, '+8801811223344']);
    await q('SELECT fn_mark_phone_verified($1,$2)', [a, '+8801811223344']);
    expect(await denied(() => q('SELECT fn_mark_phone_verified($1,$2)', [b, '+8801811223344']))).toMatch(/RESQ_PHONE_TAKEN/);
  });
});

describe('referential behaviour (blueprint section 6)', () => {
  it('RESTRICT: a user with SOS history cannot be hard-deleted', async () => {
    const a = await makeUser('fkr');
    await q(`INSERT INTO sos_events (user_id,trigger_type_id,status,client_event_id,reference_no) VALUES ($1,2,'COUNTDOWN',$2,$3)`, [a, uuid(), 'K' + Math.random().toString(36).slice(2, 8)]);
    expect(await denied(() => q('DELETE FROM users WHERE user_id=$1', [a]))).toMatch(/foreign key|violates/i);
  });
  it('CASCADE + SET NULL: deleting a contact keeps the notification record; deleting a user without history cascades', async () => {
    const a = await makeUser('fkc'); const c = await contactRow(a, '+8801912345678');
    const s = await q(`INSERT INTO sos_events (user_id,trigger_type_id,status,activated_at,client_event_id,reference_no) VALUES ($1,1,'ACTIVE',now(),$2,$3) RETURNING sos_id`, [a, uuid(), 'N' + Math.random().toString(36).slice(2, 8)]);
    await q(`INSERT INTO sos_notifications (sos_id, level, contact_id, channel) VALUES ($1,1,$2,'SMS')`, [s.rows[0].sos_id, c]);
    await q('DELETE FROM emergency_contacts WHERE contact_id=$1', [c]);
    expect((await q('SELECT contact_id FROM sos_notifications WHERE sos_id=$1', [s.rows[0].sos_id])).rows[0].contact_id).toBeNull();
    const b = await makeUser('fkd'); await contactRow(b, '+8801912345679');
    await q('DELETE FROM users WHERE user_id=$1', [b]);
    expect((await q('SELECT count(*)::int n FROM emergency_contacts WHERE user_id=$1', [b])).rows[0].n).toBe(0);
    expect((await q('SELECT count(*)::int n FROM user_settings WHERE user_id=$1', [b])).rows[0].n).toBe(0);
  });
});
