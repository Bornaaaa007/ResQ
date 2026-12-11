import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators';
import { PageQuery, PingsDto, ShareLinkDto } from '../common/geo.dto';
import { AuthUser } from '../common/types';
import { EmergencyService } from '../emergency/emergency.service';
import { ExtendJourneyDto, StartJourneyDto } from './journeys.dto';
import { JourneysService } from './journeys.service';

@ApiTags('journeys') @ApiBearerAuth() @Controller({ path: 'journeys', version: '1' })
export class JourneysController {
  constructor(private readonly svc: JourneysService, private readonly emergency: EmergencyService) {}
  @Post() start(@CurrentUser() u: AuthUser, @Body() dto: StartJourneyDto) { return this.svc.start(u.uid, dto); }
  @Get('active') active(@CurrentUser() u: AuthUser) { return this.svc.active(u.uid); }
  @Get() history(@CurrentUser() u: AuthUser, @Query() q: PageQuery) { return this.svc.history(u.uid, q.limit ?? 30, q.offset ?? 0); }
  @Post(':id/extend') @HttpCode(200) extend(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: ExtendJourneyDto) { return this.svc.extend(u.uid, id, b); }
  @Post(':id/complete') @HttpCode(200) complete(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.complete(u.uid, id); }
  @Post(':id/cancel') @HttpCode(200) cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.cancel(u.uid, id); }
  @Post(':id/locations') pings(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: PingsDto) { return this.emergency.pings(u.uid, { journeyId: id }, b.pings); }
  @Post(':id/share-links') link(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: ShareLinkDto) { return this.emergency.createLink(u.uid, { journeyId: id }, b.contactId, b.minutes); }
  @Get(':id/share-links') links(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.emergency.listLinks(u.uid, { journeyId: id }); }
}
