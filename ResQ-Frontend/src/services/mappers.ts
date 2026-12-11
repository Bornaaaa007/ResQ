import { CommunityAlert, Contact, HelpZone, IncidentTypeId, Journey, Report, RouteOption, Settings, SosState, Urgency, UserProfile, ZoneKind } from '../types';

/* ---------- phone numbers (Bangladesh) ---------- */
/** "01712-345678", "+880 1712 345678", "8801712345678", "1712345678" -> "+8801712345678"; null when not a valid mobile. */
export function toE164BD(input: string): string | null {
  const raw = input.trim();
  const digits = raw.replace(/\D/g, '');
  let national: string;
  if (raw.startsWith('+')) { if (!digits.startsWith('880')) return /^\+[1-9]\d{6,14}$/.test('+' + digits) ? '+' + digits : null; national = digits.slice(3); }
  else if (digits.startsWith('880')) national = digits.slice(3);
  else if (digits.startsWith('0')) national = digits.slice(1);
  else national = digits;
  return /^1[3-9]\d{8}$/.test(national) ? `+880${national}` : null;
}
export const formatPhone = (e164: string) => (/^\+8801\d{9}$/.test(e164) ? `+880 ${e164.slice(4, 8)}-${e164.slice(8)}` : e164);

/* ---------- reports ---------- */
/** Categories are server codes now (GET /reports/categories); these stay as identity helpers. */
export const incidentToCode = (t: IncidentTypeId) => String(t).toUpperCase();
export const codeToIncident = (c: string): IncidentTypeId => String(c).toUpperCase();
export const urgencyToSeverity = (u: Urgency) => ({ Low: 2, Moderate: 3, High: 5 }[u]);
export const severityToUrgency = (s: number): Urgency => (s <= 2 ? 'Low' : s >= 5 ? 'High' : 'Moderate');
export function occurredAt(option: string, now = Date.now()): string {
  const back = option === 'Just now' ? 0 : option.includes('30 mins') ? 30 * 60000 : option === 'Today, earlier' ? 3 * 3600000 : option === 'Yesterday' ? 24 * 3600000 : 0;
  return new Date(now - back).toISOString();
}
export const reportStatus = (s: string): Report['status'] => (s === 'VERIFIED' ? 'Live' : s === 'REJECTED' || s === 'DUPLICATE' ? 'Not published' : 'Pending review');
export const fromApiReport = (r: any): Report => ({
  id: r.reportId, ref: r.referenceNo, type: codeToIncident(r.category), landmark: r.landmark ?? '', description: r.description ?? '',
  urgency: severityToUrgency(r.severity), createdAt: new Date(r.createdAt).getTime(), status: reportStatus(r.status), own: true,
});

/* ---------- contacts, settings, profile ---------- */
export const fromApiContact = (c: any): Contact => ({ id: c.id, name: c.name, relation: c.relation, phone: c.phone, role: c.role, verified: !!c.verified, priority: c.priority,
  invite: inviteFromApi(c.invite), inviteExpiresAt: c.inviteExpiresAt ?? null });
const inviteFromApi = (v: any): Contact['invite'] => (v === 'SENT' ? 'sent' : v === 'EXPIRED' ? 'expired' : v === 'ACCEPTED' ? 'accepted' : 'none');
export const toApiContact = (c: Pick<Contact, 'name' | 'relation' | 'phone' | 'role'>) => ({ name: c.name.trim(), relation: c.relation.trim(), phone: toE164BD(c.phone) ?? c.phone.trim(), role: c.role });

