import { HttpException, Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';
import { ExtendJourneyDto, StartJourneyDto } from './journeys.dto';

export const toJourney = (r: any) => ({
  id: r.journey_id, destination: r.destination_label, originLabel: r.origin_label, routePref: r.route_pref, status: r.status,
  startedAt: r.started_at, expectedArrivalAt: r.expected_arrival_at, graceMinutes: r.grace_minutes,
  checkInDueAt: new Date(new Date(r.expected_arrival_at).getTime() + r.grace_minutes * 60000).toISOString(),
  arrivedAt: r.arrived_at, endedAt: r.ended_at, createdAt: r.created_at,
});
const notFound = () => new HttpException({ code: 'NOT_FOUND', message: 'Journey not found' }, 404);

@Injectable()
export class JourneysService {
  constructor(private readonly db: DatabaseService) {}

  start(uid: string, dto: StartJourneyDto) {
    return this.db.withUser(uid, async (c) => {
      const r = await c.query(
        `INSERT INTO journeys (user_id, destination_label, origin_label, origin, route_pref, status, started_at, expected_arrival_at, grace_minutes)
         VALUES ($1,$2,$3,fn_make_point($4::float8,$5::float8),$6,'ACTIVE',now(), now() + make_interval(mins => $7::int), $8) RETURNING *`,
        [uid, dto.destination.trim(), dto.originLabel ?? null, dto.origin?.lat ?? null, dto.origin?.lng ?? null, dto.routePref ?? null, dto.expectedMinutes, dto.graceMinutes ?? 5]);
      return toJourney(r.rows[0]);
    });
  }
  active(uid: string) {
    return this.db.withUser(uid, async (c) => {
      const r = await c.query(`SELECT * FROM journeys WHERE status IN ('ACTIVE','OVERDUE','ESCALATED') LIMIT 1`);
      return { journey: r.rowCount ? toJourney(r.rows[0]) : null };
    });
  }
  history(uid: string, limit: number, offset: number) {
    return this.db.withUser(uid, async (c) => (await c.query('SELECT * FROM journeys ORDER BY created_at DESC LIMIT $1 OFFSET $2', [limit, offset])).rows.map(toJourney));
  }
  private async mine(c: PoolClient, id: string) {
    const r = await c.query('SELECT * FROM journeys WHERE journey_id = $1 FOR UPDATE', [id]);
    if (!r.rowCount) throw notFound();
    return r.rows[0];
  }

  /** "I'm safe" / "+5 min". Extending an OVERDUE journey means the user is alive and still travelling: back to ACTIVE. */
  extend(uid: string, id: string, dto: ExtendJourneyDto) {
    return this.db.withUser(uid, async (c) => {
      const j = await this.mine(c, id);
      if (!['ACTIVE', 'OVERDUE'].includes(j.status)) throw new HttpException({ code: 'JOURNEY_INVALID_TRANSITION', message: `Journey is ${j.status.toLowerCase()}` }, 409);
      const r = await c.query(
        `UPDATE journeys SET status = 'ACTIVE', expected_arrival_at = CASE WHEN status = 'OVERDUE' THEN now() ELSE expected_arrival_at END + make_interval(mins => $2::int)
          WHERE journey_id = $1 RETURNING *`, [id, dto.minutes]);
      await c.query(`INSERT INTO journey_checkins (journey_id, checkin_type, responded_at, note) VALUES ($1,'USER_CONFIRMED', now(), $2)`, [id, `extended ${dto.minutes} min`]);
      return toJourney(r.rows[0]);
    });
  }
  complete(uid: string, id: string) {
    return this.db.withUser(uid, async (c) => {
      const j = await this.mine(c, id);
      if (j.status === 'COMPLETED') return toJourney(j);                       // idempotent
      const r = await c.query(`UPDATE journeys SET status = 'COMPLETED', arrived_at = now(), ended_at = now() WHERE journey_id = $1 RETURNING *`, [id]);
      await c.query(`INSERT INTO journey_checkins (journey_id, checkin_type, responded_at, note) VALUES ($1,'USER_CONFIRMED', now(), 'arrived safely')`, [id]);
      await c.query('SELECT fn_revoke_journey_links($1::uuid)', [id]);
      return toJourney(r.rows[0]);
    });
  }
  cancel(uid: string, id: string) {
    return this.db.withUser(uid, async (c) => {
      const j = await this.mine(c, id);
      if (j.status === 'CANCELLED') return toJourney(j);
      const r = await c.query(`UPDATE journeys SET status = 'CANCELLED', ended_at = now() WHERE journey_id = $1 RETURNING *`, [id]);
      await c.query('SELECT fn_revoke_journey_links($1::uuid)', [id]);
      return toJourney(r.rows[0]);
    });
  }
}
