import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { FakeFirebase, makeToken } from '../helpers/fake-firebase';
import { q, closePool, makeUser } from '../helpers/db';

process.env.NODE_ENV = 'test';
process.env.PUBLIC_BASE_URL = 'http://localhost:3000';
process.env.FIREBASE_PROJECT_ID = 'resq-test'; process.env.FIREBASE_CLIENT_EMAIL = 'x@resq-test.iam.gserviceaccount.com'; process.env.FIREBASE_PRIVATE_KEY = 'unused-in-tests';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/resq_test';
process.env.DATABASE_SSL = 'false'; process.env.ENABLE_SCHEDULER = 'false'; process.env.PUSH_ENABLED = 'false'; process.env.THROTTLE_LIMIT = '100000';

let app: INestApplication; let fb: FakeFirebase; let http: any;
const uidA = 'e2e_alice_' + Date.now(), uidB = 'e2e_bob_' + Date.now(), uidAdmin = 'e2e_admin_' + Date.now(), uidMod = 'e2e_mod_' + Date.now();
const A = makeToken({ uid: uidA, email: `${uidA}@example.test` });
const B = makeToken({ uid: uidB, email: `${uidB}@example.test` });
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const api = '/api/v1';

beforeAll(async () => {
  const { AppModule } = await import('../../src/app.module');
  const { configureApp } = await import('../../src/main');
  const { FirebaseGateway } = await import('../../src/firebase/firebase-admin.service');
  const mod = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FirebaseGateway).useValue((fb = new FakeFirebase())).compile();
  app = mod.createNestApplication();
  configureApp(app, { corsOrigins: [], apiPrefix: 'api' } as any);
  await app.init(); http = request(app.getHttpServer()) as any;
});
afterAll(async () => { await app.close(); await closePool(); });

describe('authentication boundary', () => {
  it('health is public and ready', async () => {
    expect((await http.get(`${api}/health`)).body.data.status).toBe('ok');
    expect((await http.get(`${api}/health/ready`)).body.data.status).toBe('ready');
  });
  it('rejects missing, malformed, expired and revoked tokens with stable error codes', async () => {
    expect((await http.get(`${api}/users/me`)).body).toMatchObject({ statusCode: 401, code: 'AUTH_MISSING_TOKEN' });
    expect((await http.get(`${api}/users/me`).set('Authorization', 'Bearer nonsense')).body.code).toBe('AUTH_MISSING_TOKEN');
    expect((await http.get(`${api}/users/me`).set(auth('fake.e30.sig'.replace('e30', 'bm90anNvbg')))).status).toBeGreaterThanOrEqual(400);
    expect((await http.get(`${api}/users/me`).set(auth(makeToken({ uid: 'x', expired: true })))).body.code).toBe('AUTH_TOKEN_EXPIRED');
    expect((await http.get(`${api}/users/me`).set(auth(makeToken({ uid: 'x', revoked: true })))).body.code).toBe('AUTH_TOKEN_REVOKED');
  });
  it('a uid in the body or query is never trusted: identity comes from the token', async () => {
    await http.put(`${api}/users/me/profile`).set(auth(A)).send({ fullName: 'Alice Test', phone: '+8801711000001' }).expect(200);
    const r = await http.put(`${api}/users/me/profile`).set(auth(B)).send({ fullName: 'Bob Test', uid: uidA, userId: uidA });
    expect(r.status).toBe(400);                        // forbidNonWhitelisted
    expect(r.body.code).toBe('VALIDATION_FAILED');
  });
});

