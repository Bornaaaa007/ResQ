/** Invite links that arrive before the person is signed in are kept on the phone until they are. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { parseInviteLink } from './inviteLogic';

const KEY = 'resq.pendingInvite';
type Listener = (token: string) => void;
const listeners = new Set<Listener>();

/** Remembers the invite from a link and tells the signed-in app (if it is showing) to open it. */
export async function receiveInviteLink(url: string | null | undefined): Promise<string | null> {
  const token = parseInviteLink(url);
  if (!token) return null;
  await AsyncStorage.setItem(KEY, JSON.stringify({ token, at: Date.now() })).catch(() => undefined);
  listeners.forEach((l) => l(token));
  return token;
}

/** The waiting invite (kept 72 h at most, like the invite itself), removed once read. */
export async function takePendingInvite(): Promise<string | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return null;
    await AsyncStorage.removeItem(KEY);
    const v = JSON.parse(raw) as { token: string; at: number };
    return Date.now() - v.at < 72 * 3600_000 ? parseInviteLink(v.token) : null;
  } catch { return null; }
}

export const clearPendingInvite = () => AsyncStorage.removeItem(KEY).catch(() => undefined);

export function onInviteLink(l: Listener) { listeners.add(l); return () => { listeners.delete(l); }; }
