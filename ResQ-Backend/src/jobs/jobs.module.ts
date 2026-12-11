import { Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression, Interval } from '@nestjs/schedule';
import { DispatchService } from '../alerts/dispatch.service';
import { AppConfig } from '../config/configuration';
import { DatabaseService } from '../database/database.service';

/** Blueprint 11.3 jobs. Safe to run on several instances: the SQL uses FOR UPDATE SKIP LOCKED / idempotent deletes. */
@Injectable()
export class JobsService {
  private readonly log = new Logger('Jobs');
  private readonly enabled: boolean;
  constructor(private readonly db: DatabaseService, private readonly dispatch: DispatchService, config: ConfigService) { this.enabled = config.getOrThrow<AppConfig>('app').enableScheduler; }

  @Cron(CronExpression.EVERY_MINUTE) async overdue() { await this.run('detect_overdue_journeys', 'SELECT fn_detect_overdue_journeys() AS r'); }
  @Cron('15 3 * * *', { timeZone: 'Asia/Dhaka' }) async purge() { await this.run('purge_expired', 'SELECT fn_purge_expired() AS r'); }
  @Cron('30 3 * * *', { timeZone: 'Asia/Dhaka' }) async scores() {
    await this.run('recompute_scores', `SELECT sum(fn_compute_segment_scores(time_band_id))::int AS r FROM time_bands WHERE EXISTS (SELECT 1 FROM safety_weight_configs WHERE is_active)`);
  }

  /** Every 5 s: unattended SOS countdowns become alerts (fail-safe), unsent alerts go out, inbox rows are pushed. */
  private busy = false;
  @Interval(5000) async alerts() {
    if (!this.enabled || this.busy) return;
    this.busy = true;
    try { await this.alertsTick(); } catch (e: any) { this.log.error(`alerts tick failed: ${e.message}`); } finally { this.busy = false; }
  }
  async alertsTick() {
    const activated: string[] = await this.db.withService(async (c) => (await c.query('SELECT fn_activate_due_countdowns(15) AS ids')).rows[0].ids ?? []);
    if (activated.length) this.log.warn(`countdown not confirmed or cancelled, activated: ${activated.join(', ')}`);
    const pending: string[] = await this.db.withService(async (c) => (await c.query(
      `SELECT DISTINCT n.sos_id FROM sos_notifications n JOIN sos_events s USING (sos_id) WHERE n.dispatched_at IS NULL AND s.status = 'ACTIVE' LIMIT 50`)).rows.map((r) => r.sos_id));
    for (const id of pending) await this.dispatch.dispatchSos(id);
    await this.dispatch.pushInbox();
  }

  private async run(name: string, sql: string) {
    if (!this.enabled) return;
    try { const r = await this.db.withService(async (c) => (await c.query(sql)).rows[0].r); if (name !== 'detect_overdue_journeys' || r.overdue || r.escalated) this.log.log(`${name}: ${JSON.stringify(r)}`); }
    catch (e: any) { this.log.error(`${name} failed: ${e.message}`); }
  }
}
@Module({ providers: [JobsService] })
export class JobsModule {}
