import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/api';
import { ApiError, configureHttp } from '../services/http';
import { apiConfigured } from '../config/env';
import * as fb from '../services/firebase';
import { mapAuthError } from '../services/authErrors';
import { toE164BD } from '../services/mappers';
import { UserProfile } from '../types';

/**
 *  initializing : waiting for Firebase to restore the persisted session (a few ms)
 *  signedOut    : no Firebase user                         -> Splash / Carousel / Welcome / Login / CreateAccount
 *  onboarding   : signed in, setup not finished           -> Otp / ProfileSetup / SetupContacts / Permissions / MotionTest
 *  ready        : signed in, profile complete              -> the app
 *  error        : signed in but the backend/Firebase is not reachable (retry offered, session is kept)
 *  fatal        : Firebase could not be initialised in this build
 */
export type AuthStatus = 'initializing' | 'signedOut' | 'onboarding' | 'ready' | 'error' | 'fatal';

type Ctx = {
  status: AuthStatus;
  uid: string | null;
  profile: UserProfile | null;
  email: string | null;
  errorMessage: string | null;
  notice: string | null;                      // e.g. "Your session has ended"
  clearNotice: () => void;
  needsPhoneVerification: boolean;
  signUp(i: { name: string; phone: string; email: string; password: string }): Promise<void>;
  signIn(email: string, password: string): Promise<void>;
  signInWithGoogle(): Promise<void>;
  resetPassword(email: string): Promise<void>;
  sendPhoneCode(forceResend?: boolean): Promise<void>;
  confirmPhoneCode(code: string): Promise<void>;
  updateProfile(patch: { fullName?: string; identityMode?: 'FIRST_NAME' | 'ANONYMOUS' }): Promise<void>;
  finishOnboarding(): Promise<void>;
  refresh(): Promise<void>;
  retry(): void;
  signOut(): Promise<void>;
  deleteAccount(): Promise<void>;
};
const AuthCtx = createContext<Ctx | null>(null);

