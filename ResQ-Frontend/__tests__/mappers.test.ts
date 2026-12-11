import {
  toE164BD, formatPhone, incidentToCode, codeToIncident, urgencyToSeverity, severityToUrgency, occurredAt, reportStatus, fromApiReport, fromApiContact,
  toApiSettings, fromApiSettings, fromApiProfile, fromApiSos, deliveryLabel, projectToCanvas, openLabel, fromApiPlace, fromApiJourney, haversineM, fromApiPublicReport,
} from '../src/services/mappers';

describe('phone numbers', () => {
  it.each([
    ['01712-345678', '+8801712345678'], ['+880 1712 345678', '+8801712345678'], ['8801712345678', '+8801712345678'], ['1712345678', '+8801712345678'], ['+88 01912 987654', '+8801912987654'],
  ])('%s -> %s', (i, o) => expect(toE164BD(i)).toBe(o));
  it.each(['', '123', '01212345678', '+8801', 'abcdefghijk', '017123456789'])('rejects %s', (i) => expect(toE164BD(i)).toBeNull());
  it('accepts other countries only in explicit international form', () => { expect(toE164BD('+14155552671')).toBe('+14155552671'); expect(toE164BD('+1')).toBeNull(); });
  it('formats for display', () => { expect(formatPhone('+8801712345678')).toBe('+880 1712-345678'); expect(formatPhone('+14155552671')).toBe('+14155552671'); });
});

describe('report mapping', () => {
  it('uses the server category codes as they are (the list comes from GET /reports/categories)', () => {
    for (const c of ['HARASSMENT', 'POOR_LIGHTING', 'THEFT', 'OTHER']) expect(codeToIncident(incidentToCode(c))).toBe(c);
  });
  it('urgency <-> severity', () => {
    expect([urgencyToSeverity('Low'), urgencyToSeverity('Moderate'), urgencyToSeverity('High')]).toEqual([2, 3, 5]);
    expect([1, 2, 3, 4, 5].map(severityToUrgency)).toEqual(['Low', 'Low', 'Moderate', 'Moderate', 'High']);
  });
  it('turns the time option into a timestamp', () => {
    const now = Date.UTC(2026, 0, 1, 12, 0, 0);
    expect(occurredAt('Just now', now)).toBe('2026-01-01T12:00:00.000Z');
    expect(occurredAt('Today, about 30 mins ago', now)).toBe('2026-01-01T11:30:00.000Z');
    expect(occurredAt('Yesterday', now)).toBe('2025-12-31T12:00:00.000Z');
  });
  it('shows honest status labels', () => {
    expect(['SUBMITTED', 'UNDER_REVIEW', 'VERIFIED', 'REJECTED', 'DUPLICATE'].map(reportStatus)).toEqual(['Pending review', 'Pending review', 'Live', 'Not published', 'Not published']);
    const r = fromApiReport({ reportId: 'r1', referenceNo: 'RQ-REP-1', category: 'THEFT', severity: 5, landmark: 'Gate', description: null, createdAt: '2026-01-01T00:00:00Z', status: 'VERIFIED' });
    expect(r).toMatchObject({ id: 'r1', type: 'THEFT', urgency: 'High', status: 'Live', own: true, description: '' });
  });
});

describe('contacts, settings, profile', () => {
  it('maps contacts and verified from consent', () => expect(fromApiContact({ id: 'c', name: 'N', relation: 'Mother', phone: '+8801', role: 'Primary', verified: false, priority: 1 })).toMatchObject({ verified: false, role: 'Primary' }));
  it('settings round trip; locationAccess never goes to the server', () => {
    expect(toApiSettings({ shakeToSos: false, priorityAlerts: true, locationAccess: true })).toEqual({ shakeEnabled: false, notifyPush: true });
    expect(fromApiSettings({ shakeEnabled: true, discreetMode: false, shareLocationOnJourney: true, notifyPush: false }, true)).toEqual({ shakeToSos: true, discreetMode: false, shareLocationOnJourney: true, priorityAlerts: false, locationAccess: true, autoSms: false, protectionMode: false });
    // phone-only settings (Day 3) never go to the server
    expect(toApiSettings({ autoSms: true, protectionMode: true, discreetMode: true })).toEqual({ discreetMode: true });
  });
  it('profile identity mode', () => {
    expect(fromApiProfile({ fullName: 'A B', phone: null, phoneVerified: true, email: 'a@b.co', identityMode: 'FIRST_NAME', anonymousLabel: 'Commuter #1' })).toMatchObject({ identityMode: 'firstName', phone: '', phoneVerified: true });
    expect(fromApiProfile({ fullName: 'A B', identityMode: 'ANONYMOUS' }).identityMode).toBe('anonymous');
  });
});

