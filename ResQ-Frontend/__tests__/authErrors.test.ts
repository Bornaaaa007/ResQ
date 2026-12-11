import { mapAuthError } from '../src/services/authErrors';

describe('Firebase error mapping', () => {
  it.each([
    ['auth/email-already-in-use', 'email', /already exists/], ['auth/invalid-credential', 'password', /incorrect/], ['auth/wrong-password', 'password', /incorrect/],
    ['auth/user-not-found', 'email', /incorrect/], ['auth/weak-password', 'password', /stronger/], ['auth/invalid-verification-code', 'code', /not correct/],
    ['auth/code-expired', 'code', /expired/], ['auth/too-many-requests', undefined, /Too many/], ['auth/network-request-failed', undefined, /No internet/],
    ['auth/credential-already-in-use', 'phone', /another account/], ['GOOGLE_NOT_CONFIGURED', undefined, /not set up/],
  ])('%s', (code, field, msg) => { const r = mapAuthError({ code }); expect(r.field).toBe(field); expect(r.message).toMatch(msg); });
  it('does not reveal whether an email exists on login (user-not-found == wrong password wording)', () => {
    expect(mapAuthError({ code: 'auth/user-not-found' }).message).toBe(mapAuthError({ code: 'auth/wrong-password' }).message);
  });
  it('falls back safely and detects network text', () => {
    expect(mapAuthError(new Error('boom')).message).toBe('Something went wrong. Please try again.');
    expect(mapAuthError(new Error('Network request failed')).code).toBe('auth/network-request-failed');
    expect(mapAuthError(undefined).message).toBeTruthy();
  });
});
