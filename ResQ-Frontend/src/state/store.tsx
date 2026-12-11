import React, { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react';
import { CommunityAlert, Contact, HelpZone, Journey, Report, ReportDraft, Settings, SosState, UserProfile } from '../types';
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
};

export const emptyDraft: ReportDraft = { type: undefined, locationMode: 'current', landmark: '', description: '', timeOption: 'Just now', photoCount: 0, urgency: 'Moderate' };
const emptyUser: UserProfile = { name: '', phone: '', phoneVerified: false, email: '', identityMode: 'firstName', anonymousId: '' };
const initial: AppState = {
  sync: { status: 'idle' }, user: emptyUser, contacts: [],
  settings: { shakeToSos: true, discreetMode: false, shareLocationOnJourney: true, priorityAlerts: true, locationAccess: false },
  sos: { status: 'idle' }, draft: emptyDraft, reports: [], alerts: [], journey: { status: 'idle' }, savedZones: [], zones: [], zonesStatus: 'idle',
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
  | { type: 'setZones'; zones: HelpZone[]; status: AppState['zonesStatus']; center?: Fix };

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
    case 'setZones': return { ...s, zones: a.zones, zonesStatus: a.status, zonesCenter: a.center ?? s.zonesCenter };
    case 'toggleZone': return { ...s, savedZones: s.savedZones.includes(a.id) ? s.savedZones.filter((z) => z !== a.id) : [...s.savedZones, a.id] };
  }
}

const newId = () => (require('expo-crypto') as typeof import('expo-crypto')).randomUUID();
export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

type Actions = {
  reload(): Promise<void>;
  saveContact(c: Omit<Contact, 'id' | 'verified'> & { id?: string }): Promise<Contact>;
  startSos(trigger?: 'BUTTON' | 'SHAKE'): Promise<SosState>;
  resolveSos(): Promise<void>;
  submitReport(): Promise<Report>;
  startJourney(i: { destination: string; routeId: 'lit' | 'fast'; minutes: number }): Promise<void>;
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
        const keep: Partial<Settings> = {}; (Object.keys(a.patch) as (keyof Settings)[]).forEach((k) => { (keep as any)[k] = before.settings[k]; });
        if (Object.keys(a.patch).some((k) => k !== 'locationAccess'))
          api.updateSettings(a.patch, before.settings.locationAccess).catch(undo('Could not save setting', { type: 'setSettings', patch: keep }));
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
      const [contacts, settings, reports, sos, journey, saved, pending] = await Promise.all([
        api.listContacts(), api.getSettings(granted), api.listReports(), api.activeSos(), api.activeJourney(), loadSavedZones(uid), loadPendingSos(uid),
      ]);
      let sosState: SosState = sos ?? { status: 'idle' };
      if (!sos && pending) sosState = { status: 'active', queued: true, clientEventId: pending.clientEventId, startedAt: new Date(pending.triggeredAt).getTime() };
      rawDispatch({ type: 'hydrate', data: { contacts, settings, reports, sos: sosState, journey: journey ?? { status: 'idle' }, savedZones: saved } });
      rawDispatch({ type: 'sync', sync: { status: 'ready' } });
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
      if (fix) api.sendPings(id, [{ lat: fix.lat, lng: fix.lng, accuracyM: fix.accuracyM, batteryPct: await batteryPct() }]).catch(() => undefined);
      api.getSos(id).then((s) => { if (s.status === 'resolved') rawDispatch({ type: 'setSos', sos: s }); else rawDispatch({ type: 'setSos', sos: { ...s } }); }).catch(() => undefined);
    };
    tick(); const t = setInterval(tick, 10000);
    return () => clearInterval(t);
  }, [sos.status, sos.id]);

  useEffect(() => {
    if (sos.status !== 'active' || !sos.queued || !uid || !sos.clientEventId) return;
    const send = async () => {
      const p = await loadPendingSos(uid); if (!p) return;
      try { const s = await api.startSos({ ...p, wasOffline: true }); await clearPendingSos(uid); rawDispatch({ type: 'setSos', sos: s }); }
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
      api.activeJourney().then((j) => rawDispatch({ type: 'setJourney', journey: j ?? { status: 'idle' } })).catch(() => undefined);
    };
    const t = setInterval(tick, 30000);
    return () => clearInterval(t);
  }, [state.journey.status, jid, share]);

  const actions = useMemo<Actions>(() => ({
    reload,
    async saveContact(c) {
      const saved = c.id ? await api.updateContact({ ...(c as Contact), verified: ref.current.contacts.find((x) => x.id === c.id)?.verified ?? false }) : await api.createContact(c);
      rawDispatch({ type: c.id ? 'updateContact' : 'addContact', contact: saved });
      return saved;
    },
    async startSos(trigger = 'BUTTON') {
      if (!uid) throw new ApiError(401, 'AUTH_MISSING_TOKEN', 'You are signed out.');
      const existing = ref.current.sos; if (existing.status === 'active') return existing;
      const clientEventId = newId(); const triggeredAt = new Date().toISOString();
      const [fix, batt] = await Promise.all([currentFix(2500), batteryPct()]);          // never block an emergency on GPS
      const pending: PendingSos = { clientEventId, trigger, triggeredAt, location: fix ?? undefined, batteryPct: batt };
      try {
        const s = await api.startSos(pending); rawDispatch({ type: 'setSos', sos: s }); return s;
      } catch (e) {
        if (e instanceof ApiError && e.status === 409 && (e.details as any)?.sosId) { const s = await api.getSos((e.details as any).sosId); rawDispatch({ type: 'setSos', sos: s }); return s; }
        if (e instanceof ApiError && (e.isNetwork || e.status >= 500)) {                   // keep it, retry automatically, say so honestly
          await savePendingSos(uid, pending);
          const s: SosState = { status: 'active', queued: true, clientEventId, startedAt: Date.now(), batteryPct: batt, accuracyM: fix?.accuracyM };
          rawDispatch({ type: 'setSos', sos: s }); return s;
        }
        throw e;
      }
    },
    async resolveSos() {
      const s = ref.current.sos;
      if (s.queued && uid) { await clearPendingSos(uid); rawDispatch({ type: 'setSos', sos: { ...s, status: 'resolved', endedAt: Date.now() } }); return; }
      if (!s.id) return;
      const r = await api.resolveSos(s.id); rawDispatch({ type: 'setSos', sos: { ...r, status: 'resolved', endedAt: r.endedAt ?? Date.now() } });
    },
    async submitReport() {
      const d = ref.current.draft;
      const fix = await currentFix(4000);
      const r = await api.submitReport(d, fix, reportId.current);   // same id on retry => the server never creates two
      rawDispatch({ type: 'addReport', report: r }); rawDispatch({ type: 'resetDraft' }); reportId.current = newId();
      return r;
    },
    async startJourney({ destination, routeId, minutes }) {
      const origin = await currentFix(2500);
      const j = await api.startJourney({ destination, routeId, expectedMinutes: minutes, origin }); rawDispatch({ type: 'setJourney', journey: j });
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
  }), [reload, uid]);

  const value = useMemo(() => ({ state, dispatch, actions }), [state, dispatch, actions]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp must be used inside AppProvider');
  return v;
}
