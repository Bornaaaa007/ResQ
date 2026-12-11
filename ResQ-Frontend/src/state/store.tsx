import React, { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react';
import { CommunityAlert, Contact, HelpZone, Journey, Report, ReportDraft, RouteOption, Settings, SosState, UserProfile } from '../types';
import { sendSmsAuto } from '../services/sms';
import { textSosCircle, loadSosText } from '../services/sosTexts';
import { escalationSosToText } from '../services/protectionLogic';
import { defaultLocalSettings, LOCAL_KEYS, loadLocalSettings, LocalSettings, rememberUid, saveLocalSettings } from '../services/localSettings';
import { setBgContext } from '../services/protection';
import { setCategories } from '../data/categories';
import { useAuth } from './auth';
import { useToast } from '../components/Toast';
import { api } from '../services/api';
import { ApiError } from '../services/http';
import { batteryPct, currentFix, Fix, locationPermission } from '../services/device';
import { clearPendingSos, loadPendingSos, loadSavedZones, PendingSos, savePendingSos, saveSavedZones } from '../services/sosQueue';

export type SyncState = { status: 'idle' | 'loading' | 'ready' | 'error'; error?: string };

export type AppState = {
  sync: SyncState;
  user: UserProfile;
  contacts: Contact[];
  settings: Settings;
  sos: SosState;
  draft: ReportDraft;
  reports: Report[];
  alerts: CommunityAlert[];
  journey: Journey;
  savedZones: string[];
  zones: HelpZone[];
  zonesStatus: 'idle' | 'loading' | 'ready' | 'nolocation' | 'error';
  zonesCenter?: Fix;
  categoriesVersion: number;
};

export const emptyDraft: ReportDraft = { type: undefined, locationMode: 'current', landmark: '', description: '', timeOption: 'Just now', photos: [], urgency: 'Moderate', pin: null };
const emptyUser: UserProfile = { name: '', phone: '', phoneVerified: false, email: '', identityMode: 'firstName', anonymousId: '' };
const initial: AppState = {
  sync: { status: 'idle' }, user: emptyUser, contacts: [],
  settings: { shakeToSos: true, discreetMode: false, shareLocationOnJourney: true, priorityAlerts: true, locationAccess: false, ...defaultLocalSettings() },
  sos: { status: 'idle' }, draft: emptyDraft, reports: [], alerts: [], journey: { status: 'idle' }, savedZones: [], zones: [], zonesStatus: 'idle', categoriesVersion: 0,
};

export type Action =
  | { type: 'reset' }
  | { type: 'sync'; sync: SyncState }
  | { type: 'hydrate'; data: Partial<AppState> }
  | { type: 'setUser'; user: UserProfile }
  | { type: 'updateUser'; patch: Partial<UserProfile> }
  | { type: 'setContacts'; contacts: Contact[] }
  | { type: 'addContact'; contact: Contact }
  | { type: 'updateContact'; contact: Contact }
  | { type: 'removeContact'; id: string }
  | { type: 'setSettings'; patch: Partial<Settings> }
  | { type: 'setSos'; sos: SosState }
  | { type: 'resetSos' }
  | { type: 'patchDraft'; patch: Partial<ReportDraft> }
  | { type: 'resetDraft' }
  | { type: 'setReports'; reports: Report[] }
  | { type: 'addReport'; report: Report }
  | { type: 'setAlerts'; alerts: CommunityAlert[] }
  | { type: 'setJourney'; journey: Journey }
  | { type: 'toggleZone'; id: string }
  | { type: 'setZones'; zones: HelpZone[]; status: AppState['zonesStatus']; center?: Fix }
  | { type: 'patchSos'; patch: Partial<SosState> }
  | { type: 'categoriesLoaded' };

function reducer(s: AppState, a: Action): AppState {
  switch (a.type) {
    case 'reset': return initial;
    case 'sync': return { ...s, sync: a.sync };
    case 'hydrate': return { ...s, ...a.data };
    case 'setUser': return { ...s, user: a.user };
    case 'updateUser': return { ...s, user: { ...s.user, ...a.patch } };
    case 'setContacts': return { ...s, contacts: a.contacts };
    case 'addContact': return { ...s, contacts: [...s.contacts, a.contact] };
    case 'updateContact': return { ...s, contacts: s.contacts.map((c) => (c.id === a.contact.id ? a.contact : c)) };
    case 'removeContact': return { ...s, contacts: s.contacts.filter((c) => c.id !== a.id) };
    case 'setSettings': return { ...s, settings: { ...s.settings, ...a.patch } };
    case 'setSos': return { ...s, sos: a.sos };
    case 'resetSos': return { ...s, sos: { status: 'idle' } };
    case 'patchDraft': return { ...s, draft: { ...s.draft, ...a.patch } };
    case 'resetDraft': return { ...s, draft: emptyDraft };
    case 'setReports': return { ...s, reports: a.reports };
    case 'addReport': return { ...s, reports: [a.report, ...s.reports.filter((r) => r.id !== a.report.id)] };
    case 'setAlerts': return { ...s, alerts: a.alerts };
    case 'setJourney': return { ...s, journey: a.journey };
    case 'setZones': return { ...s, zones: a.zones, zonesStatus: a.status, zonesCenter: a.center ?? s.zonesCenter };
    case 'patchSos': return { ...s, sos: { ...s.sos, ...a.patch } };
    case 'categoriesLoaded': return { ...s, categoriesVersion: s.categoriesVersion + 1 };
    case 'toggleZone': return { ...s, savedZones: s.savedZones.includes(a.id) ? s.savedZones.filter((z) => z !== a.id) : [...s.savedZones, a.id] };
  }
}

const newId = () => (require('expo-crypto') as typeof import('expo-crypto')).randomUUID();
export const COUNTDOWN_MS = 10_000;

/** Photo -> one-time upload URL in the private bucket -> PUT -> metadata (size + SHA-256) on the report. */
async function uploadPhoto(reportId: string, p: import('../types').DraftPhoto) {
  const Crypto = require('expo-crypto') as typeof import('expo-crypto');
  const file = await fetch(p.uri);
  const buf = await file.arrayBuffer();
  if (buf.byteLength > 10 * 1024 * 1024) throw new ApiError(413, 'TOO_LARGE', 'A photo is larger than 10 MB.');
  const hash = Array.from(new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, buf))).map((b) => b.toString(16).padStart(2, '0')).join('');
  const up = await api.reportUploadUrl(reportId, p.mimeType);
  const put = await fetch(up.uploadUrl, { method: 'PUT', headers: { 'Content-Type': p.mimeType, 'x-upsert': 'false' }, body: buf as any });
  if (!put.ok) throw new ApiError(put.status, 'UPLOAD_FAILED', 'The photo could not be uploaded.');
  await api.addReportMedia(reportId, { storageKey: up.storageKey, mimeType: p.mimeType, sizeBytes: buf.byteLength, sha256: hash });
}
export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

