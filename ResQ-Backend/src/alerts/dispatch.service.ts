import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import { PoolClient } from 'pg';
import { AppConfig } from '../config/configuration';
import { DatabaseService } from '../database/database.service';
import { PushMessage, PushService } from './push.service';

const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const firstName = (s?: string | null) => (s ?? '').trim().split(/\s+/)[0] || 'Someone';

/** Text used everywhere an alert leaves the system (push today, SMS from the phone, a paid gateway later). */
export const alertText = {
  sosTitle: (name: string) => `SOS from ${name}`,
  sosBody: (name: string) => `${name} needs help. Tap to see their live location. If you cannot reach them, call 999.`,
  responderTitle: () => 'Someone near you needs help',
  responderBody: () => 'A ResQ user close to you started an SOS. Open ResQ to see the approximate area.',
  safeTitle: (name: string) => `${name} is safe`,
  safeBody: (name: string) => `${name} ended the SOS and marked themselves safe.`,
};

type Claimed = { notification_id: number; level: number; contact_id: string | null; responder_user_id: string | null; contact_name: string | null;
  phone: string | null; can_view_live_location: boolean | null; owner: string; owner_name: string };

/**
 * SOSService.notify() from the sequence diagram. Sends the queued sos_notifications rows of an ACTIVE SOS:
 *  level 1 (circle)     -> push to the contact's own phone when the contact uses ResQ with that VERIFIED number,
 *                          with a personal expiring live link. Otherwise the row waits for the SMS sent from the
 *                          user's phone (POST /sos/:id/circle-link + /sms-sent). No paid SMS gateway is called.
 *  level 2 (responders) -> push without any location.
 * Claiming is atomic (UPDATE ... WHERE dispatched_at IS NULL RETURNING), so the API call and the scheduler can both run it.
 */
@Injectable()
export class DispatchService {
  private readonly log = new Logger('Dispatch');
  private readonly baseUrl: string;
  constructor(private readonly db: DatabaseService, private readonly push: PushService, config: ConfigService) {
    this.baseUrl = config.getOrThrow<AppConfig>('app').publicBaseUrl;
  }

  /** Push tokens of the ResQ accounts that own this phone number (verified numbers only: nobody can claim a number). */
  private async tokensForPhone(c: PoolClient, phone: string | null, exceptUser: string) {
    if (!phone) return [] as string[];
    return (await c.query(
      `SELECT d.push_token FROM users u JOIN devices d ON d.user_id = u.user_id AND d.revoked_at IS NULL
        WHERE u.phone = $1 AND u.phone_verified_at IS NOT NULL AND u.account_status = 'ACTIVE' AND u.user_id <> $2`, [phone, exceptUser])).rows.map((r) => r.push_token);
  }
  private async tokensForUser(c: PoolClient, userId: string) {
    return (await c.query(`SELECT push_token FROM devices WHERE user_id = $1 AND revoked_at IS NULL`, [userId])).rows.map((r) => r.push_token);
  }

  async dispatchSos(sosId: string): Promise<{ pushed: number; waitingForSms: number }> {
    // 1. claim rows + prepare messages (one short transaction)
    const plan = await this.db.withService(async (c) => {
      const rows: Claimed[] = (await c.query(
        `WITH claimed AS (
           UPDATE sos_notifications n SET dispatched_at = now()
             FROM sos_events s WHERE n.sos_id = s.sos_id AND n.sos_id = $1 AND n.dispatched_at IS NULL AND s.status = 'ACTIVE'
           RETURNING n.notification_id, n.level, n.contact_id, n.responder_user_id, s.user_id AS owner)
         SELECT cl.*, c.contact_name, c.phone, c.can_view_live_location, u.full_name AS owner_name
           FROM claimed cl JOIN users u ON u.user_id = cl.owner LEFT JOIN emergency_contacts c ON c.contact_id = cl.contact_id`, [sosId])).rows;
      const out: { id: number; msgs: PushMessage[] }[] = [];
      for (const r of rows) {
        const name = firstName(r.owner_name);
        if (r.level === 1 && r.contact_id) {
          const tokens = await this.tokensForPhone(c, r.phone, r.owner);
          if (!tokens.length) { out.push({ id: r.notification_id, msgs: [] }); continue; }
          let url: string | undefined;
          if (r.can_view_live_location) {
            const token = randomBytes(32).toString('base64url');
            await c.query(`INSERT INTO location_share_links (user_id, contact_id, sos_id, token_hash, expires_at) VALUES ($1,$2,$3,$4, now() + interval '4 hours')`,
              [r.owner, r.contact_id, sosId, hash(token)]);
            url = `${this.baseUrl}/s/${token}`;
          }
          out.push({ id: r.notification_id, msgs: tokens.map((to) => ({ to, title: alertText.sosTitle(name), body: alertText.sosBody(name), channelId: 'sos', data: { type: 'SOS_ALERT', sosId, url } })) });
        } else if (r.level === 2 && r.responder_user_id) {
          const tokens = await this.tokensForUser(c, r.responder_user_id);
          out.push({ id: r.notification_id, msgs: tokens.map((to) => ({ to, title: alertText.responderTitle(), body: alertText.responderBody(), channelId: 'sos', data: { type: 'RESPONDER_ALERT', sosId } })) });
        } else out.push({ id: r.notification_id, msgs: [] });
      }
      return out;
    });
    if (!plan.length) return { pushed: 0, waitingForSms: 0 };

    // 2. send outside the transaction, 3. record the honest outcome per row
    const results = await this.push.send(plan.flatMap((p) => p.msgs));
    const byToken = new Map(results.map((r) => [r.token, r]));
    let pushed = 0, waiting = 0;
    await this.db.withService(async (c) => {
      for (const p of plan) {
        if (!p.msgs.length) { waiting++; continue; }                   // stays QUEUED: the phone's SMS covers it
        const ok = p.msgs.map((m) => byToken.get(m.to)).filter((r) => r?.ok);
        if (ok.length) pushed++;
        await c.query(
          `UPDATE sos_notifications SET channel = 'PUSH', delivery_status = $2::varchar, sent_at = CASE WHEN $2::text = 'SENT' THEN now() ELSE sent_at END, provider_ref = $3
            WHERE notification_id = $1 AND delivery_status IN ('QUEUED','FAILED')`,
          [p.id, ok.length ? 'SENT' : 'FAILED', ok.length ? `expo:${ok[0]!.id ?? ''}`.slice(0, 100) : (p.msgs.map((m) => byToken.get(m.to)?.error).find(Boolean) ?? 'push-failed').slice(0, 100)]);
      }
      const dead = results.filter((r) => r.error === 'DeviceNotRegistered').map((r) => r.token);
      if (dead.length) await c.query('UPDATE devices SET revoked_at = now() WHERE push_token = ANY($1) AND revoked_at IS NULL', [dead]);
    });
    if (pushed || waiting) this.log.log(`SOS ${sosId}: ${pushed} pushed, ${waiting} waiting for SMS from the phone`);
    return { pushed, waitingForSms: waiting };
  }

