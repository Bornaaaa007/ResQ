import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as admin from 'firebase-admin';
import { AppConfig } from '../config/configuration';
import { AuthUser } from '../common/types';

export class TokenError extends Error {
  constructor(public readonly code: 'AUTH_TOKEN_EXPIRED' | 'AUTH_TOKEN_REVOKED' | 'AUTH_INVALID_TOKEN' | 'AUTH_UNAVAILABLE', message: string) { super(message); }
}

/** Abstract so tests can substitute a verifier. Production uses FirebaseAdminService below. */
export abstract class FirebaseGateway {
  abstract verifyIdToken(token: string): Promise<AuthUser>;
  abstract setAuthenticatedRoleClaim(uid: string): Promise<void>;
  abstract revokeRefreshTokens(uid: string): Promise<void>;
  abstract deleteUser(uid: string): Promise<void>;
  abstract isReady(): boolean;
}

@Injectable()
export class FirebaseAdminService extends FirebaseGateway implements OnModuleInit {
  private readonly log = new Logger('Firebase');
  private app!: admin.app.App;
  private cfg: AppConfig['firebase'];

  constructor(config: ConfigService) { super(); this.cfg = config.getOrThrow<AppConfig>('app').firebase; }

  onModuleInit() {
    try {
      this.app = admin.apps.length ? admin.app() : admin.initializeApp({
        credential: admin.credential.cert({ projectId: this.cfg.projectId, clientEmail: this.cfg.clientEmail, privateKey: this.cfg.privateKey }),
        projectId: this.cfg.projectId,
      });
      this.log.log(`Firebase Admin initialised for project "${this.cfg.projectId}"`);
    } catch (e: any) {
      throw new Error(`Firebase Admin could not be initialised: ${e.message}. Check FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY.`);
    }
  }

  isReady() { return !!this.app; }

  async verifyIdToken(token: string): Promise<AuthUser> {
    let d: admin.auth.DecodedIdToken;
    try { d = await this.app.auth().verifyIdToken(token, this.cfg.checkRevoked); }
    catch (e: any) {
      const c = String(e?.code ?? '');
      if (c === 'auth/id-token-expired') throw new TokenError('AUTH_TOKEN_EXPIRED', 'The sign-in has expired');
      if (c === 'auth/id-token-revoked' || c === 'auth/user-disabled') throw new TokenError('AUTH_TOKEN_REVOKED', 'The session was revoked');
      if (c.startsWith('auth/internal-error') || c === 'app/network-error' || /ECONN|ENOTFOUND|ETIMEDOUT/.test(String(e?.message)))
        throw new TokenError('AUTH_UNAVAILABLE', 'Token verification is temporarily unavailable');
      throw new TokenError('AUTH_INVALID_TOKEN', 'The sign-in is not valid');
    }
    // Defence in depth on top of the SDK: audience and issuer must be OUR project.
    if (d.aud !== this.cfg.projectId || d.iss !== `https://securetoken.google.com/${this.cfg.projectId}` || !d.uid || d.uid !== d.sub)
      throw new TokenError('AUTH_INVALID_TOKEN', 'The sign-in is not valid for this application');
    return { uid: d.uid, email: d.email, emailVerified: !!d.email_verified, phoneNumber: d.phone_number, claims: d as any, exp: d.exp, iat: d.iat };
  }

  /** Supabase `authenticated` role claim (only needed if Firebase tokens are used against the Supabase Data API). */
  async setAuthenticatedRoleClaim(uid: string) {
    const u = await this.app.auth().getUser(uid);
    await this.app.auth().setCustomUserClaims(uid, { ...(u.customClaims ?? {}), role: 'authenticated' });
  }
  async revokeRefreshTokens(uid: string) { await this.app.auth().revokeRefreshTokens(uid); }
  async deleteUser(uid: string) { await this.app.auth().deleteUser(uid); }
}