type Actions = {
  reload(): Promise<void>;
  saveContact(c: Omit<Contact, 'id' | 'verified'> & { id?: string }): Promise<Contact>;
  /**
   * Free verification: asks the server for a single-use invite link and texts it to the contact from the user's own SIM
   * (automatically when allowed, else the messaging app opens). When they accept in ResQ their number counts as verified.
   */
  inviteContact(id: string): Promise<'auto' | 'failed' | 'sent' | 'opened' | 'cancelled' | 'unavailable'>;
  /** Hold 3 s (BUTTON) or shake (SHAKE): opens the 10 s cancel window. Nothing reaches the circle before it ends. */
  beginSos(trigger?: 'BUTTON' | 'SHAKE'): Promise<SosState>;
  /** Countdown finished (or "Send now"): the alert goes out. */
  confirmSos(): Promise<SosState>;
  /** "Cancel" during the countdown: a false alarm, nobody is alerted (logged on the server for shake). */
  cancelSos(): Promise<void>;
  /** Back-compat: start immediately without a countdown (used by the "Alert my circle" sheet after its own confirmation). */
  startSos(trigger?: 'BUTTON' | 'SHAKE'): Promise<SosState>;
  resolveSos(): Promise<void>;
  /**
   * Texts the live link to every contact from the user's own SIM (free): automatically on Android when allowed,
   * otherwise by opening the messaging app. `once` = the automatic text when an SOS becomes active (never twice).
   */
  textCircle(kind?: 'sos' | 'safe' | 'help', opts?: { once?: boolean }): Promise<'auto' | 'failed' | 'sent' | 'opened' | 'cancelled' | 'unavailable' | 'nocontacts' | 'skipped'>;
  checkinSos(feeling: 'SAFE' | 'NEED_HELP'): Promise<void>;
  submitReport(): Promise<{ report: Report; photoError?: string }>;
  loadCategories(): Promise<void>;
  startJourney(i: { destination: string; routeId: 'lit' | 'fast'; minutes: number; destinationLocation?: Fix | null; route?: RouteOption | null }): Promise<void>;
  extendJourney(minutes: number): Promise<void>;
  completeJourney(): Promise<void>;
  endJourney(): Promise<void>;
  refreshAlerts(fix: Fix): Promise<void>;
  loadZones(): Promise<void>;
};
const Ctx = createContext<{ state: AppState; dispatch: React.Dispatch<Action>; actions: Actions } | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  const toast = useToast();
  const [state, rawDispatch] = useReducer(reducer, initial);
  const ref = useRef(state); ref.current = state;
  const reportId = useRef(newId());
  const uid = auth.uid;
  const active = auth.status === 'ready' || auth.status === 'onboarding';

  /** Persisted changes are applied optimistically and rolled back (with a message) if the server refuses them. */
  const dispatch = useCallback<React.Dispatch<Action>>((a) => {
    const before = ref.current;
    rawDispatch(a);
    const undo = (msg: string, back: Action) => (e: unknown) => { rawDispatch(back); toast.show(`${msg}: ${errorText(e)}`); };
    switch (a.type) {
      case 'setSettings': {
        const local: Partial<LocalSettings> = {}; const server: Partial<Settings> = {}; const keep: Partial<Settings> = {};
        (Object.keys(a.patch) as (keyof Settings)[]).forEach((k) => {
          if ((LOCAL_KEYS as string[]).includes(k)) (local as any)[k] = a.patch[k];
          else if (k !== 'locationAccess') { (server as any)[k] = a.patch[k]; (keep as any)[k] = before.settings[k]; }
        });
        if (uid && Object.keys(local).length) saveLocalSettings(uid, local);              // this phone only
        if (Object.keys(server).length) api.updateSettings(server, before.settings.locationAccess).catch(undo('Could not save setting', { type: 'setSettings', patch: keep }));
        if (a.patch.shareLocationOnJourney !== undefined) setBgContext({ shareJourney: a.patch.shareLocationOnJourney });
        break;
      }
      case 'updateUser': {
        const patch: any = {}; if (a.patch.name !== undefined) patch.fullName = a.patch.name; if (a.patch.identityMode) patch.identityMode = a.patch.identityMode === 'firstName' ? 'FIRST_NAME' : 'ANONYMOUS';
        if (Object.keys(patch).length) auth.updateProfile(patch).catch(undo('Could not save profile', { type: 'setUser', user: before.user }));
        break;
      }
      case 'removeContact': {
        const gone = before.contacts.find((c) => c.id === a.id);
        api.deleteContact(a.id).catch((e) => { if (gone) rawDispatch({ type: 'addContact', contact: gone }); toast.show(`Could not remove contact: ${errorText(e)}`); });
        break;
      }
      case 'toggleZone': if (uid) saveSavedZones(uid, ref.current.savedZones.includes(a.id) ? ref.current.savedZones.filter((z) => z !== a.id) : [...ref.current.savedZones, a.id]); break;
    }
  }, [auth, toast, uid]);

  /* ---------- load everything from the server ---------- */
  const reload = useCallback(async () => {
    if (!uid) return;
    rawDispatch({ type: 'sync', sync: { status: 'loading' } });
    try {
      const granted = await locationPermission();
      const [contacts, serverSettings, reports, sos, journey, saved, pending, local] = await Promise.all([
        api.listContacts(), api.getSettings(granted), api.listReports(), api.activeSos(), api.activeJourney(), loadSavedZones(uid), loadPendingSos(uid), loadLocalSettings(uid),
      ]);
      const settings: Settings = { ...serverSettings, ...local };
      rememberUid(uid); setBgContext({ shareJourney: settings.shareLocationOnJourney, shakeToSos: settings.shakeToSos });
      let sosState: SosState = sos ?? { status: 'idle' };
      if (!sos && pending) sosState = { status: 'active', queued: true, clientEventId: pending.clientEventId, startedAt: new Date(pending.triggeredAt).getTime() };
      rawDispatch({ type: 'hydrate', data: { contacts, settings, reports, sos: sosState, journey: journey ?? { status: 'idle' }, savedZones: saved } });
      rawDispatch({ type: 'sync', sync: { status: 'ready' } });
      if (journey?.routeOptionId) api.getRoute(journey.routeOptionId).then((r) => rawDispatch({ type: 'setJourney', journey: { ...journey, routeCoords: r.coords } })).catch(() => undefined);
      api.reportCategories().then((c) => { setCategories(c); rawDispatch({ type: 'categoriesLoaded' }); }).catch(() => undefined);
      currentFix(3000).then((f) => { if (f) api.communityAlerts(f).then((alerts) => rawDispatch({ type: 'setAlerts', alerts })).catch(() => undefined); });
    } catch (e) { rawDispatch({ type: 'sync', sync: { status: 'error', error: errorText(e) } }); }
  }, [uid]);

  useEffect(() => { if (active && uid) reload(); if (!active) rawDispatch({ type: 'reset' }); }, [active, uid]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (auth.profile) rawDispatch({ type: 'setUser', user: auth.profile }); }, [auth.profile]);

  /* ---------- SOS: live location while active, retry while queued, delivery status polling ---------- */
  const sos = state.sos;
  useEffect(() => {
    if (sos.status !== 'active' || !sos.id) return;
    const id = sos.id;
    const tick = async () => {
      const fix = await currentFix(3000);
      if (fix) { rawDispatch({ type: 'patchSos', patch: { lastFix: fix } }); api.sendPings(id, [{ lat: fix.lat, lng: fix.lng, accuracyM: fix.accuracyM, batteryPct: await batteryPct() }]).catch(() => undefined); }
      const texted = await loadSosText(id);                                          // texts may have gone out from the background
      api.getSos(id).then((s) => rawDispatch({ type: 'setSos', sos: { ...s, lastFix: ref.current.sos.lastFix, smsSentAt: ref.current.sos.smsSentAt ?? (texted?.done ? texted.at : undefined), smsResults: texted?.results ?? ref.current.sos.smsResults } })).catch(() => undefined);
    };
    tick(); const t = setInterval(tick, 10000);
    return () => clearInterval(t);
  }, [sos.status, sos.id]);

  useEffect(() => {
    if (sos.status !== 'active' || !sos.queued || !uid || !sos.clientEventId) return;
    const send = async () => {
      const p = await loadPendingSos(uid); if (!p) return;
      try {
        let s = await api.startSos({ ...p, wasOffline: true }); await clearPendingSos(uid);
        if (s.status === 'countdown' && s.id) s = await api.activateSos(s.id);      // the countdown already ran on the phone
        rawDispatch({ type: 'setSos', sos: s });
      }
      catch (e) { if (e instanceof ApiError && e.status === 409 && (e.details as any)?.sosId) { await clearPendingSos(uid); rawDispatch({ type: 'setSos', sos: await api.getSos((e.details as any).sosId) }); } }
    };
    send(); const t = setInterval(send, 5000);
    return () => clearInterval(t);
  }, [sos.status, sos.queued, sos.clientEventId, uid]);

  /* ---------- journey: share location + notice server-side overdue/escalation ---------- */
  const jid = state.journey.id; const share = state.settings.shareLocationOnJourney;
  useEffect(() => {
    if (state.journey.status !== 'active' || !jid) return;
    const tick = async () => {
      if (share) { const fix = await currentFix(3000); if (fix) api.sendJourneyPings(jid, [{ lat: fix.lat, lng: fix.lng, accuracyM: fix.accuracyM }]).catch(() => undefined); }
      const j = await api.activeJourney().catch(() => undefined);
      if (j === undefined) return;
      rawDispatch({ type: 'setJourney', journey: j ?? { status: 'idle' } });
      // missed check-in: the server escalated and raised a JOURNEY_TIMEOUT SOS -> show it and text the circle once
      if (j?.serverStatus === 'ESCALATED' && ref.current.sos.status !== 'active') {
        const s = await api.activeSos().catch(() => null);
        if (s && s.status === 'active' && s.id) {
          rawDispatch({ type: 'setSos', sos: s });
          if (escalationSosToText({ journeyStatus: j.serverStatus, sos: s, record: await loadSosText(s.id) }))
            textSosCircle(s.id, { autoSms: ref.current.settings.autoSms, composer: false, once: true }).catch(() => undefined);
        }
      }
    };
    const t = setInterval(tick, 30000);
    return () => clearInterval(t);
  }, [state.journey.status, jid, share]);

  /** Sends the SOS to the server; keeps it on the phone and retries when offline (same clientEventId = never twice). */
  const sendNow = useCallback(async (trigger: 'BUTTON' | 'SHAKE', id?: string): Promise<SosState> => {
    if (!uid) throw new ApiError(401, 'AUTH_MISSING_TOKEN', 'You are signed out.');
    const existing = ref.current.sos; if (existing.status === 'active') return existing;
    const clientEventId = id ?? newId(); const triggeredAt = new Date(existing.startedAt ?? Date.now()).toISOString();
    const [fix, batt] = await Promise.all([currentFix(2500), batteryPct()]);          // never block an emergency on GPS
    const pending: PendingSos = { clientEventId, trigger, triggeredAt, location: fix ?? undefined, batteryPct: batt };
    try {
      let s = await api.startSos(pending);
      if (s.status === 'countdown' && s.id) s = await api.activateSos(s.id);
      s = { ...s, lastFix: fix }; rawDispatch({ type: 'setSos', sos: s }); return s;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && (e.details as any)?.sosId) { const s = await api.getSos((e.details as any).sosId); rawDispatch({ type: 'setSos', sos: s }); return s; }
      if (e instanceof ApiError && (e.isNetwork || e.status >= 500)) {                   // keep it, retry automatically, say so honestly
        await savePendingSos(uid, pending);
        const s: SosState = { status: 'active', queued: true, trigger, clientEventId, startedAt: Date.now(), batteryPct: batt, accuracyM: fix?.accuracyM, lastFix: fix };
        rawDispatch({ type: 'setSos', sos: s }); return s;
      }
      rawDispatch({ type: 'resetSos' });
      throw e;
    }
  }, [uid]);

  const actions = useMemo<Actions>(() => ({
    reload,
    async saveContact(c) {
      const saved = c.id ? await api.updateContact({ ...(c as Contact), verified: ref.current.contacts.find((x) => x.id === c.id)?.verified ?? false }) : await api.createContact(c);
      rawDispatch({ type: c.id ? 'updateContact' : 'addContact', contact: saved });
      return saved;
    },
    async inviteContact(id) {
      const c = ref.current.contacts.find((x) => x.id === id);
      if (!c) throw new ApiError(404, 'NOT_FOUND', 'That contact is no longer in your circle.');
      const inv = await api.inviteContact(id);
      const out = await sendSmsAuto([c.phone], inv.message, { autoSms: ref.current.settings.autoSms, composerFallback: true });
      api.listContacts().then((list) => rawDispatch({ type: 'setContacts', contacts: list })).catch(() => undefined);
      return out.mode === 'auto' ? (out.status === 'sent' ? 'auto' : 'failed') : out.status;
    },
    async beginSos(trigger = 'BUTTON') {
      if (!uid) throw new ApiError(401, 'AUTH_MISSING_TOKEN', 'You are signed out.');
      const existing = ref.current.sos; if (existing.status === 'active' || existing.status === 'countdown') return existing;
      const clientEventId = newId(); const triggeredAt = new Date().toISOString();
      const local: SosState = { status: 'countdown', trigger, clientEventId, startedAt: Date.now(), countdownEndsAt: Date.now() + COUNTDOWN_MS };
      rawDispatch({ type: 'setSos', sos: local });
      if (trigger === 'SHAKE') {
        // Shake may be accidental and the phone may be in a pocket: the server keeps the countdown and activates it by itself
        // if nobody cancels (fail-safe), so the alert still goes out if the app is closed.
        const [fix, batt] = await Promise.all([currentFix(2500), batteryPct()]);
        try {
          const s = await api.startSos({ clientEventId, trigger, triggeredAt, location: fix, batteryPct: batt });
          const merged: SosState = { ...s, countdownEndsAt: local.countdownEndsAt, lastFix: fix };
          if (ref.current.sos.clientEventId === clientEventId) rawDispatch({ type: 'setSos', sos: merged });
          return merged;
        } catch (e) {
          if (e instanceof ApiError && e.status === 409 && (e.details as any)?.sosId) { const s = await api.getSos((e.details as any).sosId); rawDispatch({ type: 'setSos', sos: s }); return s; }
          return local;                                                                 // offline: local countdown, queued on confirm
        }
      }
      return local;
    },
    async confirmSos() {
      const cur = ref.current.sos;
      if (cur.status === 'active') return cur;
      if (cur.id && cur.status === 'countdown') {                                     // server countdown (shake)
        try { const s = await api.activateSos(cur.id); rawDispatch({ type: 'setSos', sos: { ...s, lastFix: cur.lastFix } }); return s; }
        catch { const s: SosState = { ...cur, status: 'active' }; rawDispatch({ type: 'setSos', sos: s }); return s; }   // server fail-safe activates it anyway
      }
      return sendNow(cur.trigger === 'SHAKE' ? 'SHAKE' : 'BUTTON', cur.clientEventId);
    },
    async cancelSos() {
      const cur = ref.current.sos;
      rawDispatch({ type: 'resetSos' });
      if (cur.id && cur.status === 'countdown') await api.cancelSos(cur.id).catch(() => undefined);
    },
    async startSos(trigger = 'BUTTON') { return sendNow(trigger); },
    async resolveSos() {
      const s = ref.current.sos;
      if (s.queued && uid) { await clearPendingSos(uid); rawDispatch({ type: 'setSos', sos: { ...s, status: 'resolved', endedAt: Date.now() } }); return; }
      if (!s.id) return;
      const r = await api.resolveSos(s.id); rawDispatch({ type: 'setSos', sos: { ...r, status: 'resolved', endedAt: r.endedAt ?? Date.now(), lastFix: s.lastFix, smsSentAt: s.smsSentAt } });
    },
    async textCircle(kind = 'sos', opts = {}) {
      const s = ref.current.sos; const contacts = ref.current.contacts; const autoSms = ref.current.settings.autoSms;
      if (!contacts.length) return 'nocontacts';
      const first = (ref.current.user.name || '').trim().split(/\s+/)[0] || 'I';
      if (kind === 'sos' && s.id && s.status === 'active') {
        const sosId = s.id;
        const r = await textSosCircle(sosId, { autoSms, composer: true, once: !!opts.once });
        if (r.record) rawDispatch({ type: 'patchSos', patch: { smsResults: r.record.results, ...(r.record.done ? { smsSentAt: r.record.at } : {}) } });
        if (r.outcome === 'auto' || r.outcome === 'sent' || r.outcome === 'opened')
          api.getSos(sosId).then((n) => rawDispatch({ type: 'setSos', sos: { ...n, lastFix: ref.current.sos.lastFix, smsSentAt: ref.current.sos.smsSentAt ?? Date.now(), smsResults: ref.current.sos.smsResults } })).catch(() => undefined);
        return r.outcome;
      }
      const fix = s.lastFix ?? (await currentFix(2500));
      const where = fix ? ` My location: https://www.openstreetmap.org/?mlat=${fix.lat.toFixed(5)}&mlon=${fix.lng.toFixed(5)}#map=17/${fix.lat.toFixed(5)}/${fix.lng.toFixed(5)}` : '';
      const text = kind === 'safe' ? `${first} here (ResQ): I'm safe now. Thank you.`
        : kind === 'help' ? `${first} here (ResQ): my SOS has ended but I still need help. Please call me or come to me.${where}`
        : `SOS from ${first} (ResQ): I need help.${where} If you can't reach me, call 999.`;
      const out = await sendSmsAuto(contacts.map((c) => c.phone), text, { autoSms, composerFallback: true });
      return out.mode === 'auto' ? (out.status === 'sent' ? 'auto' : 'failed') : out.status;
    },
    async checkinSos(feeling) {
      const s = ref.current.sos; rawDispatch({ type: 'patchSos', patch: { wellbeing: feeling } });
      if (s.id) await api.checkinSos(s.id, feeling);
    },
    async submitReport() {
      const d = ref.current.draft;
      const fix = d.locationMode === 'map' && d.pin ? { lat: d.pin.lat, lng: d.pin.lng } : await currentFix(4000);
      const r = await api.submitReport(d, fix, reportId.current);   // same id on retry => the server never creates two
      rawDispatch({ type: 'addReport', report: r }); rawDispatch({ type: 'resetDraft' }); reportId.current = newId();
      let photoError: string | undefined;
      for (const p of d.photos) {
        try { await uploadPhoto(r.id, p); } catch (e) { photoError = errorText(e); break; }
      }
      return { report: r, photoError };
    },
    async loadCategories() {
      try { setCategories(await api.reportCategories()); rawDispatch({ type: 'categoriesLoaded' }); } catch { /* the picker shows the error */ throw new ApiError(0, 'NETWORK', 'Could not load incident types. Check your connection.'); }
    },
    async startJourney({ destination, routeId, minutes, destinationLocation, route }) {
      const origin = await currentFix(2500);
      const j = await api.startJourney({ destination, routeId, expectedMinutes: minutes, origin, destinationLocation, routeOptionId: route?.id ?? null });
      rawDispatch({ type: 'setJourney', journey: { ...j, routeCoords: route?.coords } });
    },
    async extendJourney(minutes) { const id = ref.current.journey.id; if (!id) return; rawDispatch({ type: 'setJourney', journey: await api.extendJourney(id, minutes) }); },
    async completeJourney() { const id = ref.current.journey.id; if (id) await api.completeJourney(id); rawDispatch({ type: 'setJourney', journey: { status: 'idle' } }); },
    async endJourney() { const id = ref.current.journey.id; if (id) await api.cancelJourney(id); rawDispatch({ type: 'setJourney', journey: { status: 'idle' } }); },
    async loadZones() {
      rawDispatch({ type: 'setZones', zones: ref.current.zones, status: 'loading' });
      const fix = await currentFix(5000);
      if (!fix) { rawDispatch({ type: 'setZones', zones: [], status: 'nolocation' }); return; }
      try { rawDispatch({ type: 'setZones', zones: await api.nearbyZones(fix), status: 'ready', center: fix }); }
      catch { rawDispatch({ type: 'setZones', zones: [], status: 'error', center: fix }); }
    },
    async refreshAlerts(fix) { try { rawDispatch({ type: 'setAlerts', alerts: await api.communityAlerts(fix) }); } catch { /* alerts are optional; the Home screen shows an empty state */ } },
  }), [reload, uid, sendNow]);

  const value = useMemo(() => ({ state, dispatch, actions }), [state, dispatch, actions]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp must be used inside AppProvider');
  return v;
}
