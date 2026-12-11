import { CommunityAlert, Contact, HelpZone, Journey, Report, ReportDraft, RouteOption, Settings, SosState, UserProfile } from '../types';
import { http } from './http';
import {
  fromApiContact, fromApiJourney, fromApiPlace, fromApiRoute, fromApiProfile, fromApiPublicReport, fromApiReport, fromApiSettings, fromApiSos, incidentToCode,
  occurredAt, toApiContact, toApiSettings, urgencyToSeverity,
} from './mappers';
import type { Fix } from './device';

export type MeResponse =
  | { registered: false; firebase: { uid: string; email: string | null; emailVerified: boolean; phoneNumber: string | null } }
  | { registered: true; profile: UserProfile; settings: Omit<Settings, 'locationAccess'> | null; raw: any };

const newId = () => (require('expo-crypto') as typeof import('expo-crypto')).randomUUID();

/** Every call goes to the real NestJS API with the Firebase ID token. There is no mock fallback. */
export const api = {
  /* ---- identity ---- */
  async me(): Promise<{ registered: false } | { registered: true; profile: UserProfile; settingsRaw: any; onboardingCompleted: boolean; roles: string[] }> {
    const r = await http.get<any>('/users/me');
    return r.registered ? { registered: true, profile: fromApiProfile(r.profile), settingsRaw: r.settings, onboardingCompleted: r.profile.onboardingCompleted, roles: r.roles } : { registered: false };
  },
  registerProfile: (input: { fullName: string; phone?: string }) => http.put<any>('/users/me/profile', { ...input, preferredLanguage: 'en' }),
  syncVerification: () => http.post<any>('/users/me/sync-verification'),
  updateProfile: (patch: { fullName?: string; identityMode?: 'FIRST_NAME' | 'ANONYMOUS'; onboardingCompleted?: boolean }) => http.patch<any>('/users/me', patch),
  openSession: () => http.post<any>('/auth/session', {}),
  closeSession: () => http.del<any>('/auth/session'),
  deleteAccount: () => http.del<any>('/users/me'),

  /* ---- settings ---- */
  async getSettings(locationAccess: boolean): Promise<Settings> { return fromApiSettings(await http.get('/users/me/settings'), locationAccess); },
  async updateSettings(patch: Partial<Settings>, locationAccess: boolean): Promise<Settings> {
    const body = toApiSettings(patch);
    return fromApiSettings(Object.keys(body).length ? await http.patch('/users/me/settings', body) : await http.get('/users/me/settings'), locationAccess);
  },

  /* ---- trusted circle ---- */
  async listContacts(): Promise<Contact[]> { return (await http.get<any[]>('/contacts')).map(fromApiContact); },
  async createContact(c: Omit<Contact, 'id' | 'verified'>): Promise<Contact> { return fromApiContact(await http.post('/contacts', toApiContact(c))); },
  async updateContact(c: Contact): Promise<Contact> { return fromApiContact(await http.patch(`/contacts/${c.id}`, toApiContact(c))); },
  deleteContact: (id: string) => http.del<any>(`/contacts/${id}`),
  /** New single-use invite (72 h) for a contact; the app texts `message` from the user's own SIM. */
  inviteContact: (id: string) => http.post<{ url: string; token: string; message: string; expiresAt: string }>(`/contacts/${id}/invite`, {}),
  viewInvite: (token: string) => http.get<{ inviterFirstName: string; expiresAt: string }>(`/invites/${token}`),
  acceptInvite: (token: string) => http.post<{ contactId: string; inviterFirstName: string; phone: string }>('/invites/accept', { token }),

  /* ---- SOS ---- */
  async startSos(i: { clientEventId: string; trigger: 'BUTTON' | 'SHAKE'; location?: Fix | null; batteryPct?: number; wasOffline?: boolean; triggeredAt?: string }): Promise<SosState> {
    const r = await http.post<{ created: boolean; sos: any }>('/sos', { ...i, location: i.location ?? undefined }, { idempotent: true });
    return fromApiSos(r.sos);
  },
  async activeSos(): Promise<SosState | null> { const r = await http.get<{ sos: any }>('/sos/active'); return r.sos ? fromApiSos(r.sos) : null; },
  async getSos(id: string): Promise<SosState> { return fromApiSos(await http.get(`/sos/${id}`)); },
  async resolveSos(id: string): Promise<SosState> { return fromApiSos(await http.post(`/sos/${id}/resolve`, {})); },
  async activateSos(id: string): Promise<SosState> { return fromApiSos(await http.post(`/sos/${id}/activate`, {})); },
  async cancelSos(id: string, note = 'Cancelled during the countdown'): Promise<SosState> { return fromApiSos(await http.post(`/sos/${id}/cancel`, { note })); },
  /** One live link for the whole circle + the text and recipients for the phone's own messaging app (free SMS). */
  circleLink: (id: string) => http.post<{ url: string; expiresAt: string; message: string; recipients: { contactId: string; name: string; phone: string }[] }>(`/sos/${id}/circle-link`, {}),
  smsSent: (id: string, contactIds: string[]) => http.post<{ updated: number }>(`/sos/${id}/sms-sent`, { contactIds }),
  checkinSos: (id: string, feeling: 'SAFE' | 'NEED_HELP') => http.post<any>(`/sos/${id}/checkin`, { feeling }),
  sosTrail: (id: string) => http.get<{ lat: number; lng: number; recordedAt: string }[]>(`/sos/${id}/trail`),
  registerDevice: (platform: 'ANDROID' | 'IOS', pushToken: string, appVersion?: string) => http.post<{ deviceId: string }>('/users/me/devices', { platform, pushToken, appVersion }),
  async sendPings(id: string, pings: { lat: number; lng: number; accuracyM?: number; batteryPct?: number; recordedAt?: string }[]) { return http.post(`/sos/${id}/locations`, { pings }, { idempotent: false }); },

  async createSosShareLink(sosId: string, contactId: string, minutes = 120): Promise<{ url: string; expiresAt: string }> { return http.post(`/sos/${sosId}/share-links`, { contactId, minutes }); },

  async createJourneyShareLink(journeyId: string, contactId: string, minutes = 120): Promise<{ url: string; expiresAt: string }> { return http.post(`/journeys/${journeyId}/share-links`, { contactId, minutes }); },

  /* ---- reports ---- */
  async submitReport(d: ReportDraft, fix: Fix | null, clientReportId = newId()): Promise<Report> {
    const r = await http.post<{ report: any }>('/reports', {
      clientReportId, category: incidentToCode(d.type ?? 'other'), severity: urgencyToSeverity(d.urgency), description: d.description.trim() || undefined,
      landmark: d.landmark.trim() || undefined, occurredAt: occurredAt(d.timeOption), location: fix ? { lat: fix.lat, lng: fix.lng } : undefined,
    }, { idempotent: true });
    return fromApiReport(r.report);
  },
  reportCategories: () => http.get<{ code: string; nameEn: string; nameBn: string; defaultSeverity: number; locationRequired: boolean }[]>('/reports/categories'),
  reportUploadUrl: (id: string, mimeType: string) => http.post<{ storageKey: string; uploadUrl: string; headers: Record<string, string> }>(`/reports/${id}/media/upload-url`, { mimeType }),
  addReportMedia: (id: string, m: { storageKey: string; mimeType: string; sizeBytes: number; sha256: string }) => http.post<{ mediaId: string }>(`/reports/${id}/media`, m),
  async listReports(): Promise<Report[]> { return (await http.get<any[]>('/reports')).map(fromApiReport); },
  async communityAlerts(c: Fix): Promise<CommunityAlert[]> { return (await http.get<any[]>('/reports/public/nearby', { query: { lat: c.lat, lng: c.lng, radius: 3000 } })).map((r) => fromApiPublicReport(r, c)); },

  /* ---- help zones ---- */
  async nearbyZones(c: Fix, radiusM = 2500): Promise<HelpZone[]> {
    return (await http.get<any[]>('/places/nearby', { query: { lat: c.lat, lng: c.lng, radius: radiusM } })).map((p) => fromApiPlace(p, c, radiusM));
  },
  async getZone(id: string, c: Fix, radiusM = 2500): Promise<HelpZone> { return fromApiPlace(await http.get(`/places/${id}`, { query: { lat: c.lat, lng: c.lng } }), c, radiusM); },

  /* ---- journeys ---- */
  async activeJourney(): Promise<Journey | null> { const r = await http.get<{ journey: any }>('/journeys/active'); return r.journey ? fromApiJourney(r.journey) : null; },
  async startJourney(i: { destination: string; routeId: 'lit' | 'fast'; expectedMinutes: number; origin?: Fix | null; destinationLocation?: Fix | null; routeOptionId?: string | null }): Promise<Journey> {
    return fromApiJourney(await http.post('/journeys', {
      destination: i.destination, routePref: i.routeId === 'fast' ? 'FASTEST' : 'SAFER', expectedMinutes: i.expectedMinutes, graceMinutes: 5,
      origin: i.origin ? { lat: i.origin.lat, lng: i.origin.lng } : undefined,
      destinationLocation: i.destinationLocation ? { lat: i.destinationLocation.lat, lng: i.destinationLocation.lng } : undefined,
      routeOptionId: i.routeOptionId ?? undefined,
    }));
  },

  /* ---- routes & place search (OpenStreetMap) ---- */
  async routes(from: Fix, to: Fix): Promise<{ routes: RouteOption[]; sameRoute: boolean; disclaimer: string }> {
    const r = await http.get<any>('/routes', { query: { fromLat: from.lat, fromLng: from.lng, toLat: to.lat, toLng: to.lng }, timeoutMs: 25000 });
    return { routes: r.routes.map(fromApiRoute), sameRoute: r.sameRoute, disclaimer: r.disclaimer };
  },
  async getRoute(id: string): Promise<{ coords: [number, number][] }> { return http.get(`/routes/${id}`); },
  geocode: (q: string, near?: Fix | null) => http.get<{ name: string; address: string; lat: number; lng: number }[]>('/geocode', { query: { q, lat: near?.lat, lng: near?.lng } }),
  async extendJourney(id: string, minutes: number): Promise<Journey> { return fromApiJourney(await http.post(`/journeys/${id}/extend`, { minutes })); },
  completeJourney: (id: string) => http.post<any>(`/journeys/${id}/complete`),
  cancelJourney: (id: string) => http.post<any>(`/journeys/${id}/cancel`),
  sendJourneyPings: (id: string, pings: { lat: number; lng: number; accuracyM?: number }[]) => http.post(`/journeys/${id}/locations`, { pings }),

  /* ---- notifications ---- */
  notifications: () => http.get<{ items: any[]; unreadCount: number }>('/notifications'),
  markRead: (id: number) => http.post(`/notifications/${id}/read`),
};
export type Api = typeof api;
