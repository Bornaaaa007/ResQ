import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from './api';
import { sendSmsAuto } from './sms';
import { SosTextRecord, sentContactIds, textDue } from './protectionLogic';

/**
 * Texts the trusted circle the live-location link for one SOS, shared by the screens and the background task.
 * A stored record per SOS makes sure the automatic text goes out ONCE, even if the screen and the background task
 * both notice the SOS at the same time (in-flight promises are shared too).
 */
const KEY = (sosId: string) => `resq.sosText.${sosId}`;
export async function loadSosText(sosId: string): Promise<SosTextRecord | null> {
  try { const v = await AsyncStorage.getItem(KEY(sosId)); return v ? (JSON.parse(v) as SosTextRecord) : null; } catch { return null; }
}
const save = (sosId: string, r: SosTextRecord) => AsyncStorage.setItem(KEY(sosId), JSON.stringify(r)).catch(() => undefined);

export type CircleTextResult = {
  outcome: 'auto' | 'failed' | 'sent' | 'opened' | 'cancelled' | 'unavailable' | 'nocontacts' | 'skipped';
  record?: SosTextRecord;
};

const inflight = new Map<string, Promise<CircleTextResult>>();

export function textSosCircle(sosId: string, o: { autoSms: boolean; composer: boolean; once: boolean }): Promise<CircleTextResult> {
  const running = inflight.get(sosId);
  if (running) return running;
  const p = run(sosId, o).finally(() => inflight.delete(sosId));
  inflight.set(sosId, p);
  return p;
}

async function run(sosId: string, o: { autoSms: boolean; composer: boolean; once: boolean }): Promise<CircleTextResult> {
  const prev = await loadSosText(sosId);
  if (!textDue(prev, { once: o.once })) return { outcome: 'skipped', record: prev ?? undefined };
  const link = await api.circleLink(sosId);
  if (!link.recipients.length) return { outcome: 'nocontacts' };
  const phones = link.recipients.map((r) => r.phone);
  // composer: false = background (no screen to open the messaging app on); a failed automatic send is kept as failed
  const out = await sendSmsAuto(phones, link.message, { autoSms: o.autoSms, composerFallback: o.composer });
  const rec: SosTextRecord = { at: Date.now(), done: prev?.done ?? false, attempts: (prev?.attempts ?? 0), results: { ...(prev?.results ?? {}) } };
  let okIds: string[] = [];
  let outcome: CircleTextResult['outcome'];
  if (out.mode === 'auto') {
    const { sent, failed } = sentContactIds(link.recipients, out.results);
    sent.forEach((id) => { rec.results[id] = 'auto'; });
    failed.forEach((id) => { if (rec.results[id] !== 'auto') rec.results[id] = 'failed'; });
    okIds = sent; rec.attempts += 1;
    outcome = out.status === 'sent' ? 'auto' : 'failed';
  } else {
    outcome = out.status;
    if (out.status === 'sent' || out.status === 'opened') { okIds = link.recipients.map((r) => r.contactId); okIds.forEach((id) => { if (rec.results[id] !== 'auto') rec.results[id] = 'composer'; }); }
    else return { outcome, record: prev ?? undefined };     // nothing happened: not a try, not recorded
  }
  if (okIds.length) rec.done = true;
  await save(sosId, rec);
  if (okIds.length) await api.smsSent(sosId, okIds).catch(() => undefined);    // only the contacts whose text went out
  return { outcome, record: rec };
}