export const fromApiSettings = (s: any, locationAccess: boolean, local: { autoSms: boolean; protectionMode: boolean } = { autoSms: false, protectionMode: false }): Settings => ({
  shakeToSos: s.shakeEnabled, discreetMode: s.discreetMode, shareLocationOnJourney: s.shareLocationOnJourney, priorityAlerts: s.notifyPush, locationAccess, ...local,
});
export const toApiSettings = (p: Partial<Settings>) => {
  const o: Record<string, boolean> = {};
  if (p.shakeToSos !== undefined) o.shakeEnabled = p.shakeToSos;
  if (p.discreetMode !== undefined) o.discreetMode = p.discreetMode;
  if (p.shareLocationOnJourney !== undefined) o.shareLocationOnJourney = p.shareLocationOnJourney;
  if (p.priorityAlerts !== undefined) o.notifyPush = p.priorityAlerts;
  return o;                                       // locationAccess is an OS permission, never stored on the server
};
export const fromApiProfile = (p: any): UserProfile => ({
  name: p.fullName, phone: p.phone ?? '', phoneVerified: !!p.phoneVerified, email: p.email ?? '',
  phoneVerifiedVia: p.phoneVerifiedVia === 'INVITE_SMS' ? 'invite' : p.phoneVerifiedVia === 'FIREBASE' ? 'firebase' : null,
  identityMode: p.identityMode === 'FIRST_NAME' ? 'firstName' : 'anonymous', anonymousId: p.anonymousLabel ?? 'Commuter',
});

/* ---------- SOS ---------- */
export const fromApiSos = (s: any): SosState => ({
  status: s.status === 'ACTIVE' ? 'active' : s.status === 'COUNTDOWN' ? 'countdown' : 'resolved', id: s.sosId, ref: s.referenceNo, clientEventId: s.clientEventId,
  trigger: s.trigger, startedAt: new Date(s.triggeredAt).getTime(), endedAt: s.resolvedAt || s.cancelledAt ? new Date(s.resolvedAt ?? s.cancelledAt).getTime() : undefined,
  countdownEndsAt: s.status === 'COUNTDOWN' ? new Date(s.triggeredAt).getTime() + 10_000 : undefined,
  accuracyM: s.startAccuracyM ?? undefined, batteryPct: s.batteryPct ?? undefined, queued: false, startLocation: s.startLocation ?? null, wellbeing: s.wellbeing ?? null,
  notifications: (s.notifications ?? []).map((n: any) => ({ id: n.notificationId, contactId: n.contactId, contactName: n.contactName, level: n.level, channel: n.channel,
    deliveryStatus: n.deliveryStatus, responseStatus: n.responseStatus, providerRef: n.providerRef ?? null, respondedAt: n.respondedAt ?? null })),
});
/** Who is coming: contacts that tapped "I'm on my way" on the live-location page. */
export const helpersOnTheWay = (s: SosState) => (s.notifications ?? []).filter((n) => n.level === 1 && n.responseStatus === 'ACKNOWLEDGED');
/** Honest wording: the app only claims what the server recorded. */
export const deliveryLabel = (d: string) => ({ QUEUED: 'Alert queued', SENT: 'Alert sent', DELIVERED: 'Alert delivered', FAILED: 'Delivery failed' } as Record<string, string>)[d] ?? d;
/** Per-contact line on the SOS screen: says exactly which channel reached them, never more. */
export function contactAlertLabel(n?: { deliveryStatus: string; channel: string; providerRef?: string | null; responseStatus?: string } | null, local?: 'auto' | 'composer' | 'failed') {
  if (!n) return local === 'auto' ? 'Text sent automatically from your phone' : 'Not alerted yet';
  if (n.responseStatus === 'ACKNOWLEDGED') return 'On the way';
  if (local === 'auto') return 'Text sent automatically from your phone';
  if (n.deliveryStatus === 'SENT') return n.channel === 'PUSH' ? 'Alert sent to their ResQ app' : n.providerRef === 'device-sms' ? 'Text sent from your phone' : 'Alert sent';
  if (local === 'failed') return 'Text failed · call them';
  if (n.deliveryStatus === 'FAILED') return 'App alert failed · text them';
  return 'Waiting for your text message';
}

/* ---------- journeys ---------- */
export const fromApiJourney = (j: any): Journey => ({
  status: 'active', id: j.id, destination: j.destination, routeId: j.routePref === 'FASTEST' ? 'fast' : 'lit',
  startedAt: new Date(j.startedAt).getTime(), checkInDueAt: new Date(j.checkInDueAt).getTime(), serverStatus: j.status,
  routeOptionId: j.routeOptionId ?? null, destinationLocation: j.destinationLocation ?? null,
});

