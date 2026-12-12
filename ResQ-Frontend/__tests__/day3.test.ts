/* Day 3: automatic SOS texts, the "send once" guard, missed check-in escalation and protection mode decisions. */
const rn = { Platform: { OS: 'android' }, PermissionsAndroid: { check: jest.fn(), request: jest.fn(), PERMISSIONS: { SEND_SMS: 'android.permission.SEND_SMS' }, RESULTS: { GRANTED: 'granted' } } };
jest.mock('react-native', () => rn);
const expoSms = { isAvailableAsync: jest.fn(async () => true), sendSMSAsync: jest.fn(async () => ({ result: 'unknown' })) };
jest.mock('expo-sms', () => expoSms);
const direct = { isAvailable: jest.fn(() => true), sendSms: jest.fn() };
jest.mock('../modules/resq-direct-sms', () => direct);
const store = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async (k: string) => store.get(k) ?? null),
  setItem: jest.fn(async (k: string, v: string) => { store.set(k, v); }),
  removeItem: jest.fn(async (k: string) => { store.delete(k); }),
}));
const api = { circleLink: jest.fn(), smsSent: jest.fn(async () => ({ updated: 1 })) };
jest.mock('../src/services/api', () => ({ api }));

import { autoSmsMode, sendSmsAuto } from '../src/services/sms';
import { escalationSosToText, protectionWanted, sentContactIds, textDue, MAX_AUTO_ATTEMPTS } from '../src/services/protectionLogic';
import { textSosCircle, loadSosText } from '../src/services/sosTexts';
import { mapAuthError } from '../src/services/authErrors';

beforeEach(() => {
  jest.clearAllMocks(); store.clear(); rn.Platform.OS = 'android';
  direct.isAvailable.mockReturnValue(true);
  rn.PermissionsAndroid.check.mockResolvedValue(true);
  api.circleLink.mockResolvedValue({ url: 'https://x/s/t', expiresAt: '', message: 'SOS from Asha', recipients: [{ contactId: 'c1', name: 'Mum', phone: '+8801711111111' }, { contactId: 'c2', name: 'Dad', phone: '+8801722222222' }] });
});

describe('autoSmsMode (auto vs messaging app)', () => {
  const base = { os: 'android', moduleAvailable: true, autoSmsSetting: true, permissionGranted: true };
  it('auto only when every condition holds', () => {
    expect(autoSmsMode(base)).toBe('auto');
    expect(autoSmsMode({ ...base, os: 'ios' })).toBe('composer');
    expect(autoSmsMode({ ...base, moduleAvailable: false })).toBe('composer');
    expect(autoSmsMode({ ...base, autoSmsSetting: false })).toBe('composer');
    expect(autoSmsMode({ ...base, permissionGranted: false })).toBe('composer');
  });
});

describe('sendSmsAuto', () => {
  it('sends directly on Android with permission and reports per phone', async () => {
    direct.sendSms.mockResolvedValue([{ phone: '+1', ok: true }, { phone: '+2', ok: false, error: 'no service' }]);
    const r = await sendSmsAuto(['+1', '+2'], 'hi', { autoSms: true });
    expect(r).toEqual({ mode: 'auto', status: 'sent', results: [{ phone: '+1', ok: true }, { phone: '+2', ok: false, error: 'no service' }] });
    expect(expoSms.sendSMSAsync).not.toHaveBeenCalled();
  });
  it('falls back to the messaging app without SEND_SMS permission', async () => {
    rn.PermissionsAndroid.check.mockResolvedValue(false);
    const r = await sendSmsAuto(['+1'], 'hi', { autoSms: true });
    expect(r).toEqual({ mode: 'composer', status: 'opened' });
    expect(direct.sendSms).not.toHaveBeenCalled();
  });
  it('uses the messaging app on iOS and when the setting is off', async () => {
    rn.Platform.OS = 'ios';
    expect((await sendSmsAuto(['+1'], 'hi', { autoSms: true })).mode).toBe('composer');
    rn.Platform.OS = 'android';
    expect((await sendSmsAuto(['+1'], 'hi', { autoSms: false })).mode).toBe('composer');
  });
  it('a fully failed automatic send is "failed", or opens the composer when asked to', async () => {
    direct.sendSms.mockResolvedValue([{ phone: '+1', ok: false, error: 'radio off' }]);
    expect(await sendSmsAuto(['+1'], 'hi', { autoSms: true })).toMatchObject({ mode: 'auto', status: 'failed' });
    expect(await sendSmsAuto(['+1'], 'hi', { autoSms: true, composerFallback: true })).toEqual({ mode: 'composer', status: 'opened' });
  });
  it('in the background (no composer) never opens the messaging app', async () => {
    rn.PermissionsAndroid.check.mockResolvedValue(false);
    expect(await sendSmsAuto(['+1'], 'hi', { autoSms: true, composerFallback: false })).toEqual({ mode: 'composer', status: 'unavailable' });
    expect(expoSms.sendSMSAsync).not.toHaveBeenCalled();
  });
});

describe('sentContactIds', () => {
  it('matches phones digits-only', () => {
    expect(sentContactIds([{ contactId: 'a', phone: '+880 1711-111111' }, { contactId: 'b', phone: '+8801722222222' }], [{ phone: '+8801711111111', ok: true }, { phone: '+8801722222222', ok: false }]))
      .toEqual({ sent: ['a'], failed: ['b'] });
  });
});

