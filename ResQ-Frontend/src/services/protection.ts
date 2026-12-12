/**
 * Protection mode (Android, free): a foreground service ("ResQ is protecting you" notification) that keeps location and
 * shake-to-SOS working while the phone is in a pocket. Runs during an SOS, during a journey, and while the user turns
 * protection mode on. Best effort: some phones' battery savers can still stop it.
 *
 * IMPORTANT: this file defines the background task at module top level and must be imported from index.ts before the
 * app is registered (Android may start the task without any screen).
 *
 * In the background React Native pauses JS timers, so everything here is driven by the location updates (every ~10 s)
 * and by the native shake event, never by setTimeout/setInterval.
 */
import { AppState, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import * as Notifications from 'expo-notifications';
import * as Shake from '../../modules/resq-shake';
import { api } from './api';
import { ApiError, configureHttp, httpConfigured } from './http';
import { batteryPct, Fix } from './device';
import { lastUid, loadLocalSettings } from './localSettings';
import { savePendingSos } from './sosQueue';
import { textSosCircle, loadSosText } from './sosTexts';
import { autoSmsSupported, smsPermissionGranted } from './sms';
import type { SosState } from '../types';

export const PROTECTION_TASK = 'resq-protection';
const CTX_KEY = 'resq.bgContext';
const SHAKE = { threshold: 2.3, count: 3, windowMs: 1800, gapMs: 220, cooldownMs: 4000 };

/* ---------------- context the background task needs (saved by the app) ---------------- */
type BgContext = { shareJourney: boolean; shakeToSos: boolean };
let ctx: BgContext = { shareJourney: true, shakeToSos: true };
export async function setBgContext(patch: Partial<BgContext>) {
  ctx = { ...ctx, ...patch };
  await AsyncStorage.setItem(CTX_KEY, JSON.stringify(ctx)).catch(() => undefined);
}
async function loadBgContext() { try { ctx = { ...ctx, ...JSON.parse((await AsyncStorage.getItem(CTX_KEY)) ?? '{}') }; } catch { /* keep defaults */ } }

/** In a task started without the UI, http has no token source yet: use Firebase directly. */
function ensureHttp() {
  if (httpConfigured()) return;
  const fb = require('./firebase') as typeof import('./firebase');
  configureHttp({ getToken: (force) => fb.idToken(force), onSessionExpired: () => undefined });
}
function signedIn(): boolean {
  try { return !!(require('./firebase') as typeof import('./firebase')).currentUser(); } catch { return false; }
}

/* ---------------- links to the UI (when it is alive) ---------------- */
let uiShake: (() => void) | null = null;
let uiSos: ((s: SosState) => void) | null = null;
/** The signed-in app registers what a shake does while it is open, and how to show an SOS the background started. */
export function attachUi(h: { onShake: () => void; onSos: (s: SosState) => void } | null) {
  uiShake = h?.onShake ?? null; uiSos = h?.onSos ?? null;
}

/* ---------------- the background tick ---------------- */
let lastLoc: Fix | null = null;
let lastCheck = 0; let fastUntil = 0; let lastSosPing = 0; let lastJourneyPing = 0;
let activeSos: { id: string; trigger?: string } | null = null;
let journey: { id: string; status?: string } | null = null;

async function autoTextIfDue(sosId: string) {
  const uid = await lastUid(); if (!uid) return;
  const local = await loadLocalSettings(uid);
  // only the automatic way can work without a screen; otherwise ask the user (once per SOS) to open the app, whose SOS
  // screen opens the messaging app with the text ready
  if (!local.autoSms || !autoSmsSupported() || !(await smsPermissionGranted())) {
    if (AppState.currentState === 'active') return;            // the SOS screen is open and handles it
    const key = `resq.sosTextPrompt.${sosId}`;
    if (await AsyncStorage.getItem(key).catch(() => null)) return;
    const prev = await loadSosText(sosId).catch(() => null);
    if (prev?.done) return;
    await AsyncStorage.setItem(key, '1').catch(() => undefined);
    await notifyOwnSos('Tap to text your circle', 'Your SOS is active. Tap to open ResQ and send your trusted circle your live location by SMS.');
    return;
  }
  await textSosCircle(sosId, { autoSms: true, composer: false, once: true }).catch(() => undefined);
}

export async function backgroundTick(loc?: Location.LocationObject | null) {
  if (loc) lastLoc = { lat: loc.coords.latitude, lng: loc.coords.longitude, accuracyM: loc.coords.accuracy ?? undefined };
  ensureHttp();
  if (!signedIn()) return;
  const now = Date.now();
  const foreground = AppState.currentState === 'active';
  if (now - lastCheck >= 30_000 || now < fastUntil) {
    lastCheck = now;
    await loadBgContext();
    try {
      const [s, j] = await Promise.all([api.activeSos(), api.activeJourney()]);
      activeSos = s && s.status === 'active' && s.id ? { id: s.id, trigger: s.trigger } : null;
      journey = j?.id ? { id: j.id, status: j.serverStatus } : null;
      // any active SOS that was not texted yet (shake in the pocket, missed journey check-in, app closed): text once
      if (activeSos) await autoTextIfDue(activeSos.id);
      if (s && uiSos && (s.status === 'active' || s.status === 'countdown')) uiSos(s);
    } catch { /* offline: try again on the next update */ }
  }
  if (foreground || !lastLoc) return;                    // while the app is open its own timers send the pings
  if (activeSos && now - lastSosPing >= 10_000) {
    lastSosPing = now;
    api.sendPings(activeSos.id, [{ lat: lastLoc.lat, lng: lastLoc.lng, accuracyM: lastLoc.accuracyM, batteryPct: await batteryPct() }]).catch(() => undefined);
  } else if (!activeSos && journey && ctx.shareJourney && now - lastJourneyPing >= 30_000) {
    lastJourneyPing = now;
    api.sendJourneyPings(journey.id, [{ lat: lastLoc.lat, lng: lastLoc.lng, accuracyM: lastLoc.accuracyM }]).catch(() => undefined);
  }
}

TaskManager.defineTask(PROTECTION_TASK, async ({ data, error }) => {
  if (error) return;
  const locs = ((data as any)?.locations ?? []) as Location.LocationObject[];
  await backgroundTick(locs[locs.length - 1]).catch(() => undefined);
});

/* ---------------- shake while the app is in the background ---------------- */
const newId = () => (require('expo-crypto') as typeof import('expo-crypto')).randomUUID();

async function notifyOwnSos(title: string, body: string) {
  await Notifications.scheduleNotificationAsync({
    content: { title, body, data: { type: 'OWN_SOS' }, sound: true, priority: Notifications.AndroidNotificationPriority.MAX },
    trigger: Platform.OS === 'android' ? { channelId: 'sos' } : null,
  }).catch(() => undefined);
}

/**
 * Starts a SHAKE SOS without needing a screen. The server keeps the 10 s countdown and activates it by itself if
 * nobody cancels (fail-safe); the tick then texts the circle automatically.
 */
export async function backgroundShakeSos(): Promise<SosState | null> {
  ensureHttp();
  if (!signedIn()) return null;
  fastUntil = Date.now() + 90_000; lastCheck = 0;       // check every location update for the next 1.5 min
  await notifyOwnSos('SOS in 10 s. Tap to cancel', 'Shake detected. Your circle will be alerted unless you cancel.');
  const pending = { clientEventId: newId(), trigger: 'SHAKE' as const, triggeredAt: new Date().toISOString(), location: lastLoc ?? undefined, batteryPct: await batteryPct() };
  try {
    const s = await api.startSos(pending);
    uiSos?.(s);
    return s;
  } catch (e) {
    if (e instanceof ApiError && e.status === 409 && (e.details as any)?.sosId) { const s = await api.getSos((e.details as any).sosId).catch(() => null); if (s) uiSos?.(s); return s; }
    const uid = await lastUid();
    if (uid && e instanceof ApiError && (e.isNetwork || e.status >= 500)) {
      await savePendingSos(uid, pending);                // the app sends it as soon as it is opened with a connection
      await notifyOwnSos('SOS not sent: no connection', 'ResQ keeps it and sends it when you open the app. Call 999 if you can.');
    }
    return null;
  }
}

let shakeSub: { remove(): void } | null = null;
function onNativeShake() {
  if (AppState.currentState === 'active' && uiShake) uiShake();
  else backgroundShakeSos().catch(() => undefined);
}

/* ---------------- start / stop ---------------- */
export const protectionSupported = () => Platform.OS === 'android';
export const nativeShakeSupported = () => Platform.OS === 'android' && Shake.isAvailable();

/**
 * Starts or stops the foreground service to match `want`. Must be started while the app is on screen (Android rule);
 * it then keeps running in the background. Returns whether the native (background) shake detector is running.
 */
export async function syncProtection(want: boolean, o: { shakeToSos: boolean }): Promise<{ running: boolean; nativeShake: boolean; reason?: string }> {
  if (!protectionSupported()) return { running: false, nativeShake: false };
  await setBgContext({ shakeToSos: o.shakeToSos });
  let running = await Location.hasStartedLocationUpdatesAsync(PROTECTION_TASK).catch(() => false);
  let reason: string | undefined;
  if (want && !running) {
    const perm = await Location.getForegroundPermissionsAsync().catch(() => null);
    if (!perm?.granted) reason = 'Location is off for ResQ.';
    else {
      try {
        await Location.startLocationUpdatesAsync(PROTECTION_TASK, {
          accuracy: Location.Accuracy.Balanced, timeInterval: 10_000, distanceInterval: 0, deferredUpdatesInterval: 10_000,
          pausesUpdatesAutomatically: false, showsBackgroundLocationIndicator: true,
          foregroundService: { notificationTitle: 'ResQ is protecting you', notificationBody: 'Shake 3 times for SOS. Tap to open.', notificationColor: '#C8102E', killServiceOnDestroy: false },
        });
        running = true;
      } catch (e: any) { reason = e?.message ?? 'Protection could not start.'; }
    }
  } else if (!want && running) {
    await Location.stopLocationUpdatesAsync(PROTECTION_TASK).catch(() => undefined);
    running = false;
  }
  const shakeOn = running && o.shakeToSos && nativeShakeSupported();
  if (shakeOn) {
    Shake.start(SHAKE);
    if (!shakeSub) shakeSub = Shake.addShakeListener(onNativeShake);
  } else {
    Shake.stop();
    shakeSub?.remove(); shakeSub = null;
  }
  return { running, nativeShake: shakeOn, reason };
}

/** Opens Android's battery-optimisation list so the user can exempt ResQ (helps the service survive on some phones). */
export function openBatterySettings() {
  if (Platform.OS !== 'android') return;
  Linking.sendIntent('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS').catch(() => Linking.openSettings().catch(() => undefined));
}

export { loadSosText };