/* ---------- routes ---------- */
export const fromApiRoute = (r: any): RouteOption => ({
  id: r.id ?? null, kind: r.kind, distanceM: r.distanceM, durationS: r.durationS, avgScore: r.avgScore ?? null, minScore: r.minScore ?? null,
  coverage: r.coverage ?? 0, level: r.level, unlitStretches: r.unlitStretches ?? 0, coords: r.coords ?? [], notes: r.notes ?? [],
});
export const routeMinutes = (r: Pick<RouteOption, 'durationS'>) => Math.max(1, Math.round(r.durationS / 60));
export const routeKm = (r: Pick<RouteOption, 'distanceM'>) => Math.round(r.distanceM / 100) / 10;
export const scoreLabel = (r: Pick<RouteOption, 'level' | 'avgScore'>) =>
  r.level === 'limited_data' ? 'Limited safety data' : `Safety score ${Math.round(r.avgScore ?? 0)}/100`;
/** When the road map is not imported for an area: straight-line distance x 1.3 at walking pace, clearly labelled as an estimate. */
export const estimateWalkMinutes = (aLat: number, aLng: number, bLat: number, bLng: number) => Math.max(1, Math.round((haversineM(aLat, aLng, bLat, bLng) * 1.3) / 80));

/* ---------- help zones ---------- */
const kindOf = (code: string): ZoneKind => (code === 'POLICE' ? 'police' : code === 'HOSPITAL' ? 'hospital' : 'safe');
/** The map canvas is schematic: place lat/lng relative to the user inside a radius onto 6..94 % of the canvas. */
export function projectToCanvas(lat: number, lng: number, cLat: number, cLng: number, radiusM: number) {
  const dx = (lng - cLng) * 111320 * Math.cos((cLat * Math.PI) / 180); const dy = (lat - cLat) * 110540;
  const clamp = (v: number) => Math.min(94, Math.max(6, v));
  return { x: clamp(50 + (dx / radiusM) * 44), y: clamp(50 - (dy / radiusM) * 44) };
}
export function openLabel(p: { is24h: boolean; openNow: boolean | null; closesAt: string | null }): string {
  if (p.is24h) return 'Open 24 hours';
  if (p.openNow === null) return 'Hours not available';
  if (!p.openNow) return 'Closed now';
  if (!p.closesAt) return 'Open now';
  const [h, m] = p.closesAt.split(':').map(Number);
  if (h === 24 || (h === 0 && m === 0)) return 'Open until midnight';
  return `Open until ${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}
export function fromApiPlace(p: any, center: { lat: number; lng: number }, radiusM: number): HelpZone {
  const d = p.distanceM ?? 0; const pos = projectToCanvas(p.lat, p.lng, center.lat, center.lng, radiusM);
  return {
    id: String(p.id), name: p.name, kind: kindOf(p.category.code), label: p.category.name, distanceKm: Math.round((d / 1000) * 10) / 10,
    address: p.address ?? '', open: openLabel(p), phone: p.phone ?? '', x: pos.x, y: pos.y, highlights: p.highlights ?? [], services: p.services ?? [],
    safeguards: p.safeguards ?? [], lat: p.lat, lng: p.lng, walkMins: Math.max(1, Math.ceil(d / 80)), driveMins: Math.max(1, Math.ceil(d / 400)), isSynthetic: !!p.isSynthetic,
  };
}

/* ---------- community alerts ---------- */
export const fromApiPublicReport = (r: any, center?: { lat: number; lng: number }): CommunityAlert => {
  const mins = Math.max(0, Math.round((Date.now() - new Date(r.occurredAt).getTime()) / 60000));
  const dist = center ? Math.round(haversineM(center.lat, center.lng, r.lat, r.lng)) : null;
  return { id: r.id, title: r.category.name, place: r.landmark || 'Near you', severity: r.severity,
    when: mins < 60 ? `${Math.max(1, mins)} min ago` : mins < 1440 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} d ago`,
    distance: dist === null ? '' : dist < 1000 ? `${Math.round(dist / 10) * 10} m` : `${(dist / 1000).toFixed(1)} km` };
};
export function haversineM(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371000; const t = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(t(bLat - aLat) / 2) ** 2 + Math.cos(t(aLat)) * Math.cos(t(bLat)) * Math.sin(t(bLng - aLng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
