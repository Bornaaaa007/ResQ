import { q, asUser, makeUser, contactRow, denied, uuid, closePool } from '../helpers/db';
import { createHash, randomBytes } from 'crypto';
afterAll(closePool);

const start = (u: string, id = uuid(), extra: any[] = []) =>
  asUser(u, async (c) => (await c.query(`SELECT fn_start_sos($1,'BUTTON',$2,$3,$4,$5,false,null) r`, [id, 23.7461, 90.3742, 8, 77, ...extra])).rows[0].r);

describe('SOS lifecycle (atomic, idempotent)', () => {
  it('creates SOS + one notification per contact + inbox entry in ONE transaction', async () => {
    const u = await makeUser('sosa'); await contactRow(u, '+8801710000010'); await contactRow(u, '+8801710000011');
    const r = await start(u);
    expect(r.created).toBe(true);
    expect(r.sos.status).toBe('ACTIVE');
    expect(r.sos.notifications).toHaveLength(2);
    expect(r.sos.notifications.every((n: any) => n.level === 1 && n.deliveryStatus === 'QUEUED')).toBe(true);
    expect(r.sos.referenceNo).toMatch(/^RQ-SOS-[0-9A-F]{8}$/);
    expect((await q(`SELECT 1 FROM notifications WHERE user_id=$1 AND notification_type='SOS'`, [u])).rowCount).toBe(1);
  });
  it('replaying the same client_event_id creates nothing new (offline retry safe)', async () => {
    const u = await makeUser('sosb'); await contactRow(u, '+8801710000012');
    const id = uuid();
    const a = await start(u, id); const b = await start(u, id);
    expect(b.created).toBe(false); expect(b.sos.sosId).toBe(a.sos.sosId);
    expect((await q('SELECT count(*)::int n FROM sos_events WHERE user_id=$1', [u])).rows[0].n).toBe(1);
    expect((await q('SELECT count(*)::int n FROM sos_notifications WHERE sos_id=$1', [a.sos.sosId])).rows[0].n).toBe(1);
  });
  it('concurrent triggers with different ids: exactly one wins, the rest get RESQ_SOS_ALREADY_ACTIVE', async () => {
    const u = await makeUser('sosc');
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => start(u)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results.filter((x) => x.status === 'rejected')) expect(String((r as any).reason.message)).toMatch(/RESQ_SOS_ALREADY_ACTIVE/);
    expect((await q('SELECT count(*)::int n FROM sos_events WHERE user_id=$1', [u])).rows[0].n).toBe(1);
  });
  it("another user cannot reuse someone's client_event_id", async () => {
    const a = await makeUser('sosd'), b = await makeUser('sose'); const id = uuid();
    await start(a, id);
    expect(await denied(() => start(b, id))).toMatch(/RESQ_CLIENT_EVENT_CONFLICT/);
  });
  it('SHAKE trigger starts in COUNTDOWN (no fan-out), then activates; cancel works from countdown', async () => {
    const u = await makeUser('sosf'); await contactRow(u, '+8801710000013');
    const r = (await asUser(u, (c) => c.query(`SELECT fn_start_sos($1,'SHAKE') r`, [uuid()]))).rows[0].r;
    expect(r.sos.status).toBe('COUNTDOWN'); expect(r.sos.notifications).toHaveLength(0);
    const act = (await asUser(u, (c) => c.query('SELECT fn_activate_sos($1) r', [r.sos.sosId]))).rows[0].r;
    expect(act.status).toBe('ACTIVE'); expect(act.notifications).toHaveLength(1);
    const u2 = await makeUser('sosg');
    const r2 = (await asUser(u2, (c) => c.query(`SELECT fn_start_sos($1,'SHAKE') r`, [uuid()]))).rows[0].r;
    const can = (await asUser(u2, (c) => c.query('SELECT fn_cancel_sos($1,$2) r', [r2.sos.sosId, 'accidental']))).rows[0].r;
    expect(can.status).toBe('CANCELLED');
    await start(u2); // a new SOS is possible afterwards
  });
  it('resolve is idempotent, sets resolved_at and revokes share links; a resolved SOS cannot be reactivated', async () => {
    const u = await makeUser('sosh'); const ct = await contactRow(u, '+8801710000014');
    const r = await start(u); const hash = createHash('sha256').update(randomBytes(32)).digest('hex');
    await asUser(u, (c) => c.query('SELECT fn_create_share_link($1,null,$2,60,$3)', [r.sos.sosId, ct, hash]));
    const a = (await asUser(u, (c) => c.query('SELECT fn_resolve_sos($1) r', [r.sos.sosId]))).rows[0].r;
    const b = (await asUser(u, (c) => c.query('SELECT fn_resolve_sos($1) r', [r.sos.sosId]))).rows[0].r;
    expect(a.status).toBe('RESOLVED'); expect(b.status).toBe('RESOLVED');
    expect((await q('SELECT revoked_at FROM location_share_links WHERE token_hash=$1', [hash])).rows[0].revoked_at).not.toBeNull();
    expect(await denied(() => asUser(u, (c) => c.query('SELECT fn_activate_sos($1)', [r.sos.sosId])))).toMatch(/INVALID_TRANSITION/);
  });
  it('rolls back completely if anything inside fails (atomicity)', async () => {
    const u = await makeUser('sosi');
    expect(await denied(() => asUser(u, (c) => c.query(`SELECT fn_start_sos($1,'BUTTON',95,10)`, [uuid()])))).toMatch(/RESQ_INVALID_COORDINATES/);
    expect((await q('SELECT count(*)::int n FROM sos_events WHERE user_id=$1', [u])).rows[0].n).toBe(0);
    expect(await denied(() => asUser(u, (c) => c.query(`SELECT fn_start_sos($1,'NOPE')`, [uuid()])))).toMatch(/RESQ_INVALID_INPUT/);
  });
  it('emergency start works without GPS (location NULL) and is flagged offline when sent late', async () => {
    const u = await makeUser('sosj');
    const r = (await asUser(u, (c) => c.query(`SELECT fn_start_sos($1,'BUTTON',null,null,null,null,true,now() - interval '10 minutes') r`, [uuid()]))).rows[0].r;
    expect(r.sos.startLocation).toBeNull(); expect(r.sos.wasOffline).toBe(true);
  });
});

