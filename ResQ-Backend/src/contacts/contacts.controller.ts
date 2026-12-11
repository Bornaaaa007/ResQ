import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Res, VERSION_NEUTRAL } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Public } from '../common/decorators';
import { AuthUser } from '../common/types';
import { AcceptInviteDto, CreateContactDto, PriorityDto, UpdateContactDto } from './contacts.dto';
import { INVITE_PAGE, INVITE_PAGE_CSP } from './invite-page';
import { ContactsService } from './contacts.service';

@ApiTags('contacts') @ApiBearerAuth() @Controller({ path: 'contacts', version: '1' })
export class ContactsController {
  constructor(private readonly svc: ContactsService) {}
  @Get() list(@CurrentUser() u: AuthUser) { return this.svc.list(u.uid); }
  @Post() create(@CurrentUser() u: AuthUser, @Body() dto: CreateContactDto) { return this.svc.create(u.uid, dto); }
  @Patch(':id') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateContactDto) { return this.svc.update(u.uid, id, dto); }
  @Patch(':id/priority') priority(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PriorityDto) { return this.svc.setPriority(u.uid, id, dto.priority); }
  @Delete(':id') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(u.uid, id); }
  /** Invite link + SMS text for the user's own phone to send (free). */
  @Throttle({ default: { limit: 10, ttl: 60_000 } }) @Post(':id/invite') invite(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.invite(u.uid, id); }
}

@ApiTags('contacts') @Controller({ path: 'invites', version: '1' })
export class InvitesController {
  constructor(private readonly svc: ContactsService) {}
  /** Public: the inviter's first name for the invite page / accept screen. */
  @Public() @Throttle({ default: { limit: 20, ttl: 60_000 } }) @Get(':token') view(@Param('token') token: string) { return this.svc.viewInvite(token); }
  @ApiBearerAuth() @Throttle({ default: { limit: 10, ttl: 60_000 } }) @Post('accept') @HttpCode(200)
  accept(@CurrentUser() u: AuthUser, @Body() b: AcceptInviteDto) { return this.svc.acceptInvite(u.uid, b.token); }
}

/** Public page behind the SMS link: https://<server>/i/<token>. Static HTML; it asks the API for the first name. */
@ApiTags('contacts') @Controller({ path: 'i', version: VERSION_NEUTRAL })
export class InvitePageController {
  @Public() @Throttle({ default: { limit: 30, ttl: 60_000 } }) @Get(':token')
  page(@Res() res: Response) {
    res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex',
      'Content-Security-Policy': INVITE_PAGE_CSP });
    res.send(INVITE_PAGE);
  }
}