describe('SOS and journeys', () => {
  it('never claims delivery that the server has not recorded', () => {
    expect(deliveryLabel('QUEUED')).toBe('Alert queued'); expect(deliveryLabel('SENT')).toBe('Alert sent'); expect(deliveryLabel('FAILED')).toBe('Delivery failed');
  });
  it('maps an SOS', () => {
    const s = fromApiSos({ sosId: 's1', referenceNo: 'RQ-SOS-1', status: 'ACTIVE', clientEventId: 'e1', triggeredAt: '2026-01-01T00:00:00Z', startAccuracyM: 12.4, batteryPct: 60, notifications: [{ notificationId: 1, contactId: 'c', contactName: 'N', level: 1, channel: 'SMS', deliveryStatus: 'QUEUED', responseStatus: 'NONE' }] });
    expect(s).toMatchObject({ status: 'active', id: 's1', queued: false, accuracyM: 12.4 }); expect(s.notifications?.[0]).toMatchObject({ contactId: 'c', deliveryStatus: 'QUEUED' });
    expect(fromApiSos({ sosId: 's', status: 'RESOLVED', triggeredAt: '2026-01-01T00:00:00Z', resolvedAt: '2026-01-01T00:05:00Z', notifications: [] }).status).toBe('resolved');
  });
  it('maps a journey', () => {
    const j = fromApiJourney({ id: 'j', destination: 'Home', routePref: 'FASTEST', status: 'OVERDUE', startedAt: '2026-01-01T00:00:00Z', checkInDueAt: '2026-01-01T00:20:00Z' });
    expect(j).toMatchObject({ id: 'j', routeId: 'fast', serverStatus: 'OVERDUE', status: 'active' });
  });
});

describe('help zones', () => {
  it('projects coordinates inside the canvas and clamps far points', () => {
    expect(projectToCanvas(23.7461, 90.3742, 23.7461, 90.3742, 2500)).toEqual({ x: 50, y: 50 });
    const far = projectToCanvas(24.7, 91.4, 23.7461, 90.3742, 2500); expect(far.x).toBe(94); expect(far.y).toBe(6);
    expect(projectToCanvas(23.7561, 90.3742, 23.7461, 90.3742, 2500).y).toBeLessThan(50);   // north is up
  });
  it('opening labels', () => {
    expect(openLabel({ is24h: true, openNow: true, closesAt: null })).toBe('Open 24 hours');
    expect(openLabel({ is24h: false, openNow: true, closesAt: '22:30:00' })).toBe('Open until 10:30 PM');
    expect(openLabel({ is24h: false, openNow: true, closesAt: '24:00:00' })).toBe('Open until midnight');
    expect(openLabel({ is24h: false, openNow: false, closesAt: null })).toBe('Closed now');
    expect(openLabel({ is24h: false, openNow: null, closesAt: null })).toBe('Hours not available');
  });
  it('maps a place and keeps the synthetic flag', () => {
    const z = fromApiPlace({ id: 7, name: 'Sample Police Desk (synthetic)', category: { code: 'POLICE', name: 'Police station' }, lat: 23.749, lng: 90.372, distanceM: 400, is24h: true, openNow: true, closesAt: null, isSynthetic: true, highlights: ['24-hour desk'], services: [], safeguards: [] }, { lat: 23.7461, lng: 90.3742 }, 2500);
    expect(z).toMatchObject({ id: '7', kind: 'police', distanceKm: 0.4, walkMins: 5, driveMins: 1, isSynthetic: true, open: 'Open 24 hours' });
  });
  it('haversine is sane', () => { expect(haversineM(0, 0, 0, 0)).toBe(0); expect(Math.round(haversineM(23.7461, 90.3742, 23.7561, 90.3742))).toBeCloseTo(1112, -1); });
  it('community alerts show relative time and distance', () => {
    const a = fromApiPublicReport({ id: 'p', category: { name: 'Theft' }, severity: 3, landmark: '', occurredAt: new Date(Date.now() - 90 * 60000).toISOString(), lat: 23.7471, lng: 90.3742 }, { lat: 23.7461, lng: 90.3742 });
    expect(a.when).toBe('2 h ago'); expect(a.place).toBe('Near you'); expect(a.distance).toMatch(/m$/);
  });
});
