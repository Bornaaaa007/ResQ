export type Contact = {
  id: string;
  name: string;
  relation: string;
  phone: string;              // E.164, e.g. +8801712345678
  role: 'Primary' | 'Co-responder' | 'Guardian';
  verified: boolean;          // true only after the contact accepted the invitation (consent)
  priority?: number;
  /** Free verification by invite text: none · sent (link waiting, 72 h) · expired · accepted (on ResQ, number verified). */
  invite?: InviteStatus;
  inviteExpiresAt?: string | null;
};

export type InviteStatus = 'none' | 'sent' | 'expired' | 'accepted';

export type UserProfile = {
  name: string;
  phone: string;
  phoneVerified: boolean;
  /** How the number was verified: Firebase SMS code, or by accepting a ResQ invite text sent to it. */
  phoneVerifiedVia?: 'firebase' | 'invite' | null;
  email: string;
  identityMode: 'firstName' | 'anonymous';
  anonymousId: string;
};

export type Settings = {
  shakeToSos: boolean;
  discreetMode: boolean;
  shareLocationOnJourney: boolean;
  priorityAlerts: boolean;
  locationAccess: boolean;
  /** this phone only (Android): send SOS texts straight from the SIM */
  autoSms: boolean;
  /** this phone only (Android): keep shake-to-SOS working in the background */
  protectionMode: boolean;
};

/** Incident category code from the server (GET /reports/categories), e.g. HARASSMENT, POOR_LIGHTING. */
export type IncidentTypeId = string;

export type Urgency = 'Low' | 'Moderate' | 'High';

export type ReportDraft = {
  type?: IncidentTypeId;
  locationMode: 'current' | 'map';
  landmark: string;
  description: string;
  timeOption: string;
  photos: DraftPhoto[];
  urgency: Urgency;
  /** point picked on the map (locationMode 'map'); otherwise the phone's position is used */
  pin?: { lat: number; lng: number } | null;
};

export type DraftPhoto = { uri: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; size?: number; width?: number; height?: number };

export type Report = {
  id: string;
  ref: string;
  type: IncidentTypeId;
  landmark: string;
  description: string;
  urgency: Urgency;
  createdAt: number;
  status: 'Pending review' | 'Live' | 'Not published';
  own: boolean;
};

export type SosNotification = {
  id: number;
  contactId?: string | null;
  contactName: string | null;
  level: number;
  channel: string;
  deliveryStatus: 'QUEUED' | 'SENT' | 'DELIVERED' | 'FAILED';
  responseStatus: string;
  providerRef?: string | null;
  respondedAt?: string | null;
};

export type SosState = {
  /** countdown = 10 s cancel window (server COUNTDOWN for shake, local for the button) */
  status: 'idle' | 'countdown' | 'active' | 'resolved';
  trigger?: 'BUTTON' | 'SHAKE' | 'JOURNEY_TIMEOUT';
  countdownEndsAt?: number;
  /** latest position sent during the SOS (for the map) */
  lastFix?: { lat: number; lng: number; accuracyM?: number } | null;
  startLocation?: { lat: number; lng: number } | null;
  smsSentAt?: number;
  /** per contact id, how this phone texted them: automatically, via the messaging app, or failed */
  smsResults?: Record<string, 'auto' | 'composer' | 'failed'>;
  wellbeing?: 'SAFE' | 'NEED_HELP' | null;
  startedAt?: number;
  endedAt?: number;
  ref?: string;
  id?: string;                          // server id; undefined while the SOS is only queued on this phone
  clientEventId?: string;
  queued?: boolean;                     // true = not yet accepted by the server (offline); retried automatically
  accuracyM?: number;
  batteryPct?: number;
  notifications?: SosNotification[];
};

export type ZoneKind = 'police' | 'hospital' | 'safe';

export type HelpZone = {
  id: string;
  name: string;
  kind: ZoneKind;
  label: string;
  distanceKm: number;
  address: string;
  open: string;
  phone: string;
  x: number;
  y: number;
  highlights: string[];
  services: { title: string; text: string; icon: string }[];
  safeguards: string[];
  walkMins: number;
  driveMins: number;
  lat?: number;
  lng?: number;
  isSynthetic?: boolean;                // development sample data is always labelled in the UI
};

export type Journey = {
  status: 'idle' | 'active';
  id?: string;
  destination?: string;
  routeId?: 'lit' | 'fast';
  startedAt?: number;
  checkInDueAt?: number;
  serverStatus?: 'ACTIVE' | 'OVERDUE' | 'ESCALATED';
  routeOptionId?: string | null;
  destinationLocation?: { lat: number; lng: number } | null;
  routeCoords?: [number, number][];
};

export type RouteOption = {
  id: string | null;
  kind: 'FASTEST' | 'SAFER';
  distanceM: number;
  durationS: number;
  avgScore: number | null;
  minScore: number | null;
  coverage: number;
  level: 'higher_confidence' | 'moderate' | 'lower_confidence' | 'limited_data';
  unlitStretches: number;
  coords: [number, number][];
  notes: string[];
};

export type CommunityAlert = {
  id: string;
  title: string;
  place: string;
  when: string;
  distance: string;
  severity: number;
};
