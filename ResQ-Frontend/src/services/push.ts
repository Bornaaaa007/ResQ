import { Linking, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { env } from '../config/env';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from './api';

/**
 * Push notifications through the free Expo push service (Android delivery uses Firebase Cloud Messaging, free on Spark).
 * Two channels: "sos" (max importance, for alerts about someone's emergency or your own) and "alerts" (everything else).
 */
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export function projectId(): string | undefined {
  return (Constants.expoConfig as any)?.extra?.eas?.projectId ?? (Constants as any).easConfig?.projectId ?? (env.easProjectId || undefined);
}

/** Bump when channel settings change: Android keeps a channel's first settings, so old ones are deleted and recreated once. */
const CHANNELS_VERSION_KEY = 'resq.notificationChannels';
const CHANNELS_VERSION = '2';
/**
 * The 'sos' and 'alerts' ids must stay: the server sends channelId 'sos' / 'alerts'. No `sound` key: leaving it out
 * uses the phone's default sound ('default' as a string is looked up as a custom sound file and is not found).
 */
export async function ensureChannels() {
  if (Platform.OS !== 'android') return;
  const done = await AsyncStorage.getItem(CHANNELS_VERSION_KEY).catch(() => null);
  if (done !== CHANNELS_VERSION) {
    for (const id of ['sos', 'alerts']) await Notifications.deleteNotificationChannelAsync(id).catch(() => undefined);
  }
  await Notifications.setNotificationChannelAsync('sos', { name: 'Emergency alerts', importance: Notifications.AndroidImportance.MAX, vibrationPattern: [0, 400, 200, 400, 200, 800], lightColor: '#C8102E', enableVibrate: true, bypassDnd: true, lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC });
  await Notifications.setNotificationChannelAsync('alerts', { name: 'Updates', importance: Notifications.AndroidImportance.DEFAULT });
  if (done !== CHANNELS_VERSION) await AsyncStorage.setItem(CHANNELS_VERSION_KEY, CHANNELS_VERSION).catch(() => undefined);
}

let registered: string | null = null;
/** Asks once, gets the Expo push token and stores it on the server. Never throws: push is a bonus channel, not a requirement. */
export async function registerForPush(): Promise<{ ok: boolean; reason?: string }> {
  try {
    if (!Device.isDevice) return { ok: false, reason: 'Push needs a real phone (not an emulator).' };
    if (Platform.OS === 'android') {
      await ensureChannels();
    }
    let perm = await Notifications.getPermissionsAsync();
    if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) return { ok: false, reason: 'Notifications are turned off for ResQ.' };
    const pid = projectId();
    if (!pid) return { ok: false, reason: 'EAS project id is missing (run "eas init").' };
    const token = (await Notifications.getExpoPushTokenAsync({ projectId: pid })).data;
    if (token !== registered) { await api.registerDevice(Platform.OS === 'ios' ? 'IOS' : 'ANDROID', token, Constants.expoConfig?.version); registered = token; }
    return { ok: true };
  } catch (e: any) {
    return { ok: false, reason: e?.message ?? 'Push registration failed' };
  }
}

/** Tapping an alert about someone else's SOS opens their live-location page; anything else just opens the app. */
export function handleNotificationTaps(onOwnAlert: (data: any) => void) {
  const open = (r: Notifications.NotificationResponse | null) => {
    const data: any = r?.notification.request.content.data ?? {};
    if (typeof data.url === 'string' && /^https?:\/\//.test(data.url)) Linking.openURL(data.url).catch(() => undefined);
    else if (data.type) onOwnAlert(data);
  };
  Notifications.getLastNotificationResponseAsync().then(open).catch(() => undefined);
  const sub = Notifications.addNotificationResponseReceivedListener(open);
  return () => sub.remove();
}
