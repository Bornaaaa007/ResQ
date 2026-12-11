import { AuthUser } from '../../src/common/types';
import { FirebaseGateway, TokenError } from '../../src/firebase/firebase-admin.service';

/** TEST DOUBLE for Firebase Admin. Tokens are `fake.<base64url(json)>.sig`. It does NOT prove Firebase works —
 *  real verification needs a configured Firebase project (see docs/TEST_REPORT.md). Everything else is real. */
export const makeToken = (p: { uid: string; email?: string; phone?: string; expired?: boolean; revoked?: boolean; role?: string }) =>
  'fake.' + Buffer.from(JSON.stringify(p)).toString('base64url') + '.sig';

export class FakeFirebase extends FirebaseGateway {
  claimsSet: string[] = []; revoked: string[] = []; deleted: string[] = [];
  isReady() { return true; }
  async verifyIdToken(token: string): Promise<AuthUser> {
    const parts = token.split('.');
    if (parts[0] !== 'fake' || parts.length !== 3) throw new TokenError('AUTH_INVALID_TOKEN', 'The sign-in is not valid');
    const p = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    if (p.expired) throw new TokenError('AUTH_TOKEN_EXPIRED', 'The sign-in has expired');
    if (p.revoked || this.revoked.includes(p.uid)) throw new TokenError('AUTH_TOKEN_REVOKED', 'The session was revoked');
    return { uid: p.uid, email: p.email, emailVerified: true, phoneNumber: p.phone, claims: p.role ? { role: p.role } : {}, exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000) };
  }
  async setAuthenticatedRoleClaim(uid: string) { this.claimsSet.push(uid); }
  async revokeRefreshTokens(uid: string) { this.revoked.push(uid); }
  async deleteUser(uid: string) { this.deleted.push(uid); }
}
