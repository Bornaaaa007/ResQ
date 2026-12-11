import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentUser } from '../common/decorators';
import { PageQuery } from '../common/geo.dto';
import { AuthUser } from '../common/types';
import { FlagDto, MediaDto, PublicQuery, SubmitReportDto, UpdateReportDto, UploadUrlDto, VoteDto } from './reports.dto';
import { ReportsService } from './reports.service';

@ApiTags('reports') @ApiBearerAuth() @Controller({ path: 'reports', version: '1' })
export class ReportsController {
  constructor(private readonly svc: ReportsService) {}
  @Get('categories') categories(@CurrentUser() u: AuthUser) { return this.svc.categories(u.uid); }
  /** Verified reports only, location fuzzed to ~50 m, no reporter data. */
  @Get('public/nearby') publicNearby(@CurrentUser() u: AuthUser, @Query() q: PublicQuery) { return this.svc.publicNearby(u.uid, q); }
  /** 201 created, 200 when the same clientReportId is replayed. */
  @Post() async submit(@CurrentUser() u: AuthUser, @Body() dto: SubmitReportDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.submit(u.uid, dto); res.status(r.created ? 201 : 200); return r;
  }
  @Get() mine(@CurrentUser() u: AuthUser, @Query() q: PageQuery) { return this.svc.mine(u.uid, q.limit, q.offset); }
  @Get(':id') one(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.one(u.uid, id); }
  @Patch(':id') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateReportDto) { return this.svc.update(u.uid, id, dto); }
  /** Step 1 of a photo: a one-time upload URL into the private bucket. Step 2: PUT the file there. Step 3: POST :id/media. */
  @Post(':id/media/upload-url') uploadUrl(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UploadUrlDto) { return this.svc.uploadUrl(u.uid, id, dto.mimeType); }
  @Post(':id/media') media(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MediaDto) { return this.svc.addMedia(u.uid, id, dto); }
  @Post(':id/vote') vote(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoteDto) { return this.svc.vote(u.uid, id, dto.vote); }
  @Post(':id/flag') flag(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FlagDto) { return this.svc.flag(u.uid, id, dto); }
}
