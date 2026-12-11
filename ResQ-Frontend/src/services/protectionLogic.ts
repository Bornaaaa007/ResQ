/** Pure decisions behind protection mode and the automatic texts (no React Native imports, unit tested). */

/** The foreground service (shake + location in the background) runs on Android while any of these apply. */
export function protectionWanted(i: { os: string; signedIn: boolean; sosActive: boolean; journeyActive: boolean; protectionMode: boolean }): boolean {
  return i.os === 'android' && i.signedIn && (i.sosActive || i.journeyActive || i.protectionMode);
}

export type SosTextRecord = { at: number; done: boolean; attempts: number; results: Record<string, 'auto' | 'composer' | 'failed'> };
export const MAX_AUTO_ATTEMPTS = 3;

/** Send the circle text for this SOS now? Once per SOS (done), at most MAX_AUTO_ATTEMPTS failed automatic tries. */
export function textDue(rec: SosTextRecord | null | undefined, opts: { once: boolean }): boolean {
  if (!opts.once) return true;                         // "Text my circle again" button: always allowed
  if (!rec) return true;
  return !rec.done && rec.attempts < MAX_AUTO_ATTEMPTS;
}

/**
 * Missed journey check-in: the server escalated (journey ESCALATED and/or an active JOURNEY_TIMEOUT SOS).
 * Returns the SOS id to text once, or null.
 */
export function escalationSosToText(i: {
  journeyStatus?: string | null;
  sos?: { status: string; id?: string; trigger?: string } | null;
  record?: SosTextRecord | null;
}): string | null {
  const s = i.sos;
  if (!s || s.status !== 'active' || !s.id) return null;
  if (s.trigger !== 'JOURNEY_TIMEOUT' && i.journeyStatus !== 'ESCALATED') return null;
  return textDue(i.record, { once: true }) ? s.id : null;
}

/** Contact ids whose text actually went out, from the per-phone results (phones compared digits-only). */
export function sentContactIds(recipients: { contactId: string; phone: string }[], results: { phone: string; ok: boolean }[]): { sent: string[]; failed: string[] } {
  const norm = (p: string) => p.replace(/[^\d]/g, '');
  const ok = new Set(results.filter((r) => r.ok).map((r) => norm(r.phone)));
  const sent: string[] = []; const failed: string[] = [];
  recipients.forEach((r) => (ok.has(norm(r.phone)) ? sent : failed).push(r.contactId));
  return { sent, failed };
}
