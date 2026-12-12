import { PermissionsAndroid, Platform } from 'react-native';
import * as SMS from 'expo-sms';
import * as DirectSms from '../../modules/resq-direct-sms';

/**
 * SMS from the user's own phone and SIM (free for the project, normal SMS rates for the user's plan).
 * Two ways:
 *  - automatic (Android only): ResQ sends the texts itself; Android reports per number whether each was sent.
 *  - composer: opens the messaging app with recipients and text filled in; the user taps Send. Android cannot report
 *    whether it was actually sent, so the app says "text sent from your phone" only after the composer was opened.
 */
export async function composeSms(phones: string[], message: string): Promise<'sent' | 'opened' | 'cancelled' | 'unavailable'> {
  if (!phones.length) return 'cancelled';
  if (!(await SMS.isAvailableAsync())) return 'unavailable';
  const r = await SMS.sendSMSAsync(phones, message);
  return r.result === 'sent' ? 'sent' : r.result === 'cancelled' ? 'cancelled' : 'opened';   // 'unknown' on Android
}

/** Pure: may this phone send the texts by itself? (unit tested) */
export function autoSmsMode(i: { os: string; moduleAvailable: boolean; autoSmsSetting: boolean; permissionGranted: boolean }): 'auto' | 'composer' {
  return i.os === 'android' && i.moduleAvailable && i.autoSmsSetting && i.permissionGranted ? 'auto' : 'composer';
}

export const smsPermissionGranted = async () => {
  if (Platform.OS !== 'android') return false;
  try { return await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.SEND_SMS); } catch { return false; }
};
export type SmsPermissionResult = 'granted' | 'denied' | 'blocked' | 'unsupported';
/**
 * Pure (unit tested). 'blocked' = Android answered never_ask_again: the user ticked "don't ask again", or, very often for
 * apps installed outside Google Play (Android 13+ "restricted settings"), Android refuses SMS without showing a dialog.
 * Only the phone's Settings can change it then.
 */
export function smsPermissionOutcome(r: string | null | undefined): SmsPermissionResult {
  return r === 'granted' ? 'granted' : r === 'never_ask_again' ? 'blocked' : r === 'denied' ? 'denied' : 'unsupported';
}
/** What the app does after asking: turn automatic texts on, explain the phone's Settings, or just fall back. */
export function smsPermissionNext(r: SmsPermissionResult): { autoSms: boolean; showSettingsHelp: boolean } {
  // blocked: keep the user's wish (autoSms on) so it works by itself once they allow it in Settings; texts use the
  // messaging app until then (autoSmsMode needs the permission)
  return { autoSms: r === 'granted' || r === 'blocked', showSettingsHelp: r === 'blocked' };
}
/** Asks Android for SEND_SMS (shown with our own explanation first by the calling screen). */
export async function requestSmsPermission(): Promise<boolean> { return (await requestSmsPermissionResult()) === 'granted'; }
export async function requestSmsPermissionResult(): Promise<SmsPermissionResult> {
  if (Platform.OS !== 'android' || !DirectSms.isAvailable()) return 'unsupported';
  try {
    if (await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.SEND_SMS)) return 'granted';
    const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.SEND_SMS, {
      title: 'Send SOS texts automatically',
      message: 'During an SOS, ResQ can text your trusted circle from your own SIM without you tapping Send. Normal SMS rates of your plan apply. ResQ never sends texts at any other time.',
      buttonPositive: 'Allow', buttonNegative: 'Not now',
    });
    return smsPermissionOutcome(r);
  } catch { return 'blocked'; }
}
export const autoSmsSupported = () => Platform.OS === 'android' && DirectSms.isAvailable();

export type AutoSmsOutcome =
  | { mode: 'auto'; status: 'sent' | 'failed'; results: { phone: string; ok: boolean; error?: string }[] }
  | { mode: 'composer'; status: 'sent' | 'opened' | 'cancelled' | 'unavailable' };

/**
 * Sends automatically when allowed (Android + module + setting on + SEND_SMS granted); otherwise opens the composer.
 * `status: 'sent'` in auto mode = at least one text went out; `results` says which. With `composerFallback`, a fully
 * failed automatic send (no signal, no default SIM...) still opens the composer so the user can try by hand.
 */
export async function sendSmsAuto(phones: string[], message: string, o: { autoSms: boolean; composerFallback?: boolean } ): Promise<AutoSmsOutcome> {
  const mode = autoSmsMode({ os: Platform.OS, moduleAvailable: DirectSms.isAvailable(), autoSmsSetting: o.autoSms, permissionGranted: await smsPermissionGranted() });
  if (mode === 'auto' && phones.length) {
    try {
      const results = await DirectSms.sendSms(phones, message);
      if (results.some((r) => r.ok)) return { mode: 'auto', status: 'sent', results };
      if (!o.composerFallback) return { mode: 'auto', status: 'failed', results };
    } catch (e: any) {
      if (!o.composerFallback) return { mode: 'auto', status: 'failed', results: phones.map((phone) => ({ phone, ok: false, error: e?.message ?? 'failed' })) };
    }
  }
  if (o.composerFallback === false) return { mode: 'composer', status: 'unavailable' };
  return { mode: 'composer', status: await composeSms(phones, message) };
}
