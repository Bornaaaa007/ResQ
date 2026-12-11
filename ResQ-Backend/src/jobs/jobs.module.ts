import { Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AppConfig } from '../config/configuration';
import { DatabaseService } from '../database/database.service';

/** Blueprint 11.3 jobs. Safe to run on several instances: the SQL uses FOR UPDATE SKIP LOCKED / idempotent deletes. */
@Injectable()
export class JobsService {
  private readonly log = new Logger('Jobs');
  private readonly enabled: boolean;
  constructor(private readonly db: DatabaseService, config: ConfigService) { this.enabled = config.getOrThrow<AppConfig>('app').enableScheduler; }

  @Cron(CronExpression.EVERY_MINUTE) async overdue() { await this.run('detect_overdue_journeys', 'SELECT fn_detect_overdue_journeys() AS r'); }
  @Cron('15 3 * * *', { timeZone: 'Asia/Dhaka' }) async purge() { await this.run('purge_expired', 'SELECT fn_purge_expired() AS r'); }
  @Cron('30 3 * * *', { timeZone: 'Asia/Dhaka' }) async scores() {
    await this.run('recompute_scores', `SELECT sum(fn_compute_segment_scores(time_band_id))::int AS r FROM time_bands WHERE EXISTS (SELECT 1 FROM safety_weight_configs WHERE is_active)`);
  }
  private async run(name: string, sql: string) {
    if (!this.enabled) return;
    try { const r = await this.db.withService(async (c) => (await c.query(sql)).rows[0].r); if (name !== 'detect_overdue_journeys' || r.overdue || r.escalated) this.log.log(`${name}: ${JSON.stringify(r)}`); }
    catch (e: any) { this.log.error(`${name} failed: ${e.message}`); }
  }
}
@Module({ providers: [JobsService] })
export class JobsModule {}
