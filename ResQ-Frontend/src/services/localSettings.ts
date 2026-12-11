import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Settings that only make sense on this phone (they are never sent to the server, whose settings API only knows
 * its own keys). Stored per signed-in user.
 */
export type LocalSettings = {
  /** Android: send SOS texts straight from the SIM without opening the messaging app. */
  autoSms: boolean;
  /** Android: keep the foreground service (shake + location) running even without an SOS or journey. */
  protectionMode: boolean;
};
export const LOCAL_KEYS: (keyof LocalSettings)[] = ['autoSms', 'protectionMode'];
export const defaultLocalSettings = (os: string = Platform.OS): LocalSettings => ({ autoSms: os === 'android', protectionMode: false });

const key = (uid: string) => `resq.localSettings.${uid}`;
/** Last signed-in user, so a background task (no UI) knows whose settings to read. */
const LAST_UID = 'resq.lastUid';

export async function loadLocalSettings(uid: string): Promise<LocalSettings> {
  try { return { ...defaultLocalSettings(), ...JSON.parse((await AsyncStorage.getItem(key(uid))) ?? '{}') }; } catch { return defaultLocalSettings(); }
}
export async function saveLocalSettings(uid: string, patch: Partial<LocalSettings>) {
  const cur = await loadLocalSettings(uid);
  await AsyncStorage.setItem(key(uid), JSON.stringify({ ...cur, ...patch })).catch(() => undefined);
  await AsyncStorage.setItem(LAST_UID, uid).catch(() => undefined);
}
export const rememberUid = (uid: string) => AsyncStorage.setItem(LAST_UID, uid).catch(() => undefined);
export const lastUid = async () => { try { return await AsyncStorage.getItem(LAST_UID); } catch { return null; } };
