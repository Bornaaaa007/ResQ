/* Day 3 e2e: contact invites over HTTP (needs the local test Postgres, like the other e2e specs). */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { FakeFirebase, makeToken } from '../helpers/fake-firebase';
import { closePool } from '../helpers/db';

process.env.NODE_ENV = 'test';
process.env.PUBLIC_BASE_URL = 'http://localhost:3000';
process.env.FIREBASE_PROJECT_ID = 'resq-test'; process.env.FIREBASE_CLIENT_EMAIL = 'x@resq-test.iam.gserviceaccount.com'; process.env.FIREBASE_PRIVATE_KEY = 'unused-in-tests';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/resq_test';
process.env.DATABASE_SSL = 'false'; process.env.ENABLE_SCHEDULER = 'false'; process.env.PUSH_ENABLED = 'false'; process.env.THROTTLE_LIMIT = '100000';

let app: INestApplication; let http: any;
const stamp = Date.now();
const uidA = 'd3_inviter_' + stamp, uidB = 'd3_invitee_' + stamp, uidX = 'd3_other_' + stamp;
const A = makeToken({ uid: uidA, email: `${uidA}@example.test` }), B = makeToken({ uid: uidB, email: `${uidB}@example.test` }), X = makeToken({ uid: uidX, email: `${uidX}@example.test` });
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const api = '/api/v1';
const phoneB = '+88018' + String(stamp).slice(-8);

beforeAll(async () => {
  const { AppModule } = await import('../../src/app.module');
  const { configureApp } = await import('../../src/main');
  const { FirebaseGateway } = await import('../../src/firebase/firebase-admin.service');
  const mod = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FirebaseGateway).useValue(new FakeFirebase()).compile();
  app = mod.createNestApplication();
  configureApp(app, { corsOrigins: [], apiPrefix: 'api' } as any);
  await app.init(); http = request(app.getHttpServer()) as any;
  await http.put(`${api}/users/me/profile`).set(auth(A)).send({ fullName: 'Nusrat Jahan' }).expect(200);
  await http.put(`${api}/users/me/profile`).set(auth(B)).send({ fullName: 'Rafi Ahmed' }).expect(200);        // email sign-up, no phone yet
  await http.put(`${api}/users/me/profile`).set(auth(X)).send({ fullName: 'Someone Else' }).expect(200);
});
afterAll(async () => { await app.close(); await closePool(); });

describe('contact invite: free phone verification', () => {
  let contactId: string; let token: string; let url: string;
  it('owner creates an invite: URL + SMS text; nobody else can', async () => {
    contactId = (await http.post(`${api}/contacts`).set(auth(A)).send({ name: 'Rafi Ahmed', relation: 'Brother', phone: phoneB }).expect(201)).body.data.id;
    const r = (await http.post(`${api}/contacts/${contactId}/invite`).set(auth(A)).expect(201)).body.data;
    url = r.url; token = r.token;
    expect(url).toMatch(/^http:\/\/localhost:3000\/i\/[A-Za-z0-9_-]{43}$/);
    expect(r.message).toBe(`Nusrat added you as a trusted contact on ResQ, a safety app. Accept here: ${url}`);
    expect((await http.post(`${api}/contacts/${contactId}/invite`).set(auth(X))).status).toBe(404);
    const list = (await http.get(`${api}/contacts`).set(auth(A)).expect(200)).body.data;
    expect(list.find((c: any) => c.id === contactId).invite).toBe('SENT');
  });
  it('public page + view: HTML with CSP; only the first name', async () => {
    const page = await http.get(`/i/${token}`).expect(200);
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    expect(page.text).toContain('resq://invite/');
    expect((await http.get(`${api}/invites/${token}`).expect(200)).body.data).toEqual({ inviterFirstName: 'Nusrat', expiresAt: expect.any(String) });
    expect((await http.get(`${api}/invites/${'x'.repeat(43)}`)).status).toBe(404);
    expect((await http.get(`${api}/invites/short`)).status).toBe(404);
  });
  it('invitee accepts: phone verified via INVITE_SMS, contact ACCEPTED; single use', async () => {
    expect((await http.post(`${api}/invites/accept`).set(auth(A)).send({ token })).status).toBe(403);     // self
    const r = (await http.post(`${api}/invites/accept`).set(auth(B)).send({ token }).expect(200)).body.data;
    expect(r).toMatchObject({ contactId, inviterFirstName: 'Nusrat', phone: phoneB });
    const me = (await http.get(`${api}/users/me`).set(auth(B)).expect(200)).body.data.profile;
    expect(me).toMatchObject({ phone: phoneB, phoneVerified: true, phoneVerifiedVia: 'INVITE_SMS' });
    const c = (await http.get(`${api}/contacts`).set(auth(A))).body.data.find((x: any) => x.id === contactId);
    expect(c).toMatchObject({ invite: 'ACCEPTED', verified: true, consentStatus: 'ACCEPTED' });
    expect((await http.post(`${api}/invites/accept`).set(auth(X)).send({ token })).status).toBe(404);
    expect((await http.post(`${api}/contacts/${contactId}/invite`).set(auth(A))).status).toBe(409);       // already on ResQ
  });
  it('rejects malformed tokens and anonymous accepts', async () => {
    expect((await http.post(`${api}/invites/accept`).set(auth(B)).send({ token: 'bad' })).status).toBe(400);
    expect((await http.post(`${api}/invites/accept`).send({ token })).status).toBe(401);
  });
});
