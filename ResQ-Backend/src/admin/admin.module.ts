import { Body, Controller, Delete, Get, HttpCode, HttpException, Module, Param, ParseIntPipe, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';
import { CurrentUser, RequirePermission } from '../common/decorators';
import { AuthUser } from '../common/types';
import { DatabaseService } from '../database/database.service';

export class ReviewDto {
  @IsEnum(['START_REVIEW', 'VERIFY', 'REJECT', 'DUPLICATE']) decision!: string;
  @IsOptional() @IsString() @Length(1, 255) reason?: string;
  @IsOptional() @IsUUID() duplicateOf?: string;
}
export class FlagDecisionDto { @IsEnum(['UPHELD', 'DISMISSED']) status!: string; }
export class RoleDto { @IsEnum(['USER', 'RESPONDER', 'PARTNER', 'MODERATOR', 'ADMIN']) role!: string; }
export class StatusDto { @IsEnum(['ACTIVE', 'SUSPENDED']) status!: string; @IsString() @Length(3, 200) reason!: string; }
export class DecisionDto { @IsEnum(['VERIFIED', 'SUSPENDED', 'REJECTED']) status!: string; }
export class RecomputeDto { @IsInt() @Min(1) timeBandId!: number; }
export class AuditQuery { @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number = 50; @IsOptional() @IsString() action?: string; }

/**
 * Staff endpoints. Two independent gates: PermissionsGuard (fn_has_permission) AND the database function / RLS policy
 * behind each call, so a bug here still cannot exceed the role's rights. Nothing here can read SOS locations, contacts or evidence.
 */
@ApiTags('admin') @ApiBearerAuth() @Controller({ path: 'admin', version: '1' })
export class AdminController {
  constructor(private readonly db: DatabaseService) {}

  @Get('moderation/queue') @RequirePermission('report.review')
  queue(@CurrentUser() u: AuthUser) { return this.db.withUser(u.uid, async (c) => (await c.query('SELECT * FROM v_moderation_queue ORDER BY created_at LIMIT 100')).rows); }

  @Post('reports/:id/review') @HttpCode(200)
  review(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: ReviewDto) {
    return this.db.withUser(u.uid, async (c) => (await c.query('SELECT fn_review_report($1::uuid,$2,$3,$4::uuid) AS r', [id, b.decision, b.reason ?? null, b.duplicateOf ?? null])).rows[0].r);
  }

  @Get('flags') @RequirePermission('flag.handle')
  flags(@CurrentUser() u: AuthUser) { return this.db.withUser(u.uid, async (c) => (await c.query(`SELECT flag_id, report_id, sos_id, target_user_id, reason_code, details, status, created_at FROM abuse_flags WHERE status = 'OPEN' ORDER BY created_at LIMIT 100`)).rows); }

  @Post('flags/:id/handle') @HttpCode(200)
  handleFlag(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() b: FlagDecisionDto) {
    return this.db.withUser(u.uid, async (c) => { await c.query('SELECT fn_handle_flag($1::bigint,$2)', [id, b.status]); return { flagId: id, status: b.status }; });
  }

  @Get('stats') @RequirePermission('stats.view')
  stats(@CurrentUser() u: AuthUser) { return this.db.withUser(u.uid, async (c) => (await c.query('SELECT * FROM v_admin_stats ORDER BY week DESC, reports DESC')).rows); }

  @Get('audit') @RequirePermission('audit.view')
  audit(@CurrentUser() u: AuthUser, @Query() q: AuditQuery) {
    return this.db.withUser(u.uid, async (c) => (await c.query('SELECT audit_id, actor_user_id, action, entity_type, entity_id, details, created_at FROM audit_logs WHERE ($1::text IS NULL OR action = $1) ORDER BY audit_id DESC LIMIT $2', [q.action ?? null, q.limit ?? 50])).rows);
  }

  @Post('users/:uid/roles') @HttpCode(200) @RequirePermission('role.grant')
  grant(@CurrentUser() u: AuthUser, @Param('uid') target: string, @Body() b: RoleDto) { return this.db.withUser(u.uid, async (c) => { await c.query('SELECT fn_grant_role($1,$2)', [target, b.role]); return { granted: b.role }; }); }
  @Delete('users/:uid/roles/:role') @RequirePermission('role.grant')
  revoke(@CurrentUser() u: AuthUser, @Param('uid') target: string, @Param('role') role: string) { return this.db.withUser(u.uid, async (c) => { await c.query('SELECT fn_revoke_role($1,$2)', [target, role]); return { revoked: role }; }); }
  @Post('users/:uid/status') @HttpCode(200) @RequirePermission('user.suspend')
  status(@CurrentUser() u: AuthUser, @Param('uid') target: string, @Body() b: StatusDto) { return this.db.withUser(u.uid, async (c) => { await c.query('SELECT fn_set_account_status($1,$2,$3)', [target, b.status, b.reason]); return { status: b.status }; }); }

  @Post('responders/:uid/decision') @HttpCode(200) @RequirePermission('responder.approve')
  responder(@CurrentUser() u: AuthUser, @Param('uid') target: string, @Body() b: DecisionDto) {
    if (b.status === 'REJECTED') throw new HttpException({ code: 'INVALID_INPUT', message: 'Use VERIFIED or SUSPENDED for responders' }, 422);
    return this.db.withUser(u.uid, async (c) => { await c.query('SELECT fn_decide_responder($1,$2)', [target, b.status]); return { status: b.status }; });
  }
  @Post('partners/:id/decision') @HttpCode(200) @RequirePermission('partner.approve')
  partner(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: DecisionDto) { return this.db.withUser(u.uid, async (c) => { await c.query('SELECT fn_decide_partner($1::uuid,$2)', [id, b.status]); return { status: b.status }; }); }

  /** Re-runs the scoring job for one time band (config.manage). */
  @Post('safety/recompute') @HttpCode(200) @RequirePermission('config.manage')
  recompute(@CurrentUser() u: AuthUser, @Body() b: RecomputeDto) {
    return this.db.withService(async (c) => ({ segmentsScored: (await c.query('SELECT fn_compute_segment_scores($1::smallint) AS n', [b.timeBandId])).rows[0].n }));
  }
}
@Module({ controllers: [AdminController] })
export class AdminModule {}
