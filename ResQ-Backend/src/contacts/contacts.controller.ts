import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators';
import { AuthUser } from '../common/types';
import { CreateContactDto, PriorityDto, UpdateContactDto } from './contacts.dto';
import { ContactsService } from './contacts.service';

@ApiTags('contacts') @ApiBearerAuth() @Controller({ path: 'contacts', version: '1' })
export class ContactsController {
  constructor(private readonly svc: ContactsService) {}
  @Get() list(@CurrentUser() u: AuthUser) { return this.svc.list(u.uid); }
  @Post() create(@CurrentUser() u: AuthUser, @Body() dto: CreateContactDto) { return this.svc.create(u.uid, dto); }
  @Patch(':id') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateContactDto) { return this.svc.update(u.uid, id, dto); }
  @Patch(':id/priority') priority(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PriorityDto) { return this.svc.setPriority(u.uid, id, dto.priority); }
  @Delete(':id') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(u.uid, id); }
}
