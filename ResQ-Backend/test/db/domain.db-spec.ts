import { q, asUser, makeUser, contactRow, denied, uuid, closePool } from '../helpers/db';
afterAll(closePool);

const submit = (u: string, o: any = {}) => asUser(u, async (c) => (await c.query(
  `SELECT fn_submit_report($1::uuid,$2,$3::smallint,$4,$5,$6::timestamptz,$7::float8,$8::float8) r`,
  [o.id ?? uuid(), o.cat ?? 'POOR_LIGHTING', o.sev ?? 3, o.desc ?? 'Two lights out for a week', o.landmark ?? 'Lake Road', o.at ?? null, o.lat === undefined ? 23.74613 : o.lat, o.lng === undefined ? 90.37428 : o.lng])).rows[0].r);

describe('incident reports', () => {
  it('stores only a ~50 m snapped location, never the exact point', async () => {
    const u = await makeUser('rp1'); const r = await submit(u);
    const loc = r.report.location;
    expect(loc.lat).not.toBeCloseTo(23.74613, 5); expect(Math.abs(loc.lat - 23.74613)).toBeLessThan(0.0003);
    expect((loc.lat / 0.0005) % 1).toBeCloseTo(0, 6);
    expect(r.report.status).toBe('SUBMITTED'); expect(r.report.referenceNo).toMatch(/^RQ-REP-[0-9A-F]{8}$/);
  });
  it('is idempotent on client_report_id and conflicts for another user', async () => {
    const u = await makeUser('rp2'), v = await makeUser('rp3'); const id = uuid();
    const a = await submit(u, { id }); const b = await submit(u, { id });
    expect(b.created).toBe(false); expect(b.report.reportId).toBe(a.report.reportId);
    expect(await denied(() => submit(v, { id }))).toMatch(/RESQ_CLIENT_EVENT_CONFLICT/);
  });
  it('requires a location for location-based categories but not for cyber harassment', async () => {
    const u = await makeUser('rp4');
    expect(await denied(() => submit(u, { lat: null, lng: null }))).toMatch(/RESQ_LOCATION_REQUIRED/);
    expect((await submit(u, { cat: 'CYBER_HARASSMENT', lat: null, lng: null })).report.location).toBeNull();
  });
  it('marks a same-place repeat as DUPLICATE (cannot corrupt scores) and rate-limits floods', async () => {
    const u = await makeUser('rp5'); const a = await submit(u); const b = await submit(u);
    expect(b.report.status).toBe('DUPLICATE');
    expect((await q('SELECT duplicate_of FROM incident_reports WHERE report_id=$1', [b.report.reportId])).rows[0].duplicate_of).toBe(a.report.reportId);
    const f = await makeUser('rp6');
    for (let i = 0; i < 10; i++) await submit(f, { lat: 23.7 + i * 0.01 });
    expect(await denied(() => submit(f, { lat: 23.9 }))).toMatch(/RESQ_RATE_LIMIT/);
  });
  it('reporter may edit text only while SUBMITTED, and can never change status', async () => {
    const u = await makeUser('rp7'); const r = await submit(u); const id = r.report.reportId;
    expect((await asUser(u, (c) => c.query(`UPDATE incident_reports SET description='edited' WHERE report_id=$1`, [id]))).rowCount).toBe(1);
    expect(await denied(() => asUser(u, (c) => c.query(`UPDATE incident_reports SET status='VERIFIED' WHERE report_id=$1`, [id])))).toMatch(/permission denied/);
    expect(await denied(() => asUser(u, (c) => c.query(`UPDATE incident_reports SET reporter_id='someone' WHERE report_id=$1`, [id])))).toMatch(/permission denied/);
  });
});

