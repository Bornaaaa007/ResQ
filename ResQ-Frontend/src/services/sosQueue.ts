import AsyncStorage from '@react-native-async-storage/async-storage';

/** An SOS that could not reach the server (offline). Kept on the phone and re-sent with the SAME clientEventId,
 *  so the server's idempotency guarantees it can never be created twice (blueprint section 12). */
export type PendingSos = { clientEventId: string; trigger: 'BUTTON' | 'SHAKE'; triggeredAt: string; location?: { lat: number; lng: number; accuracyM?: number }; batteryPct?: number };
const key = (uid: string) => `resq.pendingSos.${uid}`;

export const loadPendingSos = async (uid: string): Promise<PendingSos | null> => {
  try { const v = await AsyncStorage.getItem(key(uid)); return v ? (JSON.parse(v) as PendingSos) : null; } catch { return null; }
};
export const savePendingSos = (uid: string, p: PendingSos) => AsyncStorage.setItem(key(uid), JSON.stringify(p)).catch(() => undefined);
export const clearPendingSos = (uid: string) => AsyncStorage.removeItem(key(uid)).catch(() => undefined);

const zKey = (uid: string) => `resq.savedZones.${uid}`;
export const loadSavedZones = async (uid: string): Promise<string[]> => { try { return JSON.parse((await AsyncStorage.getItem(zKey(uid))) ?? '[]'); } catch { return []; } };
export const saveSavedZones = (uid: string, ids: string[]) => AsyncStorage.setItem(zKey(uid), JSON.stringify(ids)).catch(() => undefined);
