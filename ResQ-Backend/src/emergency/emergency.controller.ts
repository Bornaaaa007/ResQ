import { VERSION_NEUTRAL, Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { CurrentUser, Public } from '../common/decorators';
import { PageQuery, PingsDto, ShareLinkDto } from '../common/geo.dto';
import { AuthUser } from '../common/types';
import { AckDto, CheckinDto, EndSosDto, ResolveSosDto, SmsSentDto, StartSosDto } from './emergency.dto';
import { EmergencyService } from './emergency.service';
import { SHARE_PAGE, SHARE_PAGE_CSP } from './share-page';

@ApiTags('sos') @ApiBearerAuth() @Controller({ path: 'sos', version: '1' })
export class SosController {
  constructor(private readonly svc: EmergencyService) {}

  /** 201 when created, 200 when the same clientEventId is replayed. */
  @Post() async start(@CurrentUser() u: AuthUser, @Body() dto: StartSosDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.start(u.uid, dto); res.status(r.created ? 201 : 200); return r;
  }
  @Get('active') active(@CurrentUser() u: AuthUser) { return this.svc.active(u.uid).then((s) => ({ sos: s })); }
  @Get() history(@CurrentUser() u: AuthUser, @Query() q: PageQuery) { return this.svc.history(u.uid, q.limit, q.offset); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u.uid, id); }
  @Post(':id/activate') @HttpCode(200) activate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.activate(u.uid, id); }
  @Post(':id/cancel') @HttpCode(200) cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: EndSosDto) { return this.svc.cancel(u.uid, id, b.note); }
  @Post(':id/resolve') @HttpCode(200) resolve(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: ResolveSosDto) { return this.svc.resolve(u.uid, id, b.note, b.falseAlarm); }
  @Post(':id/locations') pings(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: PingsDto) { return this.svc.pings(u.uid, { sosId: id }, b.pings); }
  @Post(':id/share-links') link(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: ShareLinkDto) { return this.svc.createLink(u.uid, { sosId: id }, b.contactId, b.minutes); }
  /** Circle-wide live link + recipients for the SMS the app sends from the user's own phone. */
  @Post(':id/circle-link') circleLink(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.circleLink(u.uid, id); }
  @Post(':id/sms-sent') @HttpCode(200) smsSent(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: SmsSentDto) { return this.svc.smsSent(u.uid, id, b.contactIds); }
  /** Wellbeing check-in after the SOS ended. */
  @Post(':id/checkin') @HttpCode(200) checkin(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: CheckinDto) { return this.svc.checkin(u.uid, id, b.feeling); }
  @Get(':id/trail') trail(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.trail(u.uid, id); }
  @Get(':id/share-links') links(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.listLinks(u.uid, { sosId: id }); }
}

@ApiTags('share') @ApiBearerAuth() @Controller({ path: 'share-links', version: '1' })
export class ShareLinksController {
  constructor(private readonly svc: EmergencyService) {}
  @Delete(':id') revoke(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.revokeLink(u.uid, id); }
}

/** Public, unauthenticated, strictly rate limited. Exposes only the latest point of the shared context. */
@ApiTags('share') @Controller({ version: '1' })
export class PublicShareController {
  constructor(private readonly svc: EmergencyService) {}
  @Public() @Throttle({ default: { limit: 30, ttl: 60_000 } }) @Get('share/:token') @Header('Cache-Control', 'no-store') @Header('Referrer-Policy', 'no-referrer')
  view(@Param('token') token: string) { return this.svc.viewLink(token); }

  /** "I'm on my way" from the contact's page (sequence diagram: acknowledge -> updateStatus(ACKNOWLEDGED)). */
  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } }) @Post('share/:token/ack') @HttpCode(200)
  ack(@Param('token') token: string, @Body() b: AckDto) { return this.svc.ack(token, b.contactId); }
}

@ApiTags('share') @Controller({ path: 's', version: VERSION_NEUTRAL })
export class SharePageController {
  @Public() @Throttle({ default: { limit: 30, ttl: 60_000 } }) @Get(':token')
  page(@Res() res: Response) {
    res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex',
      'Content-Security-Policy': SHARE_PAGE_CSP });
    res.send(SHARE_PAGE);
  }
}
