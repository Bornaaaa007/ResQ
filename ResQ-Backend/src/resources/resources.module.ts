import { Controller, Get, Module, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { CurrentUser } from '../common/decorators';
import { AuthUser } from '../common/types';
import { DatabaseService } from '../database/database.service';

class ResourcesQuery { @IsOptional() @IsEnum(['ARTICLE', 'HELPLINE', 'REPORT_CHANNEL', 'INSTRUCTION']) type?: string; }

@ApiTags('resources') @ApiBearerAuth() @Controller({ path: 'resources', version: '1' })
export class ResourcesController {
  constructor(private readonly db: DatabaseService) {}
  /** Published, bilingual Cyber Safety Center content. Contact details appear only after staff verified and published them. */
  @Get() list(@CurrentUser() u: AuthUser, @Query() q: ResourcesQuery) {
    return this.db.withUser(u.uid, async (c) => (await c.query('SELECT * FROM safety_resources WHERE ($1::text IS NULL OR resource_type = $1) ORDER BY topic, resource_id', [q.type ?? null])).rows.map((r) => ({
      id: r.resource_id, type: r.resource_type, topic: r.topic, titleEn: r.title_en, titleBn: r.title_bn, bodyEn: r.body_en, bodyBn: r.body_bn,
      phone: r.contact_phone, url: r.url, offlineCached: r.is_offline_cached, updatedAt: r.updated_at })));
  }
}
@Module({ controllers: [ResourcesController] })
export class ResourcesModule {}