/** Thrown with a user-facing message; screens show `.message` (and `.field` to highlight an input). */
export class AuthFailure extends Error { constructor(message: string, public field?: string, public code?: string) { super(message); } }
const fail = (e: unknown): never => {
  if (e instanceof ApiError) throw new AuthFailure(e.isNetwork || e.code === 'CONFIG' ? e.message : e.status === 409 && e.code === 'PHONE_TAKEN' ? 'This phone number is already verified on another account.' : e.message, undefined, e.code);
  if (e instanceof AuthFailure) throw e;
  const m = mapAuthError(e); throw new AuthFailure(m.message, m.field, m.code);
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('initializing');
  const [fbUser, setFbUser] = useState<fb.FbUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [needsPhone, setNeedsPhone] = useState(false);
  const suppress = useRef(false);               // true while signUp() runs its own registration
  const verificationId = useRef<string | null>(null);
  const bootGen = useRef(0);

  /** Loads (or creates) the application profile for the signed-in Firebase user and picks the navigator group. */
  const bootstrap = useCallback(async (u: fb.FbUser) => {
    const gen = ++bootGen.current;
    try {
      if (!apiConfigured()) throw new ApiError(0, 'CONFIG', 'ResQ has no server address configured (EXPO_PUBLIC_API_URL is not set).');
      let me = await api.me();
      if (!me.registered) {                     // first sign-in (e.g. Google) or interrupted registration
        await api.registerProfile({ fullName: u.displayName || (u.email ? u.email.split('@')[0] : 'ResQ user') });
        await fb.idToken(true);                 // pick up the role claim set by the server
        me = await api.me();
      }
      if (gen !== bootGen.current || !me.registered) return;
      api.openSession().catch(() => undefined);
      setProfile(me.profile);
      setNeedsPhone(!!me.profile.phone && !me.profile.phoneVerified);
      setErrorMessage(null);
      setStatus(me.onboardingCompleted ? 'ready' : 'onboarding');
    } catch (e: any) {
      if (gen !== bootGen.current) return;
      setErrorMessage(e instanceof ApiError ? e.message : 'Could not load your account. Please try again.');
      setStatus('error');
    }
  }, []);

  const signOutNow = useCallback(async (message?: string) => {
    bootGen.current++;
    try { await Promise.race([api.closeSession(), new Promise((r) => setTimeout(r, 3000))]); } catch { /* offline logout still signs out locally */ }
    try { await fb.signOutFirebase(); } catch { /* already signed out */ }
    setProfile(null); setFbUser(null); setNeedsPhone(false); setStatus('signedOut');
    if (message) setNotice(message);
  }, []);

  useEffect(() => {
    configureHttp({
      getToken: (force) => fb.idToken(force),
      onSessionExpired: () => { signOutNow('Your session has ended. Please log in again.'); },
    });
  }, [signOutNow]);

  useEffect(() => {
    let unsub = () => {};
    try {
      unsub = fb.watchAuth((u) => {
        setFbUser(u);
        if (!u) { setProfile(null); setStatus('signedOut'); return; }
        if (suppress.current) return;
        bootstrap(u);
      }, (e) => { setErrorMessage(mapAuthError(e).message); setStatus('fatal'); });
    } catch (e: any) {
      setErrorMessage('Firebase is not available in this build. Install a development build (not Expo Go) with the Firebase config files.');
      setStatus('fatal');
    }
    return () => unsub();
  }, [bootstrap]);

  const value = useMemo<Ctx>(() => ({
    status, uid: fbUser?.uid ?? null, profile, email: fbUser?.email ?? null, errorMessage, notice, clearNotice: () => setNotice(null), needsPhoneVerification: needsPhone,

    async signUp({ name, phone, email, password }) {
      const e164 = toE164BD(phone); if (!e164) throw new AuthFailure('Enter a valid Bangladeshi mobile number.', 'phone');
      suppress.current = true;
      try {
        const u = await fb.signUpWithEmail(email, password, name);
        try { await api.registerProfile({ fullName: name.trim(), phone: e164 }); await fb.idToken(true); }
        catch (e) { /* Firebase account exists; registration is retried by bootstrap() on next launch / retry */ suppress.current = false; await bootstrap(u); throw e; }
        suppress.current = false; await bootstrap(u);
      } catch (e) { suppress.current = false; fail(e); }
    },
    async signIn(email, password) { try { await fb.signInWithEmail(email, password); } catch (e) { fail(e); } },
    async signInWithGoogle() { try { await fb.signInWithGoogle(); } catch (e) { if ((e as any)?.code === 'GOOGLE_CANCELLED') return; fail(e); } },
    async resetPassword(email) { try { await fb.sendReset(email); } catch (e) { fail(e); } },

    async sendPhoneCode(force = false) {
      const p = profile?.phone; if (!p) throw new AuthFailure('Add a phone number first.', 'phone');
      try { verificationId.current = await fb.startPhoneVerification(p, force); } catch (e) { fail(e); }
    },
    async confirmPhoneCode(code) {
      if (!verificationId.current) throw new AuthFailure('Request a new code first.', 'code');
      try {
        await fb.confirmPhoneCode(verificationId.current, code);
        await api.syncVerification();
        const me = await api.me(); if (me.registered) { setProfile(me.profile); setNeedsPhone(!me.profile.phoneVerified); }
        verificationId.current = null;
      } catch (e) { fail(e); }
    },

    async updateProfile(patch) { try { await api.updateProfile(patch); const me = await api.me(); if (me.registered) setProfile(me.profile); } catch (e) { fail(e); } },
    async finishOnboarding() { try { await api.updateProfile({ onboardingCompleted: true }); setStatus('ready'); } catch (e) { fail(e); } },
    async refresh() { if (fbUser) await bootstrap(fbUser); },
    retry() { if (fbUser) { setStatus('initializing'); bootstrap(fbUser); } else setStatus('signedOut'); },
    signOut: () => signOutNow(),
    async deleteAccount() { try { await api.deleteAccount(); } catch (e) { fail(e); } await signOutNow(); },
  }), [status, fbUser, profile, errorMessage, notice, needsPhone, bootstrap, signOutNow]);

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth() {
  const v = useContext(AuthCtx);
  if (!v) throw new Error('useAuth must be used inside AuthProvider');
  return v;
}
