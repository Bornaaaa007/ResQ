import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators';
import { AuthUser } from '../common/types';
import { RegisterDeviceDto, RegisterProfileDto, UpdateProfileDto, UpdateSettingsDto } from './users.dto';
import { UsersService } from './users.service';

@ApiTags('users') @ApiBearerAuth() @Controller({ path: 'users/me', version: '1' })
export class UsersController {
  constructor(private readonly users: UsersService) {}
  @Get() me(@CurrentUser() u: AuthUser) { return this.users.me(u); }
  @Put('profile') register(@CurrentUser() u: AuthUser, @Body() dto: RegisterProfileDto) { return this.users.register(u, dto); }
  @Patch() update(@CurrentUser() u: AuthUser, @Body() dto: UpdateProfileDto) { return this.users.updateProfile(u, dto); }
  @Post('sync-verification') @HttpCode(200) async sync(@CurrentUser() u: AuthUser) { await this.users.syncPhone(u); return this.users.me(u); }
  @Get('settings') settings(@CurrentUser() u: AuthUser) { return this.users.getSettings(u); }
  @Patch('settings') updateSettings(@CurrentUser() u: AuthUser, @Body() dto: UpdateSettingsDto) { return this.users.updateSettings(u, dto); }
  @Post('devices') device(@CurrentUser() u: AuthUser, @Body() dto: RegisterDeviceDto) { return this.users.registerDevice(u, dto); }
  @Delete('devices/:id') revoke(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.users.revokeDevice(u, id); }
  @Delete() remove(@CurrentUser() u: AuthUser) { return this.users.deleteAccount(u); }
}