describe('registration & profile', () => {
  it('is idempotent, sets the Supabase role claim once and never creates duplicates', async () => {
    const a = await http.put(`${api}/users/me/profile`).set(auth(A)).send({ fullName: 'Alice Test', phone: '+8801711000001' }).expect(200);
    expect(a.body.data.created).toBe(false);
    expect(a.body.data.profile).toMatchObject({ uid: uidA, fullName: 'Alice Test', phoneVerified: false, onboardingCompleted: false });
    expect((await q('SELECT count(*)::int n FROM users WHERE user_id=$1', [uidA])).rows[0].n).toBe(1);
    expect(fb.claimsSet).toContain(uidA);
    const b = await http.put(`${api}/users/me/profile`).set(auth(B)).send({ fullName: 'Bob Test' }).expect(200);
    expect(b.body.data.created).toBe(true);
  });
  it('GET /users/me reports registered:false for a Firebase user with no profile', async () => {
    const r = await http.get(`${api}/users/me`).set(auth(makeToken({ uid: 'e2e_new_' + Date.now(), email: 'n@example.test' }))).expect(200);
    expect(r.body.data).toMatchObject({ registered: false });
  });
  it('phone becomes verified only when FIREBASE says so (token phone_number claim)', async () => {
    const tokenWithPhone = makeToken({ uid: uidA, email: `${uidA}@example.test`, phone: '+8801711000001' });
    const r = await http.post(`${api}/users/me/sync-verification`).set(auth(tokenWithPhone)).expect(200);
    expect(r.body.data.profile.phoneVerified).toBe(true);
    const wrong = makeToken({ uid: uidB, phone: '+8801799999999' });                      // someone else's token cannot verify A's number
    expect((await http.get(`${api}/users/me`).set(auth(wrong))).body.data.profile.phone).toBe('+8801799999999');
    expect((await q('SELECT phone_verified_at FROM users WHERE user_id=$1', [uidA])).rows[0].phone_verified_at).not.toBeNull();
  });
  it('updates profile + settings with validation and marks onboarding complete', async () => {
    const r = await http.patch(`${api}/users/me`).set(auth(A)).send({ identityMode: 'FIRST_NAME', onboardingCompleted: true }).expect(200);
    expect(r.body.data.profile).toMatchObject({ identityMode: 'FIRST_NAME', onboardingCompleted: true });
    expect((await http.patch(`${api}/users/me/settings`).set(auth(A)).send({ shakeEnabled: false, discreetMode: true }).expect(200)).body.data).toMatchObject({ shakeEnabled: false, discreetMode: true });
    expect((await http.patch(`${api}/users/me/settings`).set(auth(A)).send({ shakeSensitivity: 99 })).status).toBe(400);
    expect((await http.patch(`${api}/users/me`).set(auth(A)).send({ identityMode: 'ADMIN' })).status).toBe(400);
  });
});

describe('trusted contacts CRUD (persisted in PostgreSQL)', () => {
  let id: string;
  it('creates, lists, updates, reprioritises and deletes', async () => {
    const c = await http.post(`${api}/contacts`).set(auth(A)).send({ name: 'Rahima Khan', phone: '+8801712345678', relation: 'Mother', role: 'Primary' }).expect(201);
    id = c.body.data.id; expect(c.body.data).toMatchObject({ name: 'Rahima Khan', relation: 'Mother', role: 'Primary', priority: 1, verified: false, consentStatus: 'PENDING' });
    expect((await q('SELECT r.code FROM emergency_contacts c JOIN relationship_types r USING (relationship_type_id) WHERE contact_id=$1', [id])).rows[0].code).toBe('PARENT');
    await http.post(`${api}/contacts`).set(auth(A)).send({ name: 'Tania Roommate', phone: '+8801812345678', relation: 'Roommate' }).expect(201);
    expect((await http.get(`${api}/contacts`).set(auth(A))).body.data.map((x: any) => x.name)).toEqual(['Rahima Khan', 'Tania Roommate']);
    expect((await http.patch(`${api}/contacts/${id}`).set(auth(A)).send({ name: 'Rahima K.', notifySms: false }).expect(200)).body.data).toMatchObject({ name: 'Rahima K.', notifySms: false });
    expect((await http.patch(`${api}/contacts/${id}/priority`).set(auth(A)).send({ priority: 3 }).expect(200)).body.data.priority).toBe(3);
  });
  it('validates input and enforces the circle limit and duplicate numbers', async () => {
    expect((await http.post(`${api}/contacts`).set(auth(A)).send({ name: 'X', phone: '01712345678', relation: 'Friend' })).status).toBe(400);
    expect((await http.post(`${api}/contacts`).set(auth(A)).send({ name: 'Dup One', phone: '+8801812345678', relation: 'Friend' })).status).toBe(409);
    for (let i = 0; i < 3; i++) await http.post(`${api}/contacts`).set(auth(A)).send({ name: 'Friend ' + i, phone: `+88019000000${i}0`, relation: 'Friend' }).expect(201);
    expect((await http.post(`${api}/contacts`).set(auth(A)).send({ name: 'Too Many', phone: '+8801999999999', relation: 'Friend' })).body.code).toBe('CONTACT_LIMIT');
  });
  it("another user cannot see, edit or delete Alice's contacts", async () => {
    expect((await http.get(`${api}/contacts`).set(auth(B))).body.data).toEqual([]);
    expect((await http.patch(`${api}/contacts/${id}`).set(auth(B)).send({ name: 'hacked' })).status).toBe(404);
    expect((await http.delete(`${api}/contacts/${id}`).set(auth(B))).status).toBe(404);
  });
  it('deletes (hard) and the row is gone', async () => {
    await http.delete(`${api}/contacts/${id}`).set(auth(A)).expect(200);
    expect((await q('SELECT 1 FROM emergency_contacts WHERE contact_id=$1', [id])).rowCount).toBe(0);
    expect((await http.delete(`${api}/contacts/${id}`).set(auth(A))).status).toBe(404);
  });
});

