import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { FakeFirebase, makeToken } from '../helpers/fake-firebase';
import { q, closePool } from '../helpers/db';

process.env.NODE_ENV = 'test';
process.env.PUBLIC_BASE_URL = 'http://localhost:3000';
process.env.FIREBASE_PROJECT_ID = 'resq-test'; process.env.FIREBASE_CLIENT_EMAIL = 'x@resq-test.iam.gserviceaccount.com'; process.env.FIREBASE_PRIVATE_KEY = 'unused-in-tests';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/resq_test';
process.env.DATABASE_SSL = 'false'; process.env.ENABLE_SCHEDULER = 'false'; process.env.PUSH_ENABLED = 'false'; process.env.THROTTLE_LIMIT = '100000';
process.env.FIREBASE_WEB_API_KEY = 'web-key-is-public';

let app: INestApplication; let http: any; let jobs: any;
const stamp = Date.now();
const uidU = 'd2_user_' + stamp, uidC = 'd2_contact_' + stamp, uidAdmin = 'd2_admin_' + stamp;
const U = makeToken({ uid: uidU, email: `${uidU}@example.test` }), C = makeToken({ uid: uidC, email: `${uidC}@example.test` }), ADM = makeToken({ uid: uidAdmin });
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const api = '/api/v1';
const phoneC = '+88017' + String(stamp).slice(-8);