describe('textSosCircle: automatic text goes out once', () => {
  it('sends once, marks only the contacts whose text went out, then skips', async () => {
    direct.sendSms.mockResolvedValue([{ phone: '+8801711111111', ok: true }, { phone: '+8801722222222', ok: false, error: 'x' }]);
    const r1 = await textSosCircle('sos-1', { autoSms: true, composer: false, once: true });
    expect(r1.outcome).toBe('auto');
    expect(api.smsSent).toHaveBeenCalledWith('sos-1', ['c1']);
    expect((await loadSosText('sos-1'))?.results).toEqual({ c1: 'auto', c2: 'failed' });
    const r2 = await textSosCircle('sos-1', { autoSms: true, composer: false, once: true });
    expect(r2.outcome).toBe('skipped');
    expect(direct.sendSms).toHaveBeenCalledTimes(1);
    // the manual "Text my circle again" button is not limited
    await textSosCircle('sos-1', { autoSms: true, composer: true, once: false });
    expect(direct.sendSms).toHaveBeenCalledTimes(2);
  });
  it('the screen and the background task at the same moment send one text', async () => {
    direct.sendSms.mockResolvedValue([{ phone: '+8801711111111', ok: true }, { phone: '+8801722222222', ok: true }]);
    await Promise.all([textSosCircle('sos-2', { autoSms: true, composer: true, once: true }), textSosCircle('sos-2', { autoSms: true, composer: false, once: true })]);
    expect(api.circleLink).toHaveBeenCalledTimes(1);
    expect(direct.sendSms).toHaveBeenCalledTimes(1);
  });
  it('failed automatic tries are retried, at most MAX_AUTO_ATTEMPTS times, and never marked as sent', async () => {
    direct.sendSms.mockResolvedValue([{ phone: '+8801711111111', ok: false }, { phone: '+8801722222222', ok: false }]);
    for (let i = 0; i < MAX_AUTO_ATTEMPTS + 2; i++) await textSosCircle('sos-3', { autoSms: true, composer: false, once: true });
    expect(direct.sendSms).toHaveBeenCalledTimes(MAX_AUTO_ATTEMPTS);
    expect(api.smsSent).not.toHaveBeenCalled();
  });
});

describe('missed check-in escalation', () => {
  const active = { status: 'active', id: 's1', trigger: 'JOURNEY_TIMEOUT' };
  it('texts for an active JOURNEY_TIMEOUT SOS or an ESCALATED journey, once', () => {
    expect(escalationSosToText({ journeyStatus: 'ESCALATED', sos: active })).toBe('s1');
    expect(escalationSosToText({ journeyStatus: 'ESCALATED', sos: { ...active, trigger: 'BUTTON' } })).toBe('s1');
    expect(escalationSosToText({ journeyStatus: 'OVERDUE', sos: { ...active, trigger: 'BUTTON' } })).toBeNull();
    expect(escalationSosToText({ journeyStatus: 'ESCALATED', sos: null })).toBeNull();
    expect(escalationSosToText({ journeyStatus: 'ESCALATED', sos: { ...active, status: 'countdown' } })).toBeNull();
    expect(escalationSosToText({ sos: active, record: { at: 1, done: true, attempts: 1, results: {} } })).toBeNull();
  });
  it('textDue', () => {
    expect(textDue(null, { once: true })).toBe(true);
    expect(textDue({ at: 1, done: false, attempts: MAX_AUTO_ATTEMPTS, results: {} }, { once: true })).toBe(false);
    expect(textDue({ at: 1, done: true, attempts: 1, results: {} }, { once: false })).toBe(true);
  });
});

describe('protection mode start/stop', () => {
  const base = { os: 'android', signedIn: true, sosActive: false, journeyActive: false, protectionMode: false };
  it('runs during an SOS, a journey, or when turned on; stops otherwise', () => {
    expect(protectionWanted(base)).toBe(false);
    expect(protectionWanted({ ...base, sosActive: true })).toBe(true);
    expect(protectionWanted({ ...base, journeyActive: true })).toBe(true);
    expect(protectionWanted({ ...base, protectionMode: true })).toBe(true);
    expect(protectionWanted({ ...base, protectionMode: true, signedIn: false })).toBe(false);
    expect(protectionWanted({ ...base, protectionMode: true, os: 'ios' })).toBe(false);
  });
});

describe('sign-in without paid SMS', () => {
  it('explains the paid-plan error and points to "Verify later"', () => {
    expect(mapAuthError({ code: 'auth/billing-not-enabled' }).message).toMatch(/Verify later/);
    expect(mapAuthError({ code: 'auth/internal-error', message: '[auth/internal-error] BILLING_NOT_ENABLED' }).code).toBe('auth/billing-not-enabled');
    expect(mapAuthError({ code: 'unknown', message: 'BILLING_NOT_ENABLED' }).message).toMatch(/Verify later/);
  });
});

import { smsPermissionNext, smsPermissionOutcome } from '../src/services/sms';
describe('SMS permission refused by the phone', () => {
  it('maps Android answers', () => {
    expect(smsPermissionOutcome('granted')).toBe('granted');
    expect(smsPermissionOutcome('denied')).toBe('denied');
    expect(smsPermissionOutcome('never_ask_again')).toBe('blocked');
    expect(smsPermissionOutcome(undefined)).toBe('unsupported');
  });
  it('blocked (restricted settings): explains Settings, keeps the wish so it turns on by itself, texts use the messaging app meanwhile', () => {
    expect(smsPermissionNext('blocked')).toEqual({ autoSms: true, showSettingsHelp: true });
    expect(smsPermissionNext('granted')).toEqual({ autoSms: true, showSettingsHelp: false });
    expect(smsPermissionNext('denied')).toEqual({ autoSms: false, showSettingsHelp: false });
    expect(smsPermissionNext('unsupported')).toEqual({ autoSms: false, showSettingsHelp: false });
  });
});