describe('SOS lifecycle end to end', () => {
  const clientEventId = randomUUID(); let sosId: string; let contactId: string; let linkUrl: string;
  it('starts an SOS: 201, notifications queued honestly (not "delivered")', async () => {
    contactId = (await http.get(`${api}/contacts`).set(auth(A))).body.data[0].id;
    const r = await http.post(`${api}/sos`).set(auth(A)).send({ clientEventId, trigger: 'BUTTON', location: { lat: 23.7461, lng: 90.3742, accuracyM: 12 }, batteryPct: 64 }).expect(201);
    sosId = r.body.data.sos.sosId;
    expect(r.body.data.sos).toMatchObject({ status: 'ACTIVE', trigger: 'BUTTON', batteryPct: 64 });
    expect(r.body.data.sos.notifications.length).toBeGreaterThanOrEqual(1);
    expect(r.body.data.sos.notifications.every((n: any) => n.deliveryStatus === 'QUEUED')).toBe(true);
  });
  it('replaying the same clientEventId returns 200 and creates nothing', async () => {
    const r = await http.post(`${api}/sos`).set(auth(A)).send({ clientEventId, trigger: 'BUTTON' }).expect(200);
    expect(r.body.data).toMatchObject({ created: false }); expect(r.body.data.sos.sosId).toBe(sosId);
  });
  it('a second SOS with a new id is refused with 409 and carries the active SOS', async () => {
    const r = await http.post(`${api}/sos`).set(auth(A)).send({ clientEventId: randomUUID(), trigger: 'BUTTON' }).expect(409);
    expect(r.body.code).toBe('SOS_ALREADY_ACTIVE'); expect(r.body.details).toBeDefined();
  });
  it('GET /sos/active returns it; Bob sees nothing and cannot touch it', async () => {
    expect((await http.get(`${api}/sos/active`).set(auth(A))).body.data.sos.sosId).toBe(sosId);
    expect((await http.get(`${api}/sos/active`).set(auth(B))).body.data.sos).toBeNull();
    expect((await http.get(`${api}/sos/${sosId}`).set(auth(B))).status).toBe(404);
    expect((await http.post(`${api}/sos/${sosId}/resolve`).set(auth(B)).send({})).status).toBe(404);
    expect((await http.post(`${api}/sos/${sosId}/locations`).set(auth(B)).send({ pings: [{ lat: 1, lng: 1 }] })).status).toBe(409);
  });
  it('records location pings, rejects bad coordinates', async () => {
    expect((await http.post(`${api}/sos/${sosId}/locations`).set(auth(A)).send({ pings: [{ lat: 23.7465, lng: 90.3745, accuracyM: 9, batteryPct: 63 }] }).expect(201)).body.data.recorded).toBe(1);
    expect((await http.post(`${api}/sos/${sosId}/locations`).set(auth(A)).send({ pings: [{ lat: 123, lng: 90 }] })).status).toBe(400);
  });
  it('creates an expiring share link; the public viewer shows only the latest point; the token is never stored', async () => {
    const l = await http.post(`${api}/sos/${sosId}/share-links`).set(auth(A)).send({ contactId, minutes: 30 }).expect(201);
    linkUrl = l.body.data.url; const token = linkUrl.split('/s/')[1];
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await q('SELECT 1 FROM location_share_links WHERE token_hash=$1', [token])).rowCount).toBe(0);
    const v = await http.get(`${api}/share/${token}`).expect(200);
    // contact page data: the latest point, the trail since the link was made, who shared it and whether they can acknowledge. Nothing else.
    expect(Object.keys(v.body.data).sort()).toEqual(['acknowledged', 'canAcknowledge', 'circle', 'context', 'expiresAt', 'location', 'open', 'sharerName', 'trail']);
    expect(v.body.data.circle).toBeNull();                      // personal link: no list of the other contacts
    expect(v.body.data.location.lat).toBeCloseTo(23.7465, 4);
    expect((await http.get(`/s/${token}`)).headers['content-type']).toMatch(/text\/html/);
    expect((await http.get(`${api}/share/${'A'.repeat(43)}`)).body.code).toBe('LINK_INVALID');
    expect((await http.get(`${api}/share/short`)).status).toBe(404);
  });
  it("Bob cannot create a link for Alice's contact", async () => {
    expect((await http.post(`${api}/sos/${sosId}/share-links`).set(auth(B)).send({ contactId })).status).toBe(404);
  });
  it('resolves (idempotent) and the link stops working immediately', async () => {
    expect((await http.post(`${api}/sos/${sosId}/resolve`).set(auth(A)).send({ note: 'safe' }).expect(200)).body.data.status).toBe('RESOLVED');
    expect((await http.post(`${api}/sos/${sosId}/resolve`).set(auth(A)).send({}).expect(200)).body.data.status).toBe('RESOLVED');
    const after = (await http.get(`${api}/share/${linkUrl.split('/s/')[1]}`).expect(200)).body.data;   // the contact learns it ended, and nothing else
    expect(after).toEqual({ context: 'SOS', ended: true, status: 'RESOLVED' });
    expect((await http.get(`${api}/sos/active`).set(auth(A))).body.data.sos).toBeNull();
    expect((await http.get(`${api}/sos`).set(auth(A))).body.data).toHaveLength(1);
  });
  it('a new SOS can start after resolution', async () => {
    const r = await http.post(`${api}/sos`).set(auth(A)).send({ clientEventId: randomUUID(), trigger: 'BUTTON' }).expect(201);
    await http.post(`${api}/sos/${r.body.data.sos.sosId}/cancel`).set(auth(A)).send({}).expect(200);
  });
});

