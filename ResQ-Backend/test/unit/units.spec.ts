import { HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { envSchema } from '../../src/config/configuration';
import { toHttpException } from '../../src/database/db-errors';
import { mapRelation, toContact } from '../../src/contacts/contacts.service';
import { FirebaseAuthGuard } from '../../src/common/guards/firebase-auth.guard';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { EnvelopeInterceptor } from '../../src/common/interceptors/envelope.interceptor';
import { hashToken, TOKEN_RE } from '../../src/emergency/emergency.service';
import { FakeFirebase, makeToken } from '../helpers/fake-firebase';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { StartSosDto } from '../../src/emergency/emergency.dto';
import { SubmitReportDto } from '../../src/reports/reports.dto';
import { RegisterProfileDto } from '../../src/users/users.dto';
import { of, lastValueFrom } from 'rxjs';

const goodEnv = { PUBLIC_BASE_URL: 'https://api.example.com', FIREBASE_PROJECT_ID: 'p', FIREBASE_CLIENT_EMAIL: 'a@p.iam.gserviceaccount.com', FIREBASE_PRIVATE_KEY: 'k', DATABASE_URL: 'postgresql://u:p@h:5432/db' };

describe('environment validation', () => {
  it('accepts a complete configuration and applies defaults', () => {
    const { error, value } = envSchema.validate(goodEnv);
    expect(error).toBeUndefined(); expect(value.PORT).toBe(3000); expect(value.FIREBASE_CHECK_REVOKED).toBe(true); expect(value.DATABASE_SSL).toBe(true);
  });
  it.each(['PUBLIC_BASE_URL', 'FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY', 'DATABASE_URL'])('fails clearly when %s is missing', (k) => {
    const env: any = { ...goodEnv }; delete env[k];
    const { error } = envSchema.validate(env, { abortEarly: false });
    expect(error?.message).toContain(k);
  });
  it('rejects malformed values', () => {
    expect(envSchema.validate({ ...goodEnv, DATABASE_URL: 'mysql://x' }).error).toBeDefined();
    expect(envSchema.validate({ ...goodEnv, PORT: 99999 }).error).toBeDefined();
    expect(envSchema.validate({ ...goodEnv, FIREBASE_CLIENT_EMAIL: 'nope' }).error).toBeDefined();
  });
});

describe('FirebaseAuthGuard', () => {
  const ctx = (headers: any, isPublic = false) => ({ getHandler: () => ({}), getClass: () => ({}), switchToHttp: () => ({ getRequest: () => ({ headers }) }), _public: isPublic } as any);
  const mk = (isPublic = false) => { const r = new Reflector(); jest.spyOn(r, 'getAllAndOverride').mockReturnValue(isPublic); return new FirebaseAuthGuard(r, new FakeFirebase()); };
  it('lets public routes through without a token', async () => { expect(await mk(true).canActivate(ctx({}))).toBe(true); });
  it('rejects missing / non-bearer headers', async () => {
    await expect(mk().canActivate(ctx({}))).rejects.toMatchObject({ response: { code: 'AUTH_MISSING_TOKEN' } });
    await expect(mk().canActivate(ctx({ authorization: 'Basic abc' }))).rejects.toBeInstanceOf(HttpException);
  });
  it('attaches the verified user, ignoring anything else in the request', async () => {
    const req: any = { headers: { authorization: `Bearer ${makeToken({ uid: 'u1', email: 'a@b.co' })}` }, body: { uid: 'attacker' } };
    const c: any = { getHandler: () => ({}), getClass: () => ({}), switchToHttp: () => ({ getRequest: () => req }) };
    expect(await mk().canActivate(c)).toBe(true); expect(req.user.uid).toBe('u1');
  });
  it('maps expired / revoked tokens to 401 with a code', async () => {
    const run = (t: string) => mk().canActivate(ctx({ authorization: `Bearer ${t}` }));
    await expect(run(makeToken({ uid: 'x', expired: true }))).rejects.toMatchObject({ status: 401, response: { code: 'AUTH_TOKEN_EXPIRED' } });
    await expect(run(makeToken({ uid: 'x', revoked: true }))).rejects.toMatchObject({ status: 401, response: { code: 'AUTH_TOKEN_REVOKED' } });
  });
});

describe('database error mapping', () => {
  it.each([
    ['RESQ_SOS_ALREADY_ACTIVE: open', 409, 'SOS_ALREADY_ACTIVE'], ['RESQ_NOT_FOUND: x', 404, 'NOT_FOUND'], ['RESQ_FORBIDDEN: no', 403, 'FORBIDDEN'],
    ['RESQ_INVALID_COORDINATES: bad', 422, 'INVALID_COORDINATES'], ['RESQ_RATE_LIMIT: slow', 429, 'RATE_LIMIT'], ['RESQ_UNAUTHENTICATED: no', 401, 'UNAUTHENTICATED'],
  ])('%s -> %i', (message, status, code) => { const e = toHttpException({ message }) as HttpException; expect(e.getStatus()).toBe(status); expect((e.getResponse() as any).code).toBe(code); });
  it('maps SQLSTATEs', () => {
    expect((toHttpException({ code: '42501', message: 'x' }) as HttpException).getStatus()).toBe(403);
    expect((toHttpException({ code: '23505', constraint: 'ux_sos_one_open_per_user', message: 'x' }) as HttpException).getStatus()).toBe(409);
    expect((toHttpException({ code: '23514', message: 'x' }) as HttpException).getStatus()).toBe(422);
  });
  it('leaves unknown errors untouched (they become a generic 500)', () => { expect(toHttpException(new Error('boom'))).not.toBeInstanceOf(HttpException); });
});

describe('exception filter & envelope', () => {
  const run = (e: unknown) => { let out: any; let st = 0; const res: any = { status: (s: number) => { st = s; return { json: (b: any) => { out = b; } }; } };
    new AllExceptionsFilter().catch(e, { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ method: 'GET', url: '/x', requestId: 'r1' }) }) } as any); return { st, out }; };
  it('uses one error shape and never leaks internals on 500', () => {
    const a = run(new Error('password=secret at db.js:12')); expect(a.st).toBe(500); expect(a.out.message).toBe('Something went wrong on our side'); expect(JSON.stringify(a.out)).not.toContain('secret');
    const b = run(new HttpException({ code: 'X', message: 'm' }, 418)); expect(b.out).toMatchObject({ statusCode: 418, code: 'X', requestId: 'r1' });
    const c = run(new HttpException({ message: ['a must be a string'], error: 'Bad Request' }, 400)); expect(c.out).toMatchObject({ code: 'VALIDATION_FAILED', details: ['a must be a string'] });
  });
  it('wraps objects in { data } and passes strings / empty through', async () => {
    const i = new EnvelopeInterceptor(); const w = (v: unknown) => lastValueFrom(i.intercept({} as any, { handle: () => of(v) } as any));
    expect(await w({ a: 1 })).toEqual({ data: { a: 1 } }); expect(await w('<html/>')).toBe('<html/>'); expect(await w(undefined)).toBeUndefined();
  });
});

