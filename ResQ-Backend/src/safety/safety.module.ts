import { Controller, Get, HttpException, Module, Param, ParseIntPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators';
import { AuthUser } from '../common/types';
import { DatabaseService } from '../database/database.service';

/** Required wording (blueprint 8.1). The API never returns a binary safe/unsafe verdict. */
export const SAFETY_DISCLAIMER = 'Safety score is an estimation based on available information and does not guarantee personal safety.';

@ApiTags('safety') @ApiBearerAuth() @Controller({ path: 'safety', version: '1' })
export class SafetyController {
  constructor(private readonly db: DatabaseService) {}

  /** The active, versioned factor weights behind every score. */
  @Get('config') config(@CurrentUser() u: AuthUser) {
    return this.db.withUser(u.uid, async (c) => {
      const cfg = (await c.query('SELECT config_id, name, version FROM safety_weight_configs WHERE is_active')).rows[0];
      if (!cfg) throw new HttpException({ code: 'CONFIG_MISSING', message: 'No active safety configuration' }, 503);
      const items = (await c.query('SELECT f.code, f.name, i.weight FROM safety_weight_config_items i JOIN safety_factors f USING (factor_id) WHERE i.config_id = $1 ORDER BY i.weight DESC', [cfg.config_id])).rows;
      return { name: cfg.name, version: cfg.version, factors: items.map((i) => ({ code: i.code, name: i.name, weight: Number(i.weight) })), disclaimer: SAFETY_DISCLAIMER };
    });
  }

  /** Score of one road segment for the current Bangladesh time band, with confidence and the factor breakdown. */
  @Get('segments/:id/score') score(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.db.withUser(u.uid, async (c) => {
      const s = (await c.query(
        `SELECT s.score_id, s.safety_score, s.data_confidence, l.level, tb.code AS time_band FROM v_segment_current_score v
           JOIN time_bands tb ON tb.code = v.time_band
           JOIN segment_safety_scores s ON s.segment_id = v.segment_id AND s.time_band_id = tb.time_band_id
           JOIN v_score_level l ON l.score_id = s.score_id
          WHERE v.segment_id = $1`, [id])).rows[0];
      if (!s) throw new HttpException({ code: 'NOT_FOUND', message: 'No score is available for this segment yet' }, 404);
      const f = (await c.query('SELECT sf.code, sf.name, x.normalized_value FROM segment_score_factors x JOIN safety_factors sf USING (factor_id) WHERE x.score_id = $1 ORDER BY sf.factor_id', [s.score_id])).rows;
      return { segmentId: id, timeBand: s.time_band, score: s.safety_score, dataConfidence: Number(s.data_confidence), level: s.level,
               factors: f.map((x) => ({ code: x.code, name: x.name, value: Number(x.normalized_value) })), disclaimer: SAFETY_DISCLAIMER };
    });
  }
}
@Module({ controllers: [SafetyController] })
export class SafetyModule {}