describe('location pings & share links', () => {
  it('records pings only while the SOS is active; rejects out-of-range data', async () => {
    const u = await makeUser('pg'); const r = await start(u); const id = r.sos.sosId;
    const n = (await asUser(u, (c) => c.query('SELECT fn_record_pings($1,null,$2::jsonb) n', [id, JSON.stringify([{ lat: 23.75, lng: 90.37, accuracyM: 5, batteryPct: 70 }, { lat: 23.751, lng: 90.371 }])]))).rows[0].n;
    expect(n).toBe(2);
    expect(await denied(() => asUser(u, (c) => c.query('SELECT fn_record_pings($1,null,$2::jsonb)', [id, JSON.stringify([{ lat: 99, lng: 90 }])])))).toMatch(/RESQ_INVALID_COORDINATES/);
    await asUser(u, (c) => c.query('SELECT fn_resolve_sos($1)', [id]));
    expect(await denied(() => asUser(u, (c) => c.query('SELECT fn_record_pings($1,null,$2::jsonb)', [id, JSON.stringify([{ lat: 23.75, lng: 90.37 }])])))).toMatch(/RESQ_SHARING_NOT_ACTIVE/);
  });
  it('late (offline) pings land in the right monthly partition, creating it on demand', async () => {
    const u = await makeUser('pg2'); const r = await start(u);
    const old = new Date(Date.now() - 20 * 86400000).toISOString();
    await asUser(u, (c) => c.query('SELECT fn_record_pings($1,null,$2::jsonb)', [r.sos.sosId, JSON.stringify([{ lat: 23.75, lng: 90.37, recordedAt: old }])]));
    const row = (await q(`SELECT tableoid::regclass::text AS part FROM location_pings WHERE user_id=$1`, [u])).rows[0];
    expect(row.part).toMatch(/^location_pings_\d{4}_\d{2}$/);
  });
  it('share link: only a hash is stored, token resolves to the latest ping of its own context, expires and revokes', async () => {
    const u = await makeUser('sl'); const ct = await contactRow(u, '+8801710000020'); const other = await makeUser('sl2'); await start(other);
    const r = await start(u); const token = randomBytes(32).toString('base64url'); const hash = createHash('sha256').update(token).digest('hex');
    const link = (await asUser(u, (c) => c.query('SELECT fn_create_share_link($1,null,$2,30,$3) r', [r.sos.sosId, ct, hash]))).rows[0].r;
    expect((await q('SELECT 1 FROM location_share_links WHERE token_hash=$1', [token])).rowCount).toBe(0); // raw token is never stored
    await asUser(u, (c) => c.query('SELECT fn_record_pings($1,null,$2::jsonb)', [r.sos.sosId, JSON.stringify([{ lat: 23.7, lng: 90.3, accuracyM: 4 }])]));
    const view = (await q('SELECT fn_view_share_link($1) v', [hash])).rows[0].v;
    expect(view.context).toBe('SOS'); expect(view.location.lat).toBeCloseTo(23.7, 4);
    // what the contact page needs and nothing more; an ANONYMOUS-mode user's name is never shown
    expect(Object.keys(view).sort()).toEqual(['acknowledged', 'canAcknowledge', 'circle', 'context', 'expiresAt', 'location', 'open', 'sharerName', 'trail']);
    expect(view.sharerName).toBeNull(); expect(view.circle).toBeNull();
    expect((await q('SELECT fn_view_share_link($1) v', [createHash('sha256').update('wrong').digest('hex')])).rows[0].v).toBeNull();
    await asUser(u, (c) => c.query('SELECT fn_revoke_share_link($1)', [link.linkId]));
    expect((await q('SELECT fn_view_share_link($1) v', [hash])).rows[0].v).toBeNull();
    await q(`UPDATE location_share_links SET revoked_at=NULL, expires_at=now()-interval '1 second', created_at=now()-interval '1 hour' WHERE token_hash=$1`, [hash]);
    expect((await q('SELECT fn_view_share_link($1) v', [hash])).rows[0].v).toBeNull();     // expired
  });
  it("cannot create a share link for another user's contact", async () => {
    const a = await makeUser('sl3'), b = await makeUser('sl4'); const ct = await contactRow(a, '+8801710000021'); const r = await start(b);
    expect(await denied(() => asUser(b, (c) => c.query('SELECT fn_create_share_link($1,null,$2,30,$3)', [r.sos.sosId, ct, 'a'.repeat(64)])))).toMatch(/RESQ_NOT_FOUND/);
  });
});
