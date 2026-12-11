import { q, asUser, makeUser, contactRow, denied, uuid, closePool } from '../helpers/db';
afterAll(closePool);

describe('Row Level Security — allowed and denied access', () => {
  let alice: string, bob: string, admin: string, mod: string;
  let aliceContact: string, aliceSos: string, aliceEvidence: string;
  beforeAll(async () => {
    alice = await makeUser('alice'); bob = await makeUser('bob');
    admin = await makeUser('admin', { roles: ['ADMIN'] }); mod = await makeUser('mod', { roles: ['MODERATOR'] });
    aliceContact = await contactRow(alice, '+8801710000001');
    const s = await asUser(alice, (c) => c.query(`SELECT fn_start_sos($1::uuid,'BUTTON',23.7461::float8,90.3742::float8,8::real,77::smallint,false,null::timestamptz) r`, [uuid()]));
    aliceSos = s.rows[0].r.sos.sosId;
    await asUser(alice, (c) => c.query(`SELECT fn_record_pings($1,null,$2::jsonb)`, [aliceSos, JSON.stringify([{ lat: 23.7461, lng: 90.3742, accuracyM: 8 }])]));
    const e = await asUser(alice, (c) => c.query(`INSERT INTO evidence_items (user_id,title,note_ciphertext) VALUES ($1,'Secret',$2) RETURNING evidence_id`, [alice, Buffer.from('ciphertext')]));
    aliceEvidence = e.rows[0].evidence_id;
  });
  const count = (u: string | null, sql: string, p: any[] = []) => asUser(u, async (c) => (await c.query(sql, p)).rows.length);

  it('owner reads own contacts, SOS, pings, evidence', async () => {
    expect(await count(alice, 'SELECT 1 FROM emergency_contacts')).toBe(1);
    expect(await count(alice, 'SELECT 1 FROM sos_events')).toBe(1);
    expect(await count(alice, 'SELECT 1 FROM location_pings')).toBe(1);
    expect(await count(alice, 'SELECT 1 FROM evidence_items')).toBe(1);
  });
  it('another user sees none of it (contacts, SOS, exact location history, share links, evidence, notifications)', async () => {
    for (const t of ['emergency_contacts', 'sos_events', 'sos_notifications', 'location_pings', 'location_share_links', 'evidence_items', 'evidence_files', 'notifications', 'devices', 'auth_sessions', 'journeys'])
      expect(await count(bob, `SELECT 1 FROM ${t}`)).toBe(0);
  });
  it('another user cannot update or delete it either (0 rows affected)', async () => {
    const upd = await asUser(bob, (c) => c.query(`UPDATE emergency_contacts SET contact_name='hacked' WHERE contact_id=$1`, [aliceContact]));
    expect(upd.rowCount).toBe(0);
    const del = await asUser(bob, (c) => c.query(`DELETE FROM evidence_items WHERE evidence_id=$1`, [aliceEvidence]));
    expect(del.rowCount).toBe(0);
    expect((await q('SELECT contact_name FROM emergency_contacts WHERE contact_id=$1', [aliceContact])).rows[0].contact_name).toBe('Contact Person');
  });
  it('cannot insert a contact for someone else', async () => {
    expect(await denied(() => asUser(bob, (c) => c.query(`INSERT INTO emergency_contacts (user_id,contact_name,phone,relationship_type_id,priority) VALUES ($1,'Eve','+8801712223334',1,1)`, [alice])))).toMatch(/row-level security/);
  });
  it('cannot act on another user\'s SOS through the functions', async () => {
    expect(await denied(() => asUser(bob, (c) => c.query('SELECT fn_resolve_sos($1)', [aliceSos])))).toMatch(/RESQ_NOT_FOUND/);
    expect(await denied(() => asUser(bob, (c) => c.query('SELECT fn_cancel_sos($1)', [aliceSos])))).toMatch(/RESQ_NOT_FOUND/);
    expect(await denied(() => asUser(bob, (c) => c.query('SELECT fn_record_pings($1,null,$2::jsonb)', [aliceSos, JSON.stringify([{ lat: 1, lng: 1 }])])))).toMatch(/RESQ_SHARING_NOT_ACTIVE/);
  });
  it('a user cannot make themselves an administrator or change their own status', async () => {
    expect(await denied(() => asUser(bob, (c) => c.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE code='ADMIN'`, [bob])))).toMatch(/permission denied/);
    expect(await denied(() => asUser(bob, (c) => c.query(`UPDATE users SET account_status='ACTIVE', onboarding_completed_at=now(), phone_verified_at=now() WHERE user_id=$1`, [bob])))).toMatch(/permission denied/);
    expect(await denied(() => asUser(bob, (c) => c.query(`SELECT fn_grant_role($1,'ADMIN')`, [bob])))).toMatch(/RESQ_FORBIDDEN/);
  });
  it('a user cannot call service-only functions (mark phone verified, register arbitrary user, view share links)', async () => {
    for (const sql of [`SELECT fn_mark_phone_verified('${bob}','+8801700000000')`, `SELECT fn_register_user('x','Xx','+8801700000001','x@x.io','en',true)`, `SELECT fn_view_share_link('${'a'.repeat(64)}')`, `SELECT fn_detect_overdue_journeys()`, `SELECT fn_audit('${bob}','x','y','z')`])
      expect(await denied(() => asUser(bob, (c) => c.query(sql)))).toMatch(/permission denied for function/);
  });
  it('anon role has no access to any table', async () => {
    expect(await denied(() => asUser(null, (c) => c.query('SELECT 1 FROM users'), 'anon'))).toMatch(/permission denied/);
  });
  it('a request without a verified identity sees nothing and cannot call user functions', async () => {
    expect(await count(null, 'SELECT 1 FROM emergency_contacts')).toBe(0);
    expect(await denied(() => asUser(null, (c) => c.query(`SELECT fn_start_sos($1,'BUTTON')`, [uuid()])))).toMatch(/RESQ_UNAUTHENTICATED/);
  });
  it('NO staff role — not even ADMIN — can read private evidence, contacts, pings or SOS of a user', async () => {
    for (const staff of [admin, mod])
      for (const t of ['evidence_items', 'evidence_files', 'emergency_contacts', 'location_pings', 'sos_events', 'location_share_links'])
        expect(await count(staff, `SELECT 1 FROM ${t}`)).toBe(0);
  });
  it('audit log: only audit.view holders read it; nobody can update/delete/truncate it', async () => {
    await q(`SELECT fn_audit($1,'test.action','test','1',null)`, [admin]);
    expect(await count(bob, 'SELECT 1 FROM audit_logs')).toBe(0);
    expect(await count(mod, 'SELECT 1 FROM audit_logs')).toBe(0);
    expect(await count(admin, 'SELECT 1 FROM audit_logs')).toBeGreaterThan(0);
    expect(await denied(() => asUser(admin, (c) => c.query(`UPDATE audit_logs SET action='x'`)))).toMatch(/permission denied/);
    expect(await denied(() => asUser(admin, (c) => c.query(`DELETE FROM audit_logs`)))).toMatch(/permission denied/);
    expect(await denied(() => q(`UPDATE audit_logs SET action='x'`))).toMatch(/append-only/);   // even the owner
    expect(await denied(() => q(`DELETE FROM audit_logs`))).toMatch(/append-only/);
    expect(await denied(() => q(`TRUNCATE audit_logs`))).toMatch(/append-only/);
  });
  it('admin management uses permission-checked, audited functions', async () => {
    await asUser(admin, (c) => c.query(`SELECT fn_grant_role($1,'MODERATOR')`, [bob]));
    expect((await q(`SELECT 1 FROM user_roles ur JOIN roles r USING(role_id) WHERE user_id=$1 AND r.code='MODERATOR'`, [bob])).rowCount).toBe(1);
    expect((await q(`SELECT 1 FROM audit_logs WHERE action='role.grant' AND entity_id=$1`, [bob])).rowCount).toBe(1);
    expect(await denied(() => asUser(mod, (c) => c.query(`SELECT fn_grant_role($1,'ADMIN')`, [mod])))).toMatch(/RESQ_FORBIDDEN/);
    await q(`DELETE FROM user_roles WHERE user_id=$1 AND role_id=(SELECT role_id FROM roles WHERE code='MODERATOR')`, [bob]);
  });
  it('user_settings: own row only, and invalid values are rejected', async () => {
    expect((await asUser(alice, (c) => c.query(`UPDATE user_settings SET shake_enabled=false RETURNING 1`))).rowCount).toBe(1);
    expect((await asUser(bob, (c) => c.query(`UPDATE user_settings SET shake_enabled=false WHERE user_id=$1`, [alice]))).rowCount).toBe(1 - 1 + 0);
    expect(await denied(() => asUser(alice, (c) => c.query(`UPDATE user_settings SET shake_sensitivity=9`)))).toMatch(/check/i);
  });
  it('partitions cannot be read directly by signed-in users', async () => {
    const name = (await q(`SELECT inhrelid::regclass::text AS n FROM pg_inherits WHERE inhparent='location_pings'::regclass LIMIT 1`)).rows[0].n;
    expect(await denied(() => asUser(alice, (c) => c.query(`SELECT 1 FROM ${name}`)))).toMatch(/permission denied/);
  });
});
