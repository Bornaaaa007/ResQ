import { ShakeDetector, thresholdFor } from '../src/services/shake';
import { contactAlertLabel, estimateWalkMinutes, fromApiRoute, fromApiSos, helpersOnTheWay, routeKm, routeMinutes, scoreLabel } from '../src/services/mappers';
import { categoryOf, incidentIcon, incidentLabel, setCategories } from '../src/data/categories';

describe('shake detector', () => {
  const still = (d: ShakeDetector, t: number) => d.sample(0, 0, 1, t);
  const hit = (d: ShakeDetector, t: number) => d.sample(2.5, 1, 1, t);

  it('fires on three firm shakes inside the window, once', () => {
    const d = new ShakeDetector();
    expect(hit(d, 0).fired).toBe(false);
    still(d, 100);
    expect(hit(d, 400).peaks).toBe(2);
    const r = hit(d, 800);
    expect(r.fired).toBe(true);
    expect(hit(d, 1000).fired).toBe(false);          // cooldown: the same burst never fires twice
  });
  it('ignores normal movement and slow, spread-out bumps', () => {
    const d = new ShakeDetector();
    for (let t = 0; t < 5000; t += 40) expect(d.sample(0.3, 0.4, 1.1, t).fired).toBe(false);
    expect(hit(d, 6000).fired).toBe(false); expect(hit(d, 8000).fired).toBe(false); expect(hit(d, 10000).fired).toBe(false);
  });
  it('counts one long peak only once (minimum gap)', () => {
    const d = new ShakeDetector();
    for (let t = 0; t < 200; t += 40) hit(d, t);
    expect(hit(d, 200).peaks).toBe(1);
  });
  it('fires again after the cooldown', () => {
    const d = new ShakeDetector({ cooldownMs: 1000 });
    hit(d, 0); hit(d, 300); expect(hit(d, 600).fired).toBe(true);
    hit(d, 2000); hit(d, 2300); expect(hit(d, 2600).fired).toBe(true);
  });
  it('maps sensitivity to a threshold', () => {
    expect(thresholdFor(1)).toBeGreaterThan(thresholdFor(5));
    expect(thresholdFor(99)).toBe(thresholdFor(5)); expect(thresholdFor(-1)).toBe(thresholdFor(1));
  });
});

describe('SOS mapping', () => {
  const base = { sosId: 's1', referenceNo: 'RQ-SOS-1', status: 'ACTIVE', trigger: 'BUTTON', triggeredAt: '2026-01-01T00:00:00Z' };
  it('maps a server countdown', () => {
    const s = fromApiSos({ ...base, status: 'COUNTDOWN', trigger: 'SHAKE' });
    expect(s.status).toBe('countdown'); expect(s.trigger).toBe('SHAKE'); expect(s.countdownEndsAt).toBe(Date.UTC(2026, 0, 1, 0, 0, 10));
  });
  it('labels each contact honestly by channel', () => {
    expect(contactAlertLabel(null)).toBe('Not alerted yet');
    expect(contactAlertLabel({ deliveryStatus: 'QUEUED', channel: 'SMS' })).toBe('Waiting for your text message');
    expect(contactAlertLabel({ deliveryStatus: 'SENT', channel: 'PUSH' })).toBe('Alert sent to their ResQ app');
    expect(contactAlertLabel({ deliveryStatus: 'SENT', channel: 'SMS', providerRef: 'device-sms' })).toBe('Text sent from your phone');
    expect(contactAlertLabel({ deliveryStatus: 'FAILED', channel: 'PUSH' })).toMatch(/text them/);
    expect(contactAlertLabel({ deliveryStatus: 'SENT', channel: 'SMS', responseStatus: 'ACKNOWLEDGED' })).toBe('On the way');
  });
  it('lists only circle members who said they are coming', () => {
    const s = { status: 'active' as const, notifications: [
      { id: 1, level: 1, channel: 'SMS', deliveryStatus: 'SENT' as const, responseStatus: 'ACKNOWLEDGED', contactName: 'Asha' },
      { id: 2, level: 1, channel: 'SMS', deliveryStatus: 'SENT' as const, responseStatus: 'PENDING', contactName: 'Rafi' },
      { id: 3, level: 2, channel: 'PUSH', deliveryStatus: 'SENT' as const, responseStatus: 'ACKNOWLEDGED', contactName: null },
    ] };
    expect(helpersOnTheWay(s).map((n) => n.contactName)).toEqual(['Asha']);
  });
});

describe('routes', () => {
  const r = fromApiRoute({ id: 'r1', kind: 'SAFER', distanceM: 1260, durationS: 947, avgScore: 72.4, minScore: 40, coverage: 0.9, level: 'higher_confidence', unlitStretches: 1, coords: [[23.7, 90.4], [23.71, 90.41]], notes: ['x'] });
  it('maps and formats', () => {
    expect(routeMinutes(r)).toBe(16); expect(routeKm(r)).toBe(1.3); expect(scoreLabel(r)).toBe('Safety score 72/100');
    expect(scoreLabel({ ...r, level: 'limited_data' })).toBe('Limited safety data');
    expect(r.coords).toHaveLength(2);
  });
  it('gives a labelled straight-line estimate when there is no road data', () => {
    // ~1.1 km north -> ~1.45 km walking at 80 m/min -> 18 min
    expect(estimateWalkMinutes(23.75, 90.4, 23.76, 90.4)).toBeGreaterThanOrEqual(17);
    expect(estimateWalkMinutes(23.75, 90.4, 23.76, 90.4)).toBeLessThanOrEqual(19);
    expect(estimateWalkMinutes(23.75, 90.4, 23.75, 90.4)).toBe(1);
  });
});

describe('report categories from the server', () => {
  it('keeps the server names and adds icons', () => {
    setCategories([{ code: 'THEFT', nameEn: 'Theft', defaultSeverity: 3, locationRequired: true }, { code: 'NEW_THING', nameEn: 'New thing', defaultSeverity: 2, locationRequired: false }]);
    expect(incidentLabel('THEFT')).toBe('Theft'); expect(incidentIcon('THEFT')).toBe('lock');
    expect(categoryOf('NEW_THING')?.icon).toBe('flag');
    expect(incidentLabel('POOR_LIGHTING')).toBe('Poor Lighting');    // not in the list any more (old report): readable fallback
    expect(incidentIcon('POOR_LIGHTING')).toBe('moon');
  });
});