beforeAll(async () => {
  const { AppModule } = await import('../../src/app.module');
  const { configureApp } = await import('../../src/main');
  const { FirebaseGateway } = await import('../../src/firebase/firebase-admin.service');
  const { JobsService } = await import('../../src/jobs/jobs.module');
  const mod = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FirebaseGateway).useValue(new FakeFirebase()).compile();
  app = mod.createNestApplication();
  configureApp(app, { corsOrigins: [], apiPrefix: 'api' } as any);
  await app.init(); http = request(app.getHttpServer()) as any; jobs = app.get(JobsService);
  await http.put(`${api}/users/me/profile`).set(auth(U)).send({ fullName: 'Nusrat Jahan' }).expect(200);
  await http.patch(`${api}/users/me`).set(auth(U)).send({ identityMode: 'FIRST_NAME' }).expect(200);
  // the contact also uses ResQ, with a verified phone and a registered phone (push target)
  await http.put(`${api}/users/me/profile`).set(auth(C)).send({ fullName: 'Rafi Ahmed', phone: phoneC }).expect(200);
  await q('SELECT fn_mark_phone_verified($1,$2)', [uidC, phoneC]);
  await http.post(`${api}/users/me/devices`).set(auth(C)).send({ platform: 'ANDROID', pushToken: `ExponentPushToken[d2${stamp}]` }).expect(201);
  await http.put(`${api}/users/me/profile`).set(auth(ADM)).send({ fullName: 'Admin Two' }).expect(200);
  await q(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE code='ADMIN' ON CONFLICT DO NOTHING`, [uidAdmin]);
});
afterAll(async () => { await new Promise((r) => setTimeout(r, 200)); await app.close(); await closePool(); });

describe('SOS reaches the circle (free channels)', () => {
  let sosId: string; let rafiId: string; let momId: string; let circleUrl: string;
  it('setup: two contacts, one of them a ResQ user', async () => {
    rafiId = (await http.post(`${api}/contacts`).set(auth(U)).send({ name: 'Rafi Ahmed', relation: 'Brother', phone: phoneC, role: 'Primary' }).expect(201)).body.data.id;
    momId = (await http.post(`${api}/contacts`).set(auth(U)).send({ name: 'Ayesha Begum', relation: 'Mother', phone: '+8801811000999', role: 'Guardian' }).expect(201)).body.data.id;
  });
  it('SHAKE starts as COUNTDOWN; cancelling logs a false alarm and alerts nobody', async () => {
    const s = (await http.post(`${api}/sos`).set(auth(U)).send({ clientEventId: randomUUID(), trigger: 'SHAKE' }).expect(201)).body.data.sos;
    expect(s.status).toBe('COUNTDOWN'); expect(s.notifications).toHaveLength(0);
    expect((await http.post(`${api}/sos/${s.sosId}/cancel`).set(auth(U)).send({ note: 'false alarm' }).expect(200)).body.data.status).toBe('CANCELLED');
  });
  it('an unattended countdown becomes a real alert (fail-safe job)', async () => {
    const s = (await http.post(`${api}/sos`).set(auth(U)).send({ clientEventId: randomUUID(), trigger: 'SHAKE', triggeredAt: new Date(Date.now() - 60_000).toISOString() }).expect(201)).body.data.sos;
    expect(s.status).toBe('COUNTDOWN');
    await jobs.alertsTick();
    const now = (await http.get(`${api}/sos/${s.sosId}`).set(auth(U)).expect(200)).body.data;
    expect(now.status).toBe('ACTIVE'); expect(now.notifications).toHaveLength(2);
    sosId = s.sosId;
  });
  it('dispatch: the ResQ contact gets a push row (PUSH disabled in tests = FAILED, honestly); the other waits for the phone SMS', async () => {
    const s = (await http.get(`${api}/sos/${sosId}`).set(auth(U))).body.data;
    const rafi = s.notifications.find((n: any) => n.contactId === rafiId); const mom = s.notifications.find((n: any) => n.contactId === momId);
    expect(rafi).toMatchObject({ channel: 'PUSH', deliveryStatus: 'FAILED', providerRef: 'PushDisabled' });
    expect(mom).toMatchObject({ deliveryStatus: 'QUEUED' });
    expect((await q('SELECT count(*)::int n FROM sos_notifications WHERE sos_id=$1 AND dispatched_at IS NULL', [sosId])).rows[0].n).toBe(0);
    expect((await q('SELECT count(*)::int n FROM location_share_links WHERE sos_id=$1 AND contact_id=$2', [sosId, rafiId])).rows[0].n).toBe(1);
  });
  it('circle link: one link + SMS text + recipients for the phone\'s own messaging app', async () => {
    const r = (await http.post(`${api}/sos/${sosId}/circle-link`).set(auth(U)).expect(201)).body.data;
    circleUrl = r.url;
    expect(r.url).toMatch(/^http:\/\/localhost:3000\/s\/[A-Za-z0-9_-]{43}$/);
    expect(r.message).toContain('SOS from Nusrat'); expect(r.message).toContain(r.url); expect(r.message).toContain('999');
    expect(r.recipients.map((x: any) => x.phone).sort()).toEqual([phoneC, '+8801811000999'].sort());
    expect((await http.post(`${api}/sos/${sosId}/circle-link`).set(auth(C))).status).toBe(404);   // not the owner
  });
  it('sms-sent marks the circle rows SENT from the device, only for the owner', async () => {
    expect((await http.post(`${api}/sos/${sosId}/sms-sent`).set(auth(C)).send({ contactIds: [momId] })).status).toBe(404);
    expect((await http.post(`${api}/sos/${sosId}/sms-sent`).set(auth(U)).send({ contactIds: [momId, rafiId] }).expect(200)).body.data.updated).toBe(2);
    const s = (await http.get(`${api}/sos/${sosId}`).set(auth(U))).body.data;
    expect(s.notifications.find((n: any) => n.contactId === momId)).toMatchObject({ deliveryStatus: 'SENT', providerRef: 'device-sms' });
  });
  it('the contact page lists first names for a circle link; "I\'m on my way" acknowledges and tells the user', async () => {
    const token = circleUrl.split('/s/')[1];
    await http.post(`${api}/sos/${sosId}/locations`).set(auth(U)).send({ pings: [{ lat: 23.7466, lng: 90.3747, accuracyM: 8 }, { lat: 23.7468, lng: 90.3749, accuracyM: 8 }] }).expect(201);
    const v = (await http.get(`${api}/share/${token}`).expect(200)).body.data;
    expect(v).toMatchObject({ context: 'SOS', sharerName: 'Nusrat', open: true, canAcknowledge: true });
    expect(v.circle.map((c: any) => c.name).sort()).toEqual(['Ayesha', 'Rafi']);
    expect(v.trail.length).toBe(2);
    const a = (await http.post(`${api}/share/${token}/ack`).send({ contactId: momId }).expect(200)).body.data;
    expect(a).toMatchObject({ acknowledged: true, already: false, contactName: 'Ayesha' });
    expect((await http.post(`${api}/share/${token}/ack`).send({ contactId: momId }).expect(200)).body.data.already).toBe(true);
    const s = (await http.get(`${api}/sos/${sosId}`).set(auth(U))).body.data;
    expect(s.notifications.find((n: any) => n.contactId === momId).responseStatus).toBe('ACKNOWLEDGED');
    expect((await q(`SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND title='Ayesha is on the way'`, [uidU])).rows[0].n).toBe(1);
    expect((await http.post(`${api}/share/${'B'.repeat(43)}/ack`).send({})).status).toBe(404);
    expect((await http.post(`${api}/share/${token}/ack`).send({ contactId: 'not-a-uuid' })).status).toBe(400);
  });
  it('inbox rows are pushed once (pushed_at set)', async () => {
    await jobs.alertsTick();
    expect((await q(`SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND pushed_at IS NULL`, [uidU])).rows[0].n).toBe(0);
  });
  it('trail, resolve, then the wellbeing check-in', async () => {
    expect((await http.get(`${api}/sos/${sosId}/trail`).set(auth(U)).expect(200)).body.data).toHaveLength(2);
    expect((await http.get(`${api}/sos/${sosId}/trail`).set(auth(C)).expect(200)).body.data).toHaveLength(0);
    expect((await http.post(`${api}/sos/${sosId}/checkin`).set(auth(U)).send({ feeling: 'SAFE' })).status).toBe(422);    // still active
    await http.post(`${api}/sos/${sosId}/resolve`).set(auth(U)).send({}).expect(200);
    expect((await http.post(`${api}/sos/${sosId}/checkin`).set(auth(U)).send({ feeling: 'NEED_HELP' }).expect(200)).body.data.wellbeing).toBe('NEED_HELP');
    expect((await http.get(`${api}/sos/${sosId}`).set(auth(U))).body.data.wellbeing).toBe('NEED_HELP');
    expect((await http.post(`${api}/sos/${sosId}/checkin`).set(auth(U)).send({ feeling: 'MAYBE' })).status).toBe(400);
    expect((await http.get(`${api}/share/${circleUrl.split('/s/')[1]}`).expect(200)).body.data).toEqual({ context: 'SOS', ended: true, status: 'RESOLVED' });
  });
});

describe('safer route on the road graph', () => {
  it('returns FASTEST and SAFER with geometry and the disclaimer, stores them, and a journey can use one', async () => {
    const r = (await http.get(`${api}/routes`).set(auth(U)).query({ fromLat: 23.7450, fromLng: 90.3741, toLat: 23.7469, toLng: 90.3760 }).expect(200)).body.data;
    expect(r.routes.map((x: any) => x.kind)).toEqual(['FASTEST', 'SAFER']);
    expect(r.disclaimer).toMatch(/does not guarantee/);
    expect(r.routes[0].coords.length).toBeGreaterThanOrEqual(3);
    expect(r.routes[0].distanceM).toBeGreaterThan(300);
    const id = r.routes[1].id;
    expect((await http.get(`${api}/routes/${id}`).set(auth(U)).expect(200)).body.data.coords.length).toBeGreaterThanOrEqual(3);
    expect((await http.get(`${api}/routes/${id}`).set(auth(C))).status).toBe(404);
    const j = (await http.post(`${api}/journeys`).set(auth(U)).send({ destination: 'Lake gate', routePref: 'SAFER', expectedMinutes: 10, routeOptionId: id, destinationLocation: { lat: 23.7469, lng: 90.3760 } }).expect(201)).body.data;
    expect(j.routeOptionId).toBe(id); expect(j.destinationLocation.lat).toBeCloseTo(23.7469, 4);
    expect((await http.post(`${api}/journeys`).set(auth(C)).send({ destination: 'x place', expectedMinutes: 10, routeOptionId: id })).status).toBe(404);
    await http.post(`${api}/journeys/${j.id}/cancel`).set(auth(U)).expect(200);
  });
  it('far from any imported road: a clear 404 instead of a made-up route', async () => {
    const r = await http.get(`${api}/routes`).set(auth(U)).query({ fromLat: 22.3, fromLng: 91.8, toLat: 22.31, toLng: 91.81 });
    expect(r.status).toBe(404); expect(r.body.code).toBe('ROUTING_UNAVAILABLE');
  });
});

describe('photo upload without storage configured', () => {
  it('explains what is missing (503), and refuses foreign storage keys', async () => {
    const rep = (await http.post(`${api}/reports`).set(auth(U)).send({ clientReportId: randomUUID(), category: 'POOR_LIGHTING', severity: 2, location: { lat: 23.746, lng: 90.375 } }).expect(201)).body.data.report;
    const r = await http.post(`${api}/reports/${rep.reportId}/media/upload-url`).set(auth(U)).send({ mimeType: 'image/jpeg' });
    expect(r.status).toBe(503); expect(r.body.code).toBe('STORAGE_NOT_CONFIGURED');
    expect((await http.post(`${api}/reports/${rep.reportId}/media/upload-url`).set(auth(C)).send({ mimeType: 'image/jpeg' })).status).toBe(404);
    expect((await http.post(`${api}/reports/${rep.reportId}/media`).set(auth(U)).send({ storageKey: 'reports/other/x.jpg', mimeType: 'image/jpeg', sizeBytes: 10, sha256: 'a'.repeat(64) })).status).toBe(400);
  });
});

describe('admin console', () => {
  it('serves the page and the public web config', async () => {
    const p = await http.get('/admin-console').expect(200);
    expect(p.headers['content-type']).toMatch(/text\/html/); expect(p.headers['content-security-policy']).toMatch(/default-src 'none'/);
    expect((await http.get(`${api}/admin-web/config`).expect(200)).body.data).toMatchObject({ configured: true, apiKey: 'web-key-is-public', projectId: 'resq-test' });
  });
  it('permissions come from the database; a normal user gets none and is refused', async () => {
    expect((await http.get(`${api}/admin/me/permissions`).set(auth(U)).expect(200)).body.data.permissions).toEqual([]);
    expect((await http.get(`${api}/admin/places`).set(auth(U))).status).toBe(403);
    expect((await http.get(`${api}/admin/me/permissions`).set(auth(ADM)).expect(200)).body.data.permissions).toEqual(expect.arrayContaining(['place.manage', 'config.manage', 'report.review']));
  });
  it('adds and verifies a help zone with an audit row; the app then finds it', async () => {
    const id = (await http.post(`${api}/admin/places`).set(auth(ADM)).send({ name: `Test Police Box ${stamp}`, category: 'POLICE', lat: 23.8103, lng: 90.4125, phone: '999', verified: false }).expect(201)).body.data.placeId;
    const near = async () => (await http.get(`${api}/places/nearby`).set(auth(U)).query({ lat: 23.8103, lng: 90.4125, radius: 300 })).body.data.map((p: any) => p.id);
    expect(await near()).not.toContain(id);
    await http.put(`${api}/admin/places/${id}`).set(auth(ADM)).send({ name: `Test Police Box ${stamp}`, category: 'POLICE', lat: 23.8103, lng: 90.4125, phone: '999', verified: true }).expect(200);
    expect(await near()).toContain(id);
    expect((await q(`SELECT action FROM audit_logs WHERE entity_type='places' AND entity_id=$1 ORDER BY audit_id`, [String(id)])).rows.map((r) => r.action)).toEqual(['place.create', 'place.update']);
  });
  it('safety weights: must total 100, saving creates a new active version', async () => {
    const w = (await http.get(`${api}/admin/safety/weights`).set(auth(ADM)).expect(200)).body.data;
    const items = w.items.map((i: any) => ({ code: i.code, weight: i.weight }));
    expect((await http.put(`${api}/admin/safety/weights`).set(auth(ADM)).send({ items: items.map((i: any, k: number) => (k ? i : { ...i, weight: i.weight + 1 })) })).status).toBe(422);
    const r = (await http.put(`${api}/admin/safety/weights`).set(auth(ADM)).send({ items }).expect(200)).body.data;
    expect(r.version).toBeGreaterThan(w.config.version);
    expect((await http.put(`${api}/admin/safety/weights`).set(auth(U)).send({ items })).status).toBe(403);
  });
});