describe('moderation, public visibility and reputation', () => {
  let rep: string, mod: string, other: string; let reportId: string;
  beforeAll(async () => {
    rep = await makeUser('rep'); mod = await makeUser('mod2', { roles: ['MODERATOR'] }); other = await makeUser('oth');
    reportId = (await submit(rep, { cat: 'UNSAFE_AREA', lat: 23.8001, lng: 90.4001 })).report.reportId;
  });
  it('regular users cannot moderate; moderators see the queue WITHOUT reporter identity', async () => {
    expect(await denied(() => asUser(other, (c) => c.query(`SELECT fn_review_report($1,'VERIFY')`, [reportId])))).toMatch(/RESQ_FORBIDDEN/);
    expect((await asUser(other, (c) => c.query('SELECT * FROM v_moderation_queue'))).rowCount).toBe(0);
    const qr = await asUser(mod, (c) => c.query('SELECT * FROM v_moderation_queue WHERE report_id=$1', [reportId]));
    expect(qr.rowCount).toBe(1); expect(Object.keys(qr.rows[0])).not.toContain('reporter_id');
    // moderators cannot read the raw table either: other people's reports are simply not visible to them
    expect((await asUser(mod, (c) => c.query('SELECT reporter_id FROM incident_reports WHERE report_id=$1', [reportId]))).rowCount).toBe(0);
  });
  it('unverified reports are invisible publicly; verification publishes them with no reporter data', async () => {
    expect((await asUser(other, (c) => c.query('SELECT 1 FROM v_public_reports WHERE report_id=$1', [reportId]))).rowCount).toBe(0);
    await asUser(mod, (c) => c.query(`SELECT fn_review_report($1,'VERIFY')`, [reportId]));
    const pub = await asUser(other, (c) => c.query('SELECT * FROM v_public_reports WHERE report_id=$1', [reportId]));
    expect(pub.rowCount).toBe(1);
    expect(Object.keys(pub.rows[0]).sort()).toEqual(['category_code', 'category_name', 'landmark', 'lat', 'lng', 'occurred_at', 'report_id', 'severity']);
    expect((await asUser(other, (c) => c.query('SELECT reporter_id FROM incident_reports WHERE report_id=$1', [reportId]))).rowCount).toBe(0);
  });
  it('verification is audited, notifies the reporter and writes a reputation ledger row; final states are final', async () => {
    expect((await q(`SELECT 1 FROM audit_logs WHERE action='report.verify' AND entity_id=$1`, [reportId])).rowCount).toBe(1);
    expect((await q(`SELECT 1 FROM notifications WHERE user_id=$1 AND notification_type='MODERATION'`, [rep])).rowCount).toBe(1);
    expect((await q('SELECT score FROM v_user_reputation WHERE user_id=$1', [rep])).rows[0].score).toBe(2);
    expect(await denied(() => asUser(mod, (c) => c.query(`SELECT fn_review_report($1,'REJECT','late')`, [reportId])))).toMatch(/RESQ_REPORT_FINAL/);
  });
  it('rejection needs a reason; a moderator cannot moderate their own report', async () => {
    const r2 = (await submit(rep, { cat: 'THEFT', lat: 23.81, lng: 90.41 })).report.reportId;
    expect(await denied(() => asUser(mod, (c) => c.query(`SELECT fn_review_report($1,'REJECT')`, [r2])))).toMatch(/reason/);
    const modReport = (await submit(mod, { lat: 23.9, lng: 90.5 })).report.reportId;
    await q(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE code='ADMIN' ON CONFLICT DO NOTHING`, [mod]);
    expect(await denied(() => asUser(mod, (c) => c.query(`SELECT fn_review_report($1,'VERIFY')`, [modReport])))).toMatch(/your own report/);
    await q(`DELETE FROM user_roles WHERE user_id=$1 AND role_id=(SELECT role_id FROM roles WHERE code='ADMIN')`, [mod]);
  });
  it('community votes: one per user, never on own report, only on public reports', async () => {
    await asUser(other, (c) => c.query(`SELECT fn_vote_report($1,'CONFIRM')`, [reportId]));
    await asUser(other, (c) => c.query(`SELECT fn_vote_report($1,'DISPUTE')`, [reportId]));
    expect((await q('SELECT vote FROM report_confirmations WHERE report_id=$1', [reportId])).rows).toEqual([{ vote: 'DISPUTE' }]);
    expect(await denied(() => asUser(rep, (c) => c.query(`SELECT fn_vote_report($1,'CONFIRM')`, [reportId])))).toMatch(/RESQ_SELF_CONFIRMATION/);
    const pending = (await submit(rep, { cat: 'HARASSMENT', lat: 23.82, lng: 90.42 })).report.reportId;
    expect(await denied(() => asUser(other, (c) => c.query(`SELECT fn_vote_report($1,'CONFIRM')`, [pending])))).toMatch(/RESQ_NOT_FOUND/);
  });
  it('upheld abuse flag lowers the offender reputation and the reporter factor', async () => {
    const victimReport = (await submit(rep, { cat: 'THEFT', lat: 23.83, lng: 90.43 })).report.reportId;
    await asUser(mod, (c) => c.query(`SELECT fn_review_report($1,'VERIFY')`, [victimReport]));
    const flag = (await asUser(other, (c) => c.query(`SELECT fn_flag_abuse($1,null,null,'FAKE_REPORT','looks fake') id`, [victimReport]))).rows[0].id;
    expect(await denied(() => asUser(other, (c) => c.query(`SELECT fn_handle_flag($1,'UPHELD')`, [flag])))).toMatch(/RESQ_FORBIDDEN/);
    const before = Number((await q('SELECT fn_reporter_factor($1) f', [rep])).rows[0].f);
    await asUser(mod, (c) => c.query(`SELECT fn_handle_flag($1,'UPHELD')`, [flag]));
    expect(Number((await q('SELECT fn_reporter_factor($1) f', [rep])).rows[0].f)).toBeLessThan(before);
  });
  it('admin stats expose aggregates only, suppressing buckets below 5', async () => {
    const adm = await makeUser('adm2', { roles: ['ADMIN'] }); const plain = await makeUser('plain');
    expect((await asUser(plain, (c) => c.query('SELECT * FROM v_admin_stats'))).rowCount).toBe(0);
    for (const r of (await asUser(adm, (c) => c.query('SELECT * FROM v_admin_stats'))).rows) expect(Number(r.reports)).toBeGreaterThanOrEqual(5);
  });
});

describe('journeys', () => {
  it('state machine + one live journey per user + overdue -> escalated -> JOURNEY_TIMEOUT SOS', async () => {
    const u = await makeUser('jy'); await contactRow(u, '+8801710000030');
    const ins = (label: string) => asUser(u, (c) => c.query(`INSERT INTO journeys (user_id,destination_label,origin,status,started_at,expected_arrival_at,grace_minutes,route_pref)
      VALUES ($1,$2,fn_make_point(23.74,90.37),'ACTIVE',now(),now()+interval '10 minutes',5,'SAFER') RETURNING journey_id`, [u, label]));
    const j = (await ins('Dhanmondi 27')).rows[0].journey_id;
    expect(await denied(() => ins('second'))).toMatch(/ux_journeys_one_live_per_user/);
    expect(await denied(() => asUser(u, (c) => c.query(`UPDATE journeys SET status='PLANNED' WHERE journey_id=$1`, [j])))).toMatch(/INVALID_TRANSITION/);
    await q(`UPDATE journeys SET started_at=now()-interval '2 hours', expected_arrival_at=now()-interval '30 minutes' WHERE journey_id=$1`, [j]);
    expect((await q('SELECT fn_detect_overdue_journeys() r')).rows[0].r).toMatchObject({ overdue: 1 });
    expect((await q('SELECT status FROM journeys WHERE journey_id=$1', [j])).rows[0].status).toBe('OVERDUE');
    expect((await q('SELECT fn_detect_overdue_journeys() r')).rows[0].r).toMatchObject({ overdue: 0, escalated: 0 });  // grace after the prompt not over yet
    await q(`UPDATE journey_checkins SET sent_at = now() - interval '10 minutes' WHERE journey_id=$1`, [j]);
    expect((await q('SELECT fn_detect_overdue_journeys() r')).rows[0].r).toMatchObject({ escalated: 1 });
    expect((await q('SELECT status FROM journeys WHERE journey_id=$1', [j])).rows[0].status).toBe('ESCALATED');
    const sos = await q(`SELECT s.status, t.code, (SELECT count(*) FROM sos_notifications n WHERE n.sos_id=s.sos_id)::int notified FROM sos_events s JOIN sos_trigger_types t USING (trigger_type_id) WHERE s.user_id=$1`, [u]);
    expect(sos.rows[0]).toEqual({ status: 'ACTIVE', code: 'JOURNEY_TIMEOUT', notified: 1 });
    expect((await q('SELECT checkin_type FROM journey_checkins WHERE journey_id=$1 ORDER BY checkin_id', [j])).rows.map((x) => x.checkin_type)).toEqual(['SAFETY_PROMPT', 'CONTACT_NOTIFIED']);
    await asUser(u, (c) => c.query(`UPDATE journeys SET status='COMPLETED', arrived_at=now() WHERE journey_id=$1`, [j]));
    expect(await denied(() => asUser(u, (c) => c.query(`UPDATE journeys SET status='ACTIVE' WHERE journey_id=$1`, [j])))).toMatch(/INVALID_TRANSITION/);
  });
  it('a user cannot see or confirm another user journey', async () => {
    const a = await makeUser('jy2'), b = await makeUser('jy3');
    const j = (await asUser(a, (c) => c.query(`INSERT INTO journeys (user_id,destination_label,status,started_at,expected_arrival_at) VALUES ($1,'Home','ACTIVE',now(),now()+interval '20 minutes') RETURNING journey_id`, [a]))).rows[0].journey_id;
    expect((await asUser(b, (c) => c.query('SELECT 1 FROM journeys WHERE journey_id=$1', [j]))).rowCount).toBe(0);
    expect(await denied(() => asUser(b, (c) => c.query(`INSERT INTO journey_checkins (journey_id, checkin_type) VALUES ($1,'USER_CONFIRMED')`, [j])))).toMatch(/row-level security/);
  });
});

describe('places, spatial queries and safety engine', () => {
  const near = (u: string, lat = 23.7461, lng = 90.3742, r = 2500) => asUser(u, (c) => c.query('SELECT * FROM fn_nearby_places($1::float8,$2::float8,$3::int,$4,$5::int)', [lat, lng, r, 'HELP', 20]));
  it('Q1: returns verified HELP places inside the radius, nearest first, and hides ACTIVITY places', async () => {
    const u = await makeUser('pl'); const r = await near(u);
    expect(r.rowCount).toBeGreaterThanOrEqual(4);
    const d = r.rows.map((x) => x.distance_m); expect([...d].sort((a, b) => a - b)).toEqual(d);
    expect(r.rows.every((x) => x.is_synthetic === true)).toBe(true);
    expect(r.rows.some((x) => x.name.includes('Corner Shop'))).toBe(false);
    expect((await near(u, 23.7461, 90.3742, 100)).rowCount).toBeLessThan(r.rowCount as number);
    expect((await near(u, 0, 0)).rowCount).toBe(0);
  });
  it('unverified or inactive places never appear; users cannot create places', async () => {
    const u = await makeUser('pl2');
    await q(`INSERT INTO places (category_id,name,location) VALUES (1,'UnverifiedPlace',fn_make_point(23.7461,90.3742))`);
    expect((await near(u)).rows.some((x) => x.name === 'UnverifiedPlace')).toBe(false);
    expect(await denied(() => asUser(u, (c) => c.query(`INSERT INTO places (category_id,name,location,verification_status,verified_at) VALUES (1,'Mine',fn_make_point(1,1),'VERIFIED',now())`)))).toMatch(/row-level security/);
  });
  it('open_now follows Asia/Dhaka opening hours and is_24h', async () => {
    const u = await makeUser('pl3'); const r = await near(u);
    expect(r.rows.find((x) => x.is_24h).open_now).toBe(true);
  });
  it('EXPLAIN shows the GiST index is used for the radius filter on a large table', async () => {
    await q(`INSERT INTO places (category_id,name,location,verification_status,verified_at,is_synthetic)
             SELECT 7,'bulk '||g, ST_SetSRID(ST_MakePoint(90.2+random()*0.4, 23.6+random()*0.4),4326)::geography,'VERIFIED',now(),true FROM generate_series(1,20000) g`);
    await q('ANALYZE places');
    const plan = (await q(`EXPLAIN SELECT place_id FROM places WHERE ST_DWithin(location, ST_SetSRID(ST_MakePoint(90.3742,23.7461),4326)::geography, 1000)`)).rows.map((r) => r['QUERY PLAN']).join('\n');
    expect(plan).toMatch(/ix_places_geo/);
    await q(`DELETE FROM places WHERE name LIKE 'bulk %'`);
  });
  it('scoring job writes score, confidence < 1 and explainable factor rows; reports lower the score', async () => {
    const band = (await q(`SELECT time_band_id FROM time_bands WHERE code='DAY'`)).rows[0].time_band_id;
    expect((await q('SELECT fn_compute_segment_scores($1::smallint) n', [band])).rows[0].n).toBeGreaterThanOrEqual(2);
    const s = (await q(`SELECT s.score_id, s.safety_score, s.data_confidence, s.segment_id FROM segment_safety_scores s WHERE time_band_id=$1 ORDER BY segment_id LIMIT 1`, [band])).rows[0];
    expect(s.safety_score).toBeGreaterThanOrEqual(0); expect(s.safety_score).toBeLessThanOrEqual(100);
    expect(Number(s.data_confidence)).toBeLessThan(1);                        // never presented as certain
    expect((await q('SELECT count(*)::int n FROM segment_score_factors WHERE score_id=$1', [s.score_id])).rows[0].n).toBe(8);
    const seg = (await q('SELECT ST_Y(ST_StartPoint(geometry::geometry)) lat, ST_X(ST_StartPoint(geometry::geometry)) lng FROM road_segments WHERE segment_id=$1', [s.segment_id])).rows[0];
    const u = await makeUser('sc'); const mod = await makeUser('scm', { roles: ['MODERATOR'] });
    for (let i = 0; i < 6; i++) {
      const r = await makeUser('scr' + i);
      const id = (await submit(r, { cat: 'HARASSMENT', sev: 5, lat: seg.lat, lng: seg.lng })).report.reportId;
      await asUser(mod, (c) => c.query(`SELECT fn_review_report($1,'VERIFY')`, [id]));
    }
    await q('SELECT fn_compute_segment_scores($1::smallint)', [band]);
    const s2 = (await q('SELECT safety_score FROM segment_safety_scores WHERE segment_id=$1 AND time_band_id=$2', [s.segment_id, band])).rows[0];
    expect(s2.safety_score).toBeLessThanOrEqual(s.safety_score);
    const lvl = (await asUser(u, (c) => c.query('SELECT level FROM v_score_level WHERE segment_id=$1 AND time_band_id=$2', [s.segment_id, band]))).rows[0].level;
    expect(['limited_data', 'higher_confidence', 'moderate', 'lower_confidence']).toContain(lvl);
  });
  it('the view never produces a binary safe/unsafe label', async () => {
    const cols = (await q(`SELECT column_name FROM information_schema.columns WHERE table_name='v_score_level'`)).rows.map((r) => r.column_name);
    expect(cols).not.toContain('is_safe');
  });
});

describe('account deletion & evidence & notifications', () => {
  it('anonymise removes personal data and private tables but keeps history rows consistent', async () => {
    const u = await makeUser('del', { phone: '+8801733445566' }); await contactRow(u, '+8801710000040');
    await asUser(u, (c) => c.query(`INSERT INTO evidence_items (user_id,title) VALUES ($1,'x')`, [u]));
    await submit(u, { lat: 23.9, lng: 90.9 });
    await asUser(u, (c) => c.query('SELECT fn_anonymise_user($1)', [u]));
    const row = (await q('SELECT full_name, phone, email, account_status FROM users WHERE user_id=$1', [u])).rows[0];
    expect(row).toEqual({ full_name: 'Deleted user', phone: null, email: null, account_status: 'DELETED' });
    for (const t of ['emergency_contacts', 'evidence_items', 'user_settings', 'notifications']) expect((await q(`SELECT 1 FROM ${t} WHERE user_id=$1`, [u])).rowCount).toBe(0);
    expect((await q('SELECT 1 FROM incident_reports WHERE reporter_id=$1', [u])).rowCount).toBe(1);
    expect(await denied(() => asUser(u, (c) => c.query(`SELECT fn_start_sos($1,'BUTTON')`, [uuid()])))).toMatch(/RESQ_FORBIDDEN/);
  });
  it("a user cannot delete someone else's account", async () => {
    const a = await makeUser('del2'), b = await makeUser('del3');
    expect(await denied(() => asUser(a, (c) => c.query('SELECT fn_anonymise_user($1)', [b])))).toMatch(/RESQ_FORBIDDEN/);
  });
  it('notifications: owner can mark read but cannot edit content', async () => {
    const u = await makeUser('nt'); await q(`SELECT fn_notify($1,'SYSTEM','Hello','Body')`, [u]);
    const id = (await asUser(u, (c) => c.query('SELECT notification_id FROM notifications'))).rows[0].notification_id;
    expect((await asUser(u, (c) => c.query('UPDATE notifications SET is_read=true, read_at=now() WHERE notification_id=$1', [id]))).rowCount).toBe(1);
    expect(await denied(() => asUser(u, (c) => c.query(`UPDATE notifications SET title='x' WHERE notification_id=$1`, [id])))).toMatch(/permission denied/);
  });
});