describe('contacts mapping', () => {
  it.each([['Father', 'PARENT'], ['Mom', 'PARENT'], ['Sister', 'SIBLING'], ['Best friend', 'FRIEND'], ['Roommate', 'ROOMMATE'], ['Husband', 'SPOUSE'], ['Uncle', 'RELATIVE'], ['Colleague', 'OTHER'], ['', 'OTHER']])('%s -> %s', (l, c) => expect(mapRelation(l)).toBe(c));
  it('exposes verified only when consent is ACCEPTED', () => {
    const row = { contact_id: 'i', contact_name: 'N', phone: '+8801', relation_label: 'Mother', relation_name: 'Parent', circle_role: 'Primary', priority: 1, notify_sms: true, can_view_live_location: true, consent_status: 'PENDING', created_at: 'x' };
    expect(toContact(row).verified).toBe(false); expect(toContact({ ...row, consent_status: 'ACCEPTED' }).verified).toBe(true); expect(toContact(row).relation).toBe('Mother');
  });
});

describe('share tokens', () => {
  it('hash is SHA-256 hex and token pattern is strict', () => {
    expect(hashToken('a')).toMatch(/^[0-9a-f]{64}$/); expect(TOKEN_RE.test('A'.repeat(43))).toBe(true);
    for (const bad of ['', 'x', 'A'.repeat(42), 'A'.repeat(44), '../etc/passwd'.padEnd(43, 'a'), 'A'.repeat(42) + '!']) expect(TOKEN_RE.test(bad)).toBe(false);
  });
});

describe('DTO validation', () => {
  const errs = async (cls: any, o: object) => (await validate(plainToInstance(cls, o) as object, { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property);
  it('StartSosDto', async () => {
    expect(await errs(StartSosDto, { clientEventId: '8c4f2a4c-1b1d-4b6c-9d55-4f3e2a1b0c9d', trigger: 'BUTTON' })).toEqual([]);
    expect(await errs(StartSosDto, { clientEventId: 'nope', trigger: 'KICK', location: { lat: 123, lng: 0 } })).toEqual(expect.arrayContaining(['clientEventId', 'trigger']));
    expect(await errs(StartSosDto, { clientEventId: '8c4f2a4c-1b1d-4b6c-9d55-4f3e2a1b0c9d', trigger: 'BUTTON', userId: 'x' })).toContain('userId');
  });
  it('SubmitReportDto', async () => {
    const ok = { clientReportId: '8c4f2a4c-1b1d-4b6c-9d55-4f3e2a1b0c9d', category: 'THEFT', severity: 3 };
    expect(await errs(SubmitReportDto, ok)).toEqual([]);
    expect(await errs(SubmitReportDto, { ...ok, severity: 6 })).toContain('severity');
    expect(await errs(SubmitReportDto, { ...ok, category: 'drop table' })).toContain('category');
    expect(await errs(SubmitReportDto, { ...ok, description: 'x'.repeat(2001) })).toContain('description');
  });
  it('RegisterProfileDto requires E.164 phones', async () => {
    expect(await errs(RegisterProfileDto, { fullName: 'Aisha Rahman', phone: '+8801712345678' })).toEqual([]);
    for (const p of ['01712345678', '+0123456789', '+88 017', 'abc']) expect(await errs(RegisterProfileDto, { fullName: 'Aisha Rahman', phone: p })).toContain('phone');
    expect(await errs(RegisterProfileDto, { fullName: 'A' })).toContain('fullName');
  });
});