describe('incident reports', () => {
  const clientReportId = randomUUID(); let reportId: string;
  it('submits with a fuzzed location, is replay-safe and listed in history', async () => {
    const body = { clientReportId, category: 'POOR_LIGHTING', severity: 3, landmark: 'Lake Road', description: 'Street lights are off', location: { lat: 12.34613, lng: 78.37428 } };
    const r = await http.post(`${api}/reports`).set(auth(A)).send(body).expect(201); reportId = r.body.data.report.reportId;
    expect(r.body.data.report.location.lat).not.toBeCloseTo(12.34613, 5);
    expect((await http.post(`${api}/reports`).set(auth(A)).send(body).expect(200)).body.data.created).toBe(false);
    const list = await http.get(`${api}/reports`).set(auth(A)).expect(200);
    expect(list.body.data).toHaveLength(1); expect(list.body.data[0]).toMatchObject({ status: 'SUBMITTED', category: 'POOR_LIGHTING', landmark: 'Lake Road' });
  });
  it('validates category / severity / location rules', async () => {
    expect((await http.post(`${api}/reports`).set(auth(A)).send({ clientReportId: randomUUID(), category: 'NOPE', severity: 3 })).body.code).toBe('INVALID_INPUT');
    expect((await http.post(`${api}/reports`).set(auth(A)).send({ clientReportId: randomUUID(), category: 'THEFT', severity: 9 })).status).toBe(400);
    expect((await http.post(`${api}/reports`).set(auth(A)).send({ clientReportId: randomUUID(), category: 'THEFT', severity: 3 })).body.code).toBe('LOCATION_REQUIRED');
  });
  it("Bob cannot read, edit or confirm Alice's pending report; it is not public", async () => {
    expect((await http.get(`${api}/reports/${reportId}`).set(auth(B))).status).toBe(404);
    expect((await http.patch(`${api}/reports/${reportId}`).set(auth(B)).send({ description: 'x' })).status).toBe(404);   // not hers: indistinguishable from absent
    expect((await http.get(`${api}/reports`).set(auth(B))).body.data).toEqual([]);
    expect((await http.get(`${api}/reports/public/nearby?lat=12.3461&lng=78.3743`).set(auth(B))).body.data).toEqual([]);
  });
  it('owner can edit while SUBMITTED; media metadata is validated', async () => {
    expect((await http.patch(`${api}/reports/${reportId}`).set(auth(A)).send({ description: 'Three lights off' }).expect(200)).body.data.description).toBe('Three lights off');
    await http.post(`${api}/reports/${reportId}/media`).set(auth(A)).send({ storageKey: `reports/${reportId}/1.jpg`, mimeType: 'image/jpeg', sizeBytes: 1000, sha256: 'a'.repeat(64) }).expect(201);
    expect((await http.post(`${api}/reports/${reportId}/media`).set(auth(A)).send({ storageKey: 'x/y.exe', mimeType: 'application/x-msdownload', sizeBytes: 1, sha256: 'a'.repeat(64) })).status).toBe(400);
  });
});

