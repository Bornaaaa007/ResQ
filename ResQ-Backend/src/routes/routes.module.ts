import { Controller, Get, Module, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { IsNumber, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { CurrentUser } from '../common/decorators';
import { AuthUser } from '../common/types';
import { RoutesService } from './routes.service';

export class RouteQueryDto {
  @Type(() => Number) @IsNumber() @Min(-90) @Max(90) fromLat!: number;
  @Type(() => Number) @IsNumber() @Min(-180) @Max(180) fromLng!: number;
  @Type(() => Number) @IsNumber() @Min(-90) @Max(90) toLat!: number;
  @Type(() => Number) @IsNumber() @Min(-180) @Max(180) toLng!: number;
}
export class GeocodeQueryDto {
  @IsString() @Length(2, 120) q!: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-90) @Max(90) lat?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-180) @Max(180) lng?: number;
}

@ApiTags('routes') @ApiBearerAuth() @Controller({ version: '1' })
export class RoutesController {
  constructor(private readonly svc: RoutesService) {}
  /** Two walking routes, fastest and safer, with scores, lighting notes and the required disclaimer. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } }) @Get('routes')
  plan(@CurrentUser() u: AuthUser, @Query() q: RouteQueryDto) { return this.svc.plan(u.uid, q); }
  @Get('routes/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u.uid, id); }
  @Throttle({ default: { limit: 20, ttl: 60_000 } }) @Get('geocode')
  geocode(@CurrentUser() _u: AuthUser, @Query() q: GeocodeQueryDto) { return this.svc.geocode(q.q, q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : undefined); }
}

@Module({ controllers: [RoutesController], providers: [RoutesService] })
export class RoutesModule {}
