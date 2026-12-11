import { HttpException, Injectable, Logger } from '@nestjs/common';
import { DispatchService } from '../alerts/dispatch.service';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import { AppConfig } from '../config/configuration';
import { PingDto } from '../common/geo.dto';
import { DatabaseService } from '../database/database.service';
import { StartSosDto } from './emergency.dto';

export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

@Injectable()
export class EmergencyService {
  private readonly cfg: AppConfig;
  private readonly log = new Logger('Emergency');
  constructor(private readonly db: DatabaseService, private readonly dispatch: DispatchService, config: ConfigService) { this.cfg = config.getOrThrow<AppConfig>('app'); }

  /** Alerts leave in the background: the app gets its answer at once; the 5 s job retries anything left over. */
  private sendSoon(sosId: string, what: 'dispatch' | 'resolved' = 'dispatch') {
    setImmediate(() => {
      const p = what === 'dispatch' ? this.dispatch.dispatchSos(sosId) : this.dispatch.notifyResolved(sosId);
      (p as Promise<unknown>).catch((e) => this.log.warn(`${what} ${sosId}: ${e.message}`));
    });
  }

  /** Atomic + idempotent (SQL function). 409 SOS_ALREADY_ACTIVE carries the active SOS so the app can adopt it. */
  async start(uid: string, dto: StartSosDto) {
    try {
      const r = await this.db.withUser(uid, async (c) => (await c.query(
        'SELECT fn_start_sos($1::uuid,$2,$3::float8,$4::float8,$5::real,$6::smallint,$7,$8::timestamptz) AS r',
        [dto.clientEventId, dto.trigger, dto.location?.lat ?? null, dto.location?.lng ?? null, dto.location?.accuracyM ?? null, dto.batteryPct ?? null, dto.wasOffline ?? false, dto.triggeredAt ?? null])).rows[0].r);
      if (r?.sos?.status === 'ACTIVE') this.sendSoon(r.sos.sosId);
      return r as { created: boolean; sos: any };
    } catch (e: any) {
      if (e instanceof HttpException && (e.getResponse() as any)?.code === 'SOS_ALREADY_ACTIVE') {
        const active = await this.active(uid);
        throw new HttpException({ ...(e.getResponse() as object), active }, 409);
      }
      throw e;
    }
  }

  active(uid: string) {
    return this.db.withUser(uid, async (c) => {
      const r = await c.query(`SELECT fn_sos_json(sos_id) AS s FROM sos_events WHERE status IN ('COUNTDOWN','ACTIVE') LIMIT 1`);
      return r.rowCount ? r.rows[0].s : null;
    });
  }
  history(uid: string, limit = 30, offset = 0) {
    return this.db.withUser(uid, async (c) => (await c.query(`SELECT fn_sos_json(sos_id) AS s FROM sos_events ORDER BY triggered_at DESC LIMIT $1 OFFSET $2`, [limit, offset])).rows.map((r) => r.s));
  }
  async get(uid: string, id: string) {
    const s = await this.db.withUser(uid, async (c) => (await c.query('SELECT fn_sos_json(sos_id) AS s FROM sos_events WHERE sos_id = $1', [id])).rows[0]?.s);
    if (!s) throw new HttpException({ code: 'NOT_FOUND', message: 'SOS not found' }, 404);
    return s;
  }
  private fn(uid: string, sql: string, params: unknown[]) { return this.db.withUser(uid, async (c) => (await c.query(sql, params)).rows[0].r); }
  async activate(uid: string, id: string) { const r = await this.fn(uid, 'SELECT fn_activate_sos($1::uuid) AS r', [id]); this.sendSoon(id); return r; }
  cancel(uid: string, id: string, note?: string) { return this.fn(uid, 'SELECT fn_cancel_sos($1::uuid,$2) AS r', [id, note ?? null]); }
  async resolve(uid: string, id: string, note?: string, falseAlarm = false) {
    const r = await this.fn(uid, 'SELECT fn_resolve_sos($1::uuid,$2,$3) AS r', [id, note ?? null, falseAlarm]); this.sendSoon(id, 'resolved'); return r;
  }

