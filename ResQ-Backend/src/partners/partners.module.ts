import { Body, Controller, Get, HttpException, Module, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsNumber, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { CurrentUser } from '../common/decorators';
import { AuthUser } from '../common/types';
import { DatabaseService } from '../database/database.service';

export class ApplyPartnerDto {
  @IsString() @Length(2, 150) name!: string;
  @IsString() @Length(3, 20) category!: string;
  @IsNumber() @Min(-90) @Max(90) lat!: number;
  @IsNumber() @Min(-180) @Max(180) lng!: number;
  @IsOptional() @IsString() @Length(0, 255) address?: string;
  @IsOptional() @IsString() @Length(0, 20) phone?: string;
}
export class AvailabilityDto { @IsBoolean() isAvailable!: boolean; }

@ApiTags('partners') @ApiBearerAuth() @Controller({ path: 'partners', version: '1' })
export class PartnersController {
  constructor(private readonly db: DatabaseService) {}
  @Post() apply(@CurrentUser() u: AuthUser, @Body() b: ApplyPartnerDto) {
    return this.db.withUser(u.uid, async (c) => ({ partnerId: (await c.query('SELECT fn_apply_partner($1,$2,$3::float8,$4::float8,$5,$6) AS id', [b.name, b.category, b.lat, b.lng, b.address ?? null, b.phone ?? null])).rows[0].id, status: 'PENDING' }));
  }
  @Get('mine') mine(@CurrentUser() u: AuthUser) {
    return this.db.withUser(u.uid, async (c) => (await c.query('SELECT p.partner_id, p.status, p.is_available, p.guidelines_ack_at, pl.name FROM partner_businesses p JOIN places pl USING (place_id)')).rows
      .map((r) => ({ partnerId: r.partner_id, name: r.name, status: r.status, isAvailable: r.is_available, guidelinesAcknowledged: !!r.guidelines_ack_at })));
  }
  @Post(':id/acknowledge-guidelines') ack(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.withUser(u.uid, async (c) => { const r = await c.query('UPDATE partner_businesses SET guidelines_ack_at = COALESCE(guidelines_ack_at, now()) WHERE partner_id = $1', [id]);
      if (!r.rowCount) throw new HttpException({ code: 'NOT_FOUND', message: 'Partner not found' }, 404); return { acknowledged: true }; });
  }
  @Patch(':id/availability') avail(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: AvailabilityDto) {
    return this.db.withUser(u.uid, async (c) => { const r = await c.query('UPDATE partner_businesses SET is_available = $2 WHERE partner_id = $1', [id, b.isAvailable]);
      if (!r.rowCount) throw new HttpException({ code: 'NOT_FOUND', message: 'Partner not found' }, 404); return { isAvailable: b.isAvailable }; });
  }
}
@Module({ controllers: [PartnersController] })
export class PartnersModule {}
