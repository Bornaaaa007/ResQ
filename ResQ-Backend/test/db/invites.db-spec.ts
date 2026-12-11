/* Day 3: free phone verification through contact invites (migration 109). Needs the local test Postgres. */
import { createHash, randomBytes } from 'crypto';
import { q, asUser, makeUser, contactRow, denied, closePool } from '../helpers/db';
afterAll(closePool);

const tok = () => randomBytes(32).toString('base64url');
const h = (t: string) => createHash('sha256').update(t).digest('hex');
const create = (owner: string, contactId: string, t: string) => asUser(owner, async (c) => (await c.query('SELECT fn_create_contact_invite($1,$2) r', [contactId, h(t)])).rows[0].r);
const accept = (who: string, t: string) => asUser(who, async (c) => (await c.query('SELECT fn_accept_contact_invite($1) r', [h(t)])).rows[0].r);
const phone = () => '+88017' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');

describe('contact invites (free phone verification)', () => {
  it('create -> accept verifies the invitee phone (INVITE_SMS), accepts consent, links the account, notifies + audits', async () => {
    const a = await makeUser('inva'); const b = await makeUser('invb'); const p = phone(); const ct = await contactRow(a, p); const t = tok();
    const r = await create(a, ct, t);
    expect(r.contactId).toBe(ct); expect(new Date(r.expiresAt).getTime()).toBeGreaterThan(Date.now() + 71 * 3600e3);
    const acc = await accept(b, t);
    expect(acc).toMatchObject({ contactId: ct, phone: p });
    const u = (await q('SELECT phone, phone_verified_at, phone_verified_via FROM users WHERE user_id=$1', [b])).rows[0];
    expect(u.phone).toBe(p); expect(u.phone_verified_at).not.toBeNull(); expect(u.phone_verified_via).toBe('INVITE_SMS');
    const c = (await q('SELECT consent_status, accepted_user_id, invite_token_hash FROM emergency_contacts WHERE contact_id=$1', [ct])).rows[0];
    expect(c).toEqual({ consent_status: 'ACCEPTED', accepted_user_id: b, invite_token_hash: null });
    expect((await q(`SELECT 1 FROM notifications WHERE user_id=$1 AND title LIKE '% joined your circle on ResQ'`, [a])).rowCount).toBe(1);
    expect((await q(`SELECT 1 FROM audit_logs WHERE action='contact.invite_accept' AND entity_id=$1`, [ct])).rowCount).toBe(1);
  });
  it('single use: a second accept (any user) is refused', async () => {
    const a = await makeUser('invc'); const b = await makeUser('invd'); const x = await makeUser('inve'); const ct = await contactRow(a, phone()); const t = tok();
    await create(a, ct, t); await accept(b, t);
    expect(await denied(() => accept(x, t))).toMatch(/RESQ_NOT_FOUND/);
    expect(await denied(() => accept(b, t))).toMatch(/RESQ_NOT_FOUND/);
  });
  it('expired invites are refused and not shown on the public page', async () => {
    const a = await makeUser('invf'); const b = await makeUser('invg'); const ct = await contactRow(a, phone()); const t = tok();
    await create(a, ct, t);
    await q(`UPDATE emergency_contacts SET invite_expires_at = now() - interval '1 minute' WHERE contact_id=$1`, [ct]);
    expect((await q('SELECT fn_view_contact_invite($1) v', [h(t)])).rows[0].v).toBeNull();
    expect(await denied(() => accept(b, t))).toMatch(/RESQ_NOT_FOUND/);
  });
  it('a new invite replaces the old one', async () => {
    const a = await makeUser('invh'); const b = await makeUser('invi'); const ct = await contactRow(a, phone()); const t1 = tok(), t2 = tok();
    await create(a, ct, t1); await create(a, ct, t2);
    expect(await denied(() => accept(b, t1))).toMatch(/RESQ_NOT_FOUND/);
    await accept(b, t2);
  });
  it('the inviter cannot accept their own invite', async () => {
    const a = await makeUser('invj'); const ct = await contactRow(a, phone()); const t = tok();
    await create(a, ct, t);
    expect(await denied(() => accept(a, t))).toMatch(/RESQ_SELF_CONFIRMATION/);
  });
  it('only the owner can create an invite for a contact', async () => {
    const a = await makeUser('invk'); const x = await makeUser('invl'); const ct = await contactRow(a, phone());
    expect(await denied(() => create(x, ct, tok()))).toMatch(/RESQ_NOT_FOUND/);
  });
  it('wrong user: an account with a DIFFERENT verified number is refused, nothing is overwritten', async () => {
    const a = await makeUser('invm'); const b = await makeUser('invn'); const own = phone(); const ct = await contactRow(a, phone()); const t = tok();
    await q('SELECT fn_mark_phone_verified($1,$2)', [b, own]);
    await create(a, ct, t);
    expect(await denied(() => accept(b, t))).toMatch(/RESQ_PHONE_MISMATCH/);
    expect((await q('SELECT phone FROM users WHERE user_id=$1', [b])).rows[0].phone).toBe(own);
  });
  it('number taken: refused when another account already verified that number', async () => {
    const a = await makeUser('invo'); const holder = await makeUser('invp'); const b = await makeUser('invq'); const p = phone();
    await q('SELECT fn_mark_phone_verified($1,$2)', [holder, p]);
    const ct = await contactRow(a, p); const t = tok();
    await create(a, ct, t);
    expect(await denied(() => accept(b, t))).toMatch(/RESQ_PHONE_TAKEN/);
  });
  it('rate limit: at most 5 invites per contact per day', async () => {
    const a = await makeUser('invr'); const ct = await contactRow(a, phone());
    for (let i = 0; i < 5; i++) await create(a, ct, tok());
    expect(await denied(() => create(a, ct, tok()))).toMatch(/RESQ_RATE_LIMIT/);
  });
  it('changing the contact number drops the invite and the link to the old account', async () => {
    const a = await makeUser('invs'); const b = await makeUser('invt'); const ct = await contactRow(a, phone()); const t = tok();
    await create(a, ct, t); await accept(b, t);
    await asUser(a, (c) => c.query('UPDATE emergency_contacts SET phone=$2 WHERE contact_id=$1', [ct, phone()]));
    expect((await q('SELECT accepted_user_id FROM emergency_contacts WHERE contact_id=$1', [ct])).rows[0].accepted_user_id).toBeNull();
  });
  it('push matching picks up an invite-verified phone (same query as DispatchService.tokensForPhone)', async () => {
    const a = await makeUser('invu'); const b = await makeUser('invv'); const p = phone(); const ct = await contactRow(a, p); const t = tok();
    await q(`INSERT INTO devices (user_id, platform, push_token) VALUES ($1,'ANDROID',$2)`, [b, `ExponentPushToken[inv${Date.now()}]`]);
    const lookup = () => q(`SELECT d.push_token FROM users u JOIN devices d ON d.user_id = u.user_id AND d.revoked_at IS NULL
                            WHERE u.phone = $1 AND u.phone_verified_at IS NOT NULL AND u.account_status = 'ACTIVE' AND u.user_id <> $2`, [p, a]);
    expect((await lookup()).rowCount).toBe(0);
    await create(a, ct, t); await accept(b, t);
    expect((await lookup()).rowCount).toBe(1);
  });
});