  /**
   * One live link for the whole circle + who to text. The app opens the phone's own messaging app with this text,
   * so the SMS is free for us and sent from the user's own number (no paid gateway). Each call makes a new link.
   */
  async circleLink(uid: string, id: string, minutes = 240) {
    const token = randomBytes(32).toString('base64url');
    return this.db.withUser(uid, async (c) => {
      const link = (await c.query('SELECT fn_create_circle_link($1::uuid,$2::int,$3) AS r', [id, minutes, hashToken(token)])).rows[0].r;
      const me = (await c.query('SELECT full_name FROM users WHERE user_id = $1', [uid])).rows[0];
      const contacts = (await c.query(`SELECT contact_id, contact_name, phone, notify_sms FROM emergency_contacts WHERE deleted_at IS NULL ORDER BY priority, created_at`)).rows;
      const url = `${this.cfg.publicBaseUrl}/s/${token}`;
      const name = (me?.full_name ?? '').trim().split(/\s+/)[0] || 'I';
      return {
        url, expiresAt: link.expiresAt,
        message: `SOS from ${name} (ResQ): I need help. My live location: ${url} . If you can't reach me, call 999.`,
        recipients: contacts.filter((r) => r.notify_sms).map((r) => ({ contactId: r.contact_id, name: r.contact_name, phone: r.phone })),
      };
    });
  }
  smsSent(uid: string, id: string, contactIds: string[]) {
    return this.db.withUser(uid, async (c) => ({ updated: (await c.query('SELECT fn_mark_device_sms($1::uuid,$2::uuid[]) AS n', [id, contactIds])).rows[0].n }));
  }
  checkin(uid: string, id: string, feeling: 'SAFE' | 'NEED_HELP') { return this.fn(uid, 'SELECT fn_sos_checkin($1::uuid,$2) AS r', [id, feeling]); }
  /** The user's own route during the SOS, for the map on the "You're marked safe" screen (RLS: own pings only). */
  trail(uid: string, id: string) {
    return this.db.withUser(uid, async (c) => (await c.query(
      `SELECT ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng, recorded_at FROM location_pings WHERE sos_id = $1 ORDER BY recorded_at LIMIT 1000`, [id])).rows
      .map((r) => ({ lat: r.lat, lng: r.lng, recordedAt: r.recorded_at })));
  }

  /** Public: the contact taps "I'm on my way". Same 404 for every bad token. */
  async ack(token: string, contactId?: string) {
    if (!TOKEN_RE.test(token)) throw new HttpException({ code: 'LINK_INVALID', message: 'This link is not valid or has expired' }, 404);
    const r = await this.db.withService(async (c) => (await c.query('SELECT fn_ack_share_link($1,$2::uuid) AS r', [hashToken(token), contactId ?? null])).rows[0].r);
    if (!r) throw new HttpException({ code: 'LINK_INVALID', message: 'This alert has ended or the link expired' }, 404);
    return r;
  }

  async pings(uid: string, ctx: { sosId?: string; journeyId?: string }, pings: PingDto[]) {
    const n = await this.db.withUser(uid, async (c) => (await c.query('SELECT fn_record_pings($1::uuid,$2::uuid,$3::jsonb) AS n', [ctx.sosId ?? null, ctx.journeyId ?? null, JSON.stringify(pings)])).rows[0].n);
    return { recorded: n };
  }

  /** The raw token exists only in the returned URL; the database keeps its SHA-256 hash. */
  async createLink(uid: string, ctx: { sosId?: string; journeyId?: string }, contactId: string, minutes?: number) {
    const token = randomBytes(32).toString('base64url');
    const link = await this.db.withUser(uid, async (c) => (await c.query('SELECT fn_create_share_link($1::uuid,$2::uuid,$3::uuid,$4::int,$5,$6) AS r',
      [ctx.sosId ?? null, ctx.journeyId ?? null, contactId, minutes ?? null, hashToken(token), this.cfg.requireContactConsent])).rows[0].r);
    return { ...link, url: `${this.cfg.publicBaseUrl}/s/${token}` };
  }
  listLinks(uid: string, ctx: { sosId?: string; journeyId?: string }) {
    return this.db.withUser(uid, async (c) => (await c.query(
      `SELECT link_id, contact_id, expires_at, revoked_at, view_count, last_viewed_at, created_at FROM location_share_links
        WHERE ($1::uuid IS NOT NULL AND sos_id = $1) OR ($2::uuid IS NOT NULL AND journey_id = $2) ORDER BY created_at DESC`, [ctx.sosId ?? null, ctx.journeyId ?? null]))
      .rows.map((r) => ({ linkId: r.link_id, contactId: r.contact_id, expiresAt: r.expires_at, revokedAt: r.revoked_at, viewCount: r.view_count, lastViewedAt: r.last_viewed_at })));
  }
  async revokeLink(uid: string, id: string) {
    const ok = await this.db.withUser(uid, async (c) => (await c.query('SELECT fn_revoke_share_link($1::uuid) AS ok', [id])).rows[0].ok);
    if (!ok) throw new HttpException({ code: 'NOT_FOUND', message: 'Link not found or already revoked' }, 404);
    return { revoked: true };
  }

  /** Public viewer. Identical 404 for unknown / expired / revoked so tokens cannot be probed. */
  async viewLink(token: string) {
    if (!TOKEN_RE.test(token)) throw new HttpException({ code: 'LINK_INVALID', message: 'This link is not valid or has expired' }, 404);
    const v = await this.db.withService(async (c) => (await c.query('SELECT fn_view_share_link($1) AS v', [hashToken(token)])).rows[0].v);
    if (!v) throw new HttpException({ code: 'LINK_INVALID', message: 'This link is not valid or has expired' }, 404);
    return v;
  }
}
