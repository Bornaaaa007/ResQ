import { requireOptionalNativeModule } from 'expo-modules-core';

export type DirectSmsResult = { phone: string; ok: boolean; error?: string };

type Native = { isAvailable(): boolean; sendSms(phones: string[], message: string): Promise<DirectSmsResult[]> };

/** null on iOS (Apple does not allow apps to send SMS by themselves), in Expo Go and in unit tests. */
const native = requireOptionalNativeModule<Native>('ResqDirectSms');

/** true when this build can send SMS by itself (Android with a SIM that can send texts). */
export function isAvailable(): boolean {
  try { return !!native && native.isAvailable(); } catch { return false; }
}

/**
 * Sends `message` to every number from the phone's own SIM (normal SMS rates of the user's plan, nothing for the project).
 * Resolves with one result per number: ok = Android reported the text as sent (not necessarily delivered).
 * Needs the SEND_SMS permission; rejects with E_PERMISSION without it.
 */
export async function sendSms(phones: string[], message: string): Promise<DirectSmsResult[]> {
  if (!native) throw Object.assign(new Error('Automatic SMS is not available on this phone.'), { code: 'E_UNAVAILABLE' });
  return native.sendSms(phones, message);
}