describe('administration & moderation (RBAC enforced by the database)', () => {
  let reportId: string; let modToken: string; let adminToken: string;
  beforeAll(async () => {
    await makeUser(uidAdmin, { roles: ['ADMIN'] }).catch(() => undefined);
    await q('SELECT fn_register_user($1,$2,null,$3,$4,false)', [uidAdmin, 'Admin Test', `${uidAdmin}@example.test`, 'en']);
    await q('SELECT fn_register_user($1,$2,null,$3,$4,false)', [uidMod, 'Mod Test', `${uidMod}@example.test`, 'en']);
    await q(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE code='ADMIN' ON CONFLICT DO NOTHING`, [uidAdmin]);
    await q(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE code='MODERATOR' ON CONFLICT DO NOTHING`, [uidMod]);
    adminToken = makeToken({ uid: uidAdmin }); modToken = makeToken({ uid: uidMod });
    reportId = (await http.get(`${api}/reports`).set(auth(A))).body.data[0].reportId;
  });
  it('ordinary users get 403 on every admin endpoint', async () => {
    for (const [m, p] of [['get', '/admin/moderation/queue'], ['get', '/admin/audit'], ['get', '/admin/stats'], ['get', '/admin/flags']] as const)
      expect((await (http as any)[m](`${api}${p}`).set(auth(A))).status).toBe(403);
    expect((await http.post(`${api}/admin/reports/${reportId}/review`).set(auth(A)).send({ decision: 'VERIFY' })).body.code).toBe('FORBIDDEN');
    expect((await http.post(`${api}/admin/users/${uidA}/roles`).set(auth(A)).send({ role: 'ADMIN' })).status).toBe(403);
  });
  it('a moderator sees the queue without reporter identity, verifies, and the report becomes public', async () => {
    const queue = (await http.get(`${api}/admin/moderation/queue`).set(auth(modToken)).expect(200)).body.data;
    expect(queue.find((x: any) => x.report_id === reportId)).toBeDefined(); expect(JSON.stringify(queue)).not.toContain(uidA);
    await http.post(`${api}/admin/reports/${reportId}/review`).set(auth(modToken)).send({ decision: 'VERIFY' }).expect(200);
    const pub = (await http.get(`${api}/reports/public/nearby?lat=12.3461&lng=78.3743`).set(auth(B)).expect(200)).body.data;
    expect(pub).toHaveLength(1); expect(JSON.stringify(pub)).not.toContain(uidA);
    expect((await http.get(`${api}/reports`).set(auth(A))).body.data[0].status).toBe('VERIFIED');
    expect((await http.post(`${api}/reports/${reportId}/vote`).set(auth(B)).send({ vote: 'CONFIRM' }).expect(201)).body.data.voted).toBe('CONFIRM');
    expect((await http.post(`${api}/reports/${reportId}/vote`).set(auth(A)).send({ vote: 'CONFIRM' })).body.code).toBe('SELF_CONFIRMATION');
    expect((await http.patch(`${api}/reports/${reportId}`).set(auth(A)).send({ description: 'late edit' })).body.code).toBe('REPORT_LOCKED');
  });
  it('moderator cannot grant roles or read the audit log; admin can, and it is audited', async () => {
    expect((await http.post(`${api}/admin/users/${uidB}/roles`).set(auth(modToken)).send({ role: 'ADMIN' })).status).toBe(403);
    expect((await http.get(`${api}/admin/audit`).set(auth(modToken))).status).toBe(403);
    await http.post(`${api}/admin/users/${uidB}/roles`).set(auth(adminToken)).send({ role: 'MODERATOR' }).expect(200);
    const audit = (await http.get(`${api}/admin/audit?action=role.grant`).set(auth(adminToken)).expect(200)).body.data;
    expect(audit.some((a: any) => a.entity_id === uidB)).toBe(true);
    await http.delete(`${api}/admin/users/${uidB}/roles/MODERATOR`).set(auth(adminToken)).expect(200);
    expect((await http.get(`${api}/admin/moderation/queue`).set(auth(B))).status).toBe(403);   // revocation is immediate
  });
});

