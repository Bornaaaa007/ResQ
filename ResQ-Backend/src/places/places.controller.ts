import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators';
import { AuthUser } from '../common/types';
import { NearbyQuery, PlaceQuery } from './places.dto';
import { PlacesService } from './places.service';

@ApiTags('places') @ApiBearerAuth() @Controller({ path: 'places', version: '1' })
export class PlacesController {
  constructor(private readonly svc: PlacesService) {}
  /** Verified help zones only, nearest first (blueprint Q1). */
  @Get('nearby') nearby(@CurrentUser() u: AuthUser, @Query() q: NearbyQuery) { return this.svc.nearby(u.uid, q); }
  @Get(':id') one(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Query() q: PlaceQuery) { return this.svc.one(u.uid, id, q); }
}
