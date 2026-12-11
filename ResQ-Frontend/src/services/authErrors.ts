/** Maps Firebase / network errors to short, human sentences. Pure, unit tested. */
export type AuthErrorInfo = { code: string; message: string; field?: 'email' | 'password' | 'phone' | 'code' };

export function mapAuthError(e: unknown): AuthErrorInfo {
  const code = String((e as any)?.code ?? '');
  const map: Record<string, AuthErrorInfo> = {
    'auth/email-already-in-use': { code, field: 'email', message: 'An account with this email already exists. Try logging in instead.' },
    'auth/invalid-email': { code, field: 'email', message: 'That email address does not look right.' },
    'auth/weak-password': { code, field: 'password', message: 'Choose a stronger password.' },
    'auth/password-does-not-meet-requirements': { code, field: 'password', message: 'Choose a stronger password.' },
    'auth/user-not-found': { code, field: 'email', message: 'Email or password is incorrect.' },
    'auth/wrong-password': { code, field: 'password', message: 'Email or password is incorrect.' },
    'auth/invalid-credential': { code, field: 'password', message: 'Email or password is incorrect.' },
    'auth/invalid-login-credentials': { code, field: 'password', message: 'Email or password is incorrect.' },
    'auth/user-disabled': { code, message: 'This account has been disabled. Contact support.' },
    'auth/too-many-requests': { code, message: 'Too many attempts. Please wait a few minutes and try again.' },
    'auth/network-request-failed': { code, message: 'No internet connection. Check your network and try again.' },
    'auth/invalid-phone-number': { code, field: 'phone', message: 'That phone number is not valid.' },
    'auth/invalid-verification-code': { code, field: 'code', message: 'That code is not correct. Check the SMS and try again.' },
    'auth/code-expired': { code, field: 'code', message: 'That code has expired. Request a new one.' },
    'auth/session-expired': { code, field: 'code', message: 'That code has expired. Request a new one.' },
    'auth/billing-not-enabled': { code, message: 'Phone codes need Firebase’s paid plan, which this project does not use. Tap “Verify later”: everything else in ResQ works without it.' },
    'auth/quota-exceeded': { code, message: 'SMS limit reached for now. Please try again later.' },
    'auth/credential-already-in-use': { code, field: 'phone', message: 'This phone number is already linked to another account.' },
    'auth/provider-already-linked': { code, field: 'phone', message: 'A phone number is already verified on this account.' },
    'auth/requires-recent-login': { code, message: 'For your security, please log in again.' },
    'auth/operation-not-allowed': { code, message: 'This sign-in method is not enabled yet in the Firebase console.' },
    'auth/app-not-authorized': { code, message: 'This build is not authorised for Firebase. Check the SHA-1 / bundle id in the Firebase console.' },
    'auth/missing-client-identifier': { code, message: 'Phone verification could not start on this device. Use a development build with Google Play services.' },
    'auth/internal-error': { code, message: 'Something went wrong with sign-in. Please try again.' },
    'GOOGLE_NOT_CONFIGURED': { code, message: 'Google sign-in is not set up in this build yet.' },
    'GOOGLE_CANCELLED': { code, message: '' },
  };
  // Spark plan: Firebase often reports this as auth/internal-error with BILLING_NOT_ENABLED in the message
  if (/BILLING_NOT_ENABLED/i.test(String((e as any)?.message))) return { ...map['auth/billing-not-enabled'], code: 'auth/billing-not-enabled' };
  if (map[code]) return map[code];
  if (/network/i.test(String((e as any)?.message))) return { code: 'auth/network-request-failed', message: map['auth/network-request-failed'].message };
  return { code: code || 'unknown', message: 'Something went wrong. Please try again.' };
}