describe('journeys, places, notifications, evidence, account', () => {
  let jid: string;
  it('journey: start, active, extend, complete; one live journey at a time', async () => {
    const j = await http.post(`${api}/journeys`).set(auth(A)).send({ destination: 'Dhanmondi 27', expectedMinutes: 20, routePref: 'SAFER', origin: { lat: 23.74, lng: 90.37 } }).expect(201);
    jid = j.body.data.id; expect(j.body.data).toMatchObject({ status: 'ACTIVE', destination: 'Dhanmondi 27', routePref: 'SAFER' });
    expect((await http.post(`${api}/journeys`).set(auth(A)).send({ destination: 'Elsewhere', expectedMinutes: 10 })).body.code).toBe('CONFLICT');
    expect((await http.get(`${api}/journeys/active`).set(auth(A))).body.data.journey.id).toBe(jid);
    expect((await http.get(`${api}/journeys/active`).set(auth(B))).body.data.journey).toBeNull();
    const before = (await http.get(`${api}/journeys/active`).set(auth(A))).body.data.journey.expectedArrivalAt;
    const ext = (await http.post(`${api}/journeys/${jid}/extend`).set(auth(A)).send({ minutes: 5 }).expect(200)).body.data.expectedArrivalAt;
    expect(new Date(ext).getTime() - new Date(before).getTime()).toBe(5 * 60000);
    expect((await http.post(`${api}/journeys/${jid}/extend`).set(auth(B)).send({ minutes: 5 })).status).toBe(404);
    expect((await http.post(`${api}/journeys/${jid}/locations`).set(auth(A)).send({ pings: [{ lat: 23.741, lng: 90.371 }] }).expect(201)).body.data.recorded).toBe(1);
    expect((await http.post(`${api}/journeys/${jid}/complete`).set(auth(A)).expect(200)).body.data.status).toBe('COMPLETED');
    expect((await http.post(`${api}/journeys/${jid}/complete`).set(auth(A)).expect(200)).body.data.status).toBe('COMPLETED');
  });
  it('places/nearby returns verified, labelled development data, nearest first', async () => {
    const r = (await http.get(`${api}/places/nearby?lat=23.7461&lng=90.3742&radius=2500`).set(auth(A)).expect(200)).body.data;
    expect(r.length).toBeGreaterThanOrEqual(4); expect(r.every((p: any) => p.isSynthetic === true)).toBe(true);
    const d = r.map((p: any) => p.distanceM); expect([...d].sort((a: number, b: number) => a - b)).toEqual(d);
    expect((await http.get(`${api}/places/nearby?lat=0&lng=0`).set(auth(A))).body.data).toEqual([]);
    expect((await http.get(`${api}/places/nearby?lat=999&lng=0`).set(auth(A))).status).toBe(400);
    expect((await http.get(`${api}/places/${r[0].id}?lat=23.7461&lng=90.3742`).set(auth(A)).expect(200)).body.data.name).toBe(r[0].name);
    expect((await http.get(`${api}/places/99999999`).set(auth(A))).status).toBe(404);
  });
  it('notifications: persisted inbox, mark read', async () => {
    const n = (await http.get(`${api}/notifications`).set(auth(A)).expect(200)).body.data;
    expect(n.items.length).toBeGreaterThan(0); expect(n.unreadCount).toBeGreaterThan(0);
    await http.post(`${api}/notifications/${n.items[0].id}/read`).set(auth(A)).expect(200);
    await http.post(`${api}/notifications/read-all`).set(auth(A)).expect(200);
    expect((await http.get(`${api}/notifications`).set(auth(A))).body.data.unreadCount).toBe(0);
    expect((await http.get(`${api}/notifications`).set(auth(B))).body.data.items.every((x: any) => x.type !== 'SOS')).toBe(true);
  });
  it('evidence vault is owner-only; the server stores ciphertext only', async () => {
    const note = Buffer.from('ciphertext-bytes').toString('base64');
    const e = await http.post(`${api}/evidence`).set(auth(A)).send({ title: 'Screenshots', noteCiphertext: note }).expect(201);
    expect((await http.get(`${api}/evidence/${e.body.data.id}`).set(auth(A))).body.data.noteCiphertext).toBe(note);
    expect((await http.get(`${api}/evidence/${e.body.data.id}`).set(auth(B))).status).toBe(404);
    expect((await http.get(`${api}/evidence`).set(auth(adminTokenFor())).expect(200)).body.data).toEqual([]);
    expect((await q('SELECT note_ciphertext FROM evidence_items WHERE evidence_id=$1', [e.body.data.id])).rows[0].note_ciphertext.toString()).toBe('ciphertext-bytes');
  });
  it('device registration, safety config, resources, responders', async () => {
    await http.post(`${api}/users/me/devices`).set(auth(A)).send({ platform: 'ANDROID', pushToken: 'ExponentPushToken[abcdef123456]', appVersion: '1.0.0' }).expect(201);
    const cfg = (await http.get(`${api}/safety/config`).set(auth(A)).expect(200)).body.data;
    expect(cfg.factors.reduce((s: number, f: any) => s + f.weight, 0)).toBe(100); expect(cfg.disclaimer).toMatch(/does not guarantee personal safety/);
    expect((await http.get(`${api}/resources`).set(auth(A)).expect(200)).body.data).toEqual([]);
    expect((await http.post(`${api}/responders/apply`).set(auth(B)).send({ consent: false })).body.code).toBe('CONSENT_REQUIRED');
    expect((await http.get(`${api}/responders/me`).set(auth(B)).expect(200)).body.data.status).toBeNull();
  });
  it('logout revokes server-side; account deletion anonymises and removes the Firebase user', async () => {
    await http.post(`${api}/auth/session`).set(auth(B)).send({}).expect(201);
    await http.delete(`${api}/auth/session`).set(auth(B)).expect(200);
    expect(fb.revoked).toContain(uidB);
    expect((await http.get(`${api}/users/me`).set(auth(B))).body.code).toBe('AUTH_TOKEN_REVOKED');
    const del = await http.delete(`${api}/users/me`).set(auth(A)).expect(200);
    expect(del.body.data).toEqual({ deleted: true, firebaseDeleted: true }); expect(fb.deleted).toContain(uidA);
    expect((await q('SELECT full_name, email FROM users WHERE user_id=$1', [uidA])).rows[0]).toEqual({ full_name: 'Deleted user', email: null });
    expect((await q('SELECT count(*)::int n FROM emergency_contacts WHERE user_id=$1', [uidA])).rows[0].n).toBe(0);
  });
});
const adminTokenFor = () => makeToken({ uid: uidAdmin });