  /** After "I'm safe": tell the contacts who were reached by push. (SMS contacts get the user's own follow-up text.) */
  async notifyResolved(sosId: string) {
    const msgs = await this.db.withService(async (c) => {
      const rows = (await c.query(
        `SELECT DISTINCT c.phone, s.user_id, u.full_name FROM sos_notifications n JOIN sos_events s USING (sos_id) JOIN users u ON u.user_id = s.user_id
           JOIN emergency_contacts c ON c.contact_id = n.contact_id
          WHERE n.sos_id = $1 AND n.level = 1 AND n.channel = 'PUSH' AND n.delivery_status = 'SENT' AND s.status IN ('RESOLVED','FALSE_ALARM')`, [sosId])).rows;
      const out: PushMessage[] = [];
      for (const r of rows) for (const to of await this.tokensForPhone(c, r.phone, r.user_id)) {
        const name = firstName(r.full_name); out.push({ to, title: alertText.safeTitle(name), body: alertText.safeBody(name), channelId: 'alerts', priority: 'default', data: { type: 'SOS_RESOLVED', sosId } });
      }
      return out;
    });
    if (msgs.length) await this.push.send(msgs);
    return msgs.length;
  }

  /** Inbox rows (fn_notify: "X is on the way", "Are you safe?" ...) are also sent as a push to the user's phones. */
  async pushInbox(limit = 200) {
    const rows = await this.db.withService(async (c) => (await c.query(
      `WITH n AS (SELECT notification_id FROM notifications WHERE pushed_at IS NULL AND created_at > now() - interval '10 minutes'
                  ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED)
       UPDATE notifications x SET pushed_at = now() FROM n WHERE x.notification_id = n.notification_id
       RETURNING x.notification_id, x.user_id, x.notification_type, x.title, x.body, x.journey_id,
         (SELECT COALESCE(us.notify_push, true) FROM user_settings us WHERE us.user_id = x.user_id) AS wants`, [limit])).rows);
    // Messages about the user's own emergency are always delivered; other types follow the "priority alerts" setting.
    const wanted = rows.filter((r) => r.wants !== false || r.notification_type === 'SOS' || r.notification_type === 'JOURNEY');
    if (!wanted.length) return 0;
    const tokens = await this.db.withService(async (c) => (await c.query(
      `SELECT user_id, push_token FROM devices WHERE revoked_at IS NULL AND user_id = ANY($1)`, [[...new Set(wanted.map((r) => r.user_id))]])).rows);
    const msgs: PushMessage[] = wanted.flatMap((r) => tokens.filter((t) => t.user_id === r.user_id).map((t) => ({
      to: t.push_token, title: r.title, body: r.body, channelId: r.notification_type === 'SOS' || r.notification_type === 'JOURNEY' ? 'sos' : 'alerts',
      data: { type: 'INBOX', notificationType: r.notification_type, notificationId: r.notification_id, journeyId: r.journey_id ?? undefined } })));
    if (msgs.length) await this.push.send(msgs);
    return msgs.length;
  }
}
