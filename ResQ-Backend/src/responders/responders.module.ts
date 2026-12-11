import { Body, Controller, Get, HttpCode, Module, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsNumber, IsOptional, Max, Min } from 'class-validator';
import { CurrentUser } from '../common/decorators';
import { AuthUser } from '../common/types';
import { DatabaseService } from '../database/database.service';

export class ApplyResponderDto { /** explicit opt-in consent */ @IsBoolean() consent!: boolean; }
export class DutyDto {
  @IsBoolean() onDuty!: boolean;
  @IsOptional() @IsNumber() @Min(-90) @Max(90) lat?: number;
  @IsOptional() @IsNumber() @Min(-180) @Max(180) lng?: number;
  @IsOptional() @IsInt() @Min(200) @Max(3000) radiusM?: number;
}

@ApiTags('responders') @ApiBearerAuth() @Controller({ path: 'responders', version: '1' })
export class RespondersController {
  constructor(private readonly db: DatabaseService) {}
  @Post('apply') @HttpCode(201) apply(@CurrentUser() u: AuthUser, @Body() b: ApplyResponderDto) {
    return this.db.withUser(u.uid, async (c) => { await c.query('SELECT fn_apply_responder($1)', [b.consent]); return { status: 'APPLIED' }; });
  }
  @Get('me') me(@CurrentUser() u: AuthUser) {
    return this.db.withUser(u.uid, async (c) => {
      const r = (await c.query('SELECT status, is_on_duty, max_radius_m, consent_at, verified_at FROM responder_profiles WHERE user_id = $1', [u.uid])).rows[0];
      return r ? { status: r.status, onDuty: r.is_on_duty, maxRadiusM: r.max_radius_m, consentAt: r.consent_at, verifiedAt: r.verified_at } : { status: null };
    });
  }
  /** Location is stored only while on duty and is treated as unavailable after 10 minutes. */
  @Put('me/duty') duty(@CurrentUser() u: AuthUser, @Body() b: DutyDto) {
    return this.db.withUser(u.uid, async (c) => { await c.query('SELECT fn_set_responder_duty($1,$2::float8,$3::float8,$4::int)', [b.onDuty, b.lat ?? null, b.lng ?? null, b.radiusM ?? null]); return { onDuty: b.onDuty }; });
  }
}
@Module({ controllers: [RespondersController] })
export class RespondersModule {}
