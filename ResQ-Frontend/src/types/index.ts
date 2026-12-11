export type Contact = {
  id: string;
  name: string;
  relation: string;
  phone: string;              // E.164, e.g. +8801712345678
  role: 'Primary' | 'Co-responder' | 'Guardian';
  verified: boolean;          // true only after the contact accepted the invitation (consent)
  priority?: number;
};

export type UserProfile = {
  name: string;
  phone: string;
  phoneVerified: boolean;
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
};

export type IncidentTypeId =
  | 'harassment'
  | 'suspicious'
  | 'unsafe'
  | 'accident'
  | 'theft'
  | 'road'
  | 'other';

export type Urgency = 'Low' | 'Moderate' | 'High';

export type ReportDraft = {
  type?: IncidentTypeId;
  locationMode: 'current' | 'map';
  landmark: string;
  description: string;
  timeOption: string;
  photoCount: number;
  urgency: Urgency;
};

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
};

export type SosState = {
  status: 'idle' | 'active' | 'resolved';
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
};

export type CommunityAlert = {
  id: string;
  title: string;
  place: string;
  when: string;
  distance: string;
  severity: number;
};
