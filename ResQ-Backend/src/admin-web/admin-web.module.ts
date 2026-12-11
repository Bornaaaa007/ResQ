import { Body, Controller, Get, Header, HttpCode, Module, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query, Res, VERSION_NEUTRAL } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsEnum, IsNumber, IsOptional, IsString, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { Response } from 'express';
import { CurrentUser, Public, RequirePermission } from '../common/decorators';
import { AuthUser } from '../common/types';
import { AppConfig } from '../config/configuration';
import { DatabaseService } from '../database/database.service';
import { ReportsModule } from '../reports/reports.module';
import { StorageService } from '../reports/storage.service';
import { ADMIN_PAGE, ADMIN_PAGE_CSP } from './admin-page';

export class PlaceDto {
  @IsString() @Length(2, 150) name!: string;
  @IsString() @Matches(/^[A-Z_]{3,20}$/) category!: string;
  @IsNumber() @Min(-90) @Max(90) lat!: number;
  @IsNumber() @Min(-180) @Max(180) lng!: number;
  @IsOptional() @IsString() @Length(0, 255) address?: string;
  @IsOptional() @IsString() @Length(0, 20) phone?: string;
  @IsOptional() @IsBoolean() is24h?: boolean;
  @IsBoolean() verified!: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
}
export class PlacesQuery {
  @IsOptional() @IsEnum(['VERIFIED', 'UNVERIFIED']) status?: string;
  @IsOptional() @IsString() @Length(0, 60) q?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(500) limit?: number = 100;
}
export class WeightItem { @IsString() @Matches(/^[A-Z_]{3,30}$/) code!: string; @IsNumber() @Min(0) @Max(100) weight!: number; }
export class WeightsDto { @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => WeightItem) items!: WeightItem[]; }

const PERMS = ['report.review', 'report.verify', 'report.reject', 'flag.handle', 'stats.view', 'audit.view', 'place.manage', 'config.manage', 'role.grant', 'user.suspend', 'responder.approve', 'partner.approve'];

/** Moderator / admin web console at /admin-console. The page holds no data; every call is authorised by the API and the database. */
@ApiTags('admin') @Controller({ path: 'admin-console', version: VERSION_NEUTRAL })
export class AdminPageController {
  @Public() @Get()
  page(@Res() res: Response) {
    res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': ADMIN_PAGE_CSP });
    res.send(ADMIN_PAGE);
  }
}

@ApiTags('admin') @Controller({ version: '1' })
export class AdminWebConfigController {
  constructor(private readonly config: ConfigService) {}
  /** Public Firebase WEB config (these values are not secrets; they identify the project to the sign-in SDK). */
  @Public() @Get('admin-web/config') @Header('Cache-Control', 'no-store')
  cfg() { const w = this.config.getOrThrow<AppConfig>('app').adminWeb; return { configured: !!w.apiKey, apiKey: w.apiKey, authDomain: w.authDomain, projectId: w.projectId }; }
}

@ApiTags('admin') @ApiBearerAuth() @Controller({ path: 'admin', version: '1' })
export class AdminToolsController {
  constructor(private readonly db: DatabaseService, private readonly storage: StorageService) {}

  /** Which staff permissions the signed-in user has (the console shows only those tabs). */
  @Get('me/permissions') perms(@CurrentUser() u: AuthUser) {
    return this.db.withUser(u.uid, async (c) => {
      const r = (await c.query('SELECT code, fn_has_permission(code) AS ok FROM unnest($1::text[]) AS code', [PERMS])).rows;
      return { uid: u.uid, email: u.email ?? null, permissions: r.filter((x) => x.ok).map((x) => x.code) };
    });
  }

  /** Short-lived links to the photos of a report under review (private bucket). */
  @Get('reports/:id/media') @RequirePermission('report.review')
  async media(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const rows = await this.db.withService(async (c) => (await c.query(`SELECT m.media_id, m.storage_key, m.mime_type FROM report_media m JOIN incident_reports r USING (report_id)
        WHERE m.report_id = $1 AND r.status IN ('SUBMITTED','UNDER_REVIEW') ORDER BY m.uploaded_at`, [id])).rows);
    if (!this.storage.configured) return rows.map((r) => ({ mediaId: r.media_id, url: null, note: 'Storage is not configured' }));
    return Promise.all(rows.map(async (r) => ({ mediaId: r.media_id, mimeType: r.mime_type, url: await this.storage.signedDownload(r.storage_key, 300) })));
  }

  @Get('places') @RequirePermission('place.manage')
  places(@CurrentUser() u: AuthUser, @Query() q: PlacesQuery) {
    return this.db.withUser(u.uid, async (c) => (await c.query(
      `SELECT p.place_id, p.name, c.code AS category, ST_Y(p.location::geometry) AS lat, ST_X(p.location::geometry) AS lng, p.address, p.phone, p.is_24h,
              p.verification_status, p.verified_at, p.source, p.is_active, p.is_synthetic
         FROM places p JOIN place_categories c USING (category_id)
        WHERE c.kind = 'HELP' AND ($1::text IS NULL OR p.verification_status = $1) AND ($2::text IS NULL OR p.name ILIKE '%' || $2 || '%')
        ORDER BY p.updated_at DESC LIMIT $3`, [q.status ?? null, q.q?.trim() || null, q.limit ?? 100])).rows);
  }
  @Post('places') @RequirePermission('place.manage')
  create(@CurrentUser() u: AuthUser, @Body() b: PlaceDto) { return this.save(u, null, b); }
  @Put('places/:id') @RequirePermission('place.manage')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() b: PlaceDto) { return this.save(u, id, b); }
  private save(u: AuthUser, id: number | null, b: PlaceDto) {
    return this.db.withUser(u.uid, async (c) => ({ placeId: (await c.query('SELECT fn_admin_save_place($1::bigint,$2,$3,$4::float8,$5::float8,$6,$7,$8,$9,$10) AS id',
      [id, b.name, b.category, b.lat, b.lng, b.address ?? null, b.phone ?? null, b.is24h ?? null, b.verified, b.active ?? null])).rows[0].id }));
  }

  @Get('safety/weights') @RequirePermission('config.manage')
  weights(@CurrentUser() u: AuthUser) {
    return this.db.withUser(u.uid, async (c) => {
      const cfg = (await c.query('SELECT config_id, name, version FROM safety_weight_configs WHERE is_active')).rows[0];
      const items = (await c.query(`SELECT f.code, f.name, COALESCE(i.weight, 0)::float AS weight FROM safety_factors f
          LEFT JOIN safety_weight_config_items i ON i.factor_id = f.factor_id AND i.config_id = $1 ORDER BY f.factor_id`, [cfg?.config_id ?? null])).rows;
      return { config: cfg ?? null, items };
    });
  }
  @Put('safety/weights') @HttpCode(200) @RequirePermission('config.manage')
  setWeights(@CurrentUser() u: AuthUser, @Body() b: WeightsDto) {
    return this.db.withUser(u.uid, async (c) => (await c.query('SELECT fn_admin_set_weights($1::jsonb) AS r', [JSON.stringify(b.items)])).rows[0].r);
  }
}

@Module({ imports: [ReportsModule], controllers: [AdminPageController, AdminWebConfigController, AdminToolsController] })
export class AdminWebModule {}
