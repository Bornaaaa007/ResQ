/**
 * The ONLY file that talks to Firebase. Uses React Native Firebase (native SDK, modular API), which is what makes
 * real phone OTP, persistent sessions and Google sign-in possible on a device. Requires a development build, not Expo Go.
 */
import {
  getAuth, onAuthStateChanged, onIdTokenChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, sendPasswordResetEmail,
  signOut as fbSignOut, signInWithCredential, linkWithCredential, getIdToken, updateProfile, reload, verifyPhoneNumber,
  GoogleAuthProvider, PhoneAuthProvider, type User,
} from '@react-native-firebase/auth';
import { env, googleConfigured } from '../config/env';

export type FbUser = User;
const auth = () => getAuth();

export const watchAuth = (cb: (u: FbUser | null) => void, onError: (e: unknown) => void) => onAuthStateChanged(auth(), cb, onError);
export const watchToken = (cb: (u: FbUser | null) => void) => onIdTokenChanged(auth(), cb);
export const currentUser = () => auth().currentUser;

export async function idToken(force = false): Promise<string | null> {
  const u = auth().currentUser;
  return u ? getIdToken(u, force) : null;
}

export async function signUpWithEmail(email: string, password: string, displayName: string) {
  const cred = await createUserWithEmailAndPassword(auth(), email.trim(), password);
  try { await updateProfile(cred.user, { displayName: displayName.trim() }); } catch { /* cosmetic */ }
  return cred.user;
}
export async function signInWithEmail(email: string, password: string) {
  return (await signInWithEmailAndPassword(auth(), email.trim(), password)).user;
}
/** Real Firebase password-reset email. */
export const sendReset = (email: string) => sendPasswordResetEmail(auth(), email.trim());
export const signOutFirebase = () => fbSignOut(auth());

/** Phone verification = SMS code sent by Firebase, then LINKED to the signed-in account (no arbitrary code is ever accepted). */
export function startPhoneVerification(e164: string, forceResend = false): Promise<string> {
  return new Promise((resolve, reject) => {
    // verifyPhoneNumber resolves with the snapshot once the SMS was sent
    verifyPhoneNumber(auth(), e164, forceResend)
      .then((snap) => (snap.verificationId ? resolve(snap.verificationId) : reject({ code: 'auth/internal-error' })))
      .catch(reject);
  });
}
export async function confirmPhoneCode(verificationId: string, code: string) {
  const u = auth().currentUser;
  if (!u) throw { code: 'auth/user-not-found' };
  await linkWithCredential(u, PhoneAuthProvider.credential(verificationId, code));
  await reload(u);
  await getIdToken(u, true);            // refresh so the ID token now carries phone_number for the server
}

export async function signInWithGoogle() {
  if (!googleConfigured()) throw { code: 'GOOGLE_NOT_CONFIGURED' };
  const { GoogleSignin, isSuccessResponse } = require('@react-native-google-signin/google-signin') as typeof import('@react-native-google-signin/google-signin');
  GoogleSignin.configure({ webClientId: env.googleWebClientId });
  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  const res = await GoogleSignin.signIn();
  if (!isSuccessResponse(res)) throw { code: 'GOOGLE_CANCELLED' };
  const token = res.data.idToken;
  if (!token) throw { code: 'auth/internal-error' };
  return (await signInWithCredential(auth(), GoogleAuthProvider.credential(token))).user;
}
