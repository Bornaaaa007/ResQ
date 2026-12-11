import { Controller, Get, HttpCode, Module, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { CurrentUser } from '../common/decorators';
import { AuthUser } from '../common/types';
import { DatabaseService } from '../database/database.service';

export class NotificationsQuery {
  @IsOptional() @Type(() => Boolean) @IsBoolean() unreadOnly?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number = 30;
}
const toN = (r: any) => ({ id: r.notification_id, type: r.notification_type, title: r.title, body: r.body, isRead: r.is_read, createdAt: r.created_at, readAt: r.read_at, journeyId: r.journey_id });

@ApiTags('notifications') @ApiBearerAuth() @Controller({ path: 'notifications', version: '1' })
export class NotificationsController {
  constructor(private readonly db: DatabaseService) {}
  @Get() list(@CurrentUser() u: AuthUser, @Query() q: NotificationsQuery) {
    return this.db.withUser(u.uid, async (c) => {
      const items = (await c.query(`SELECT * FROM notifications WHERE ($1::boolean IS NOT TRUE OR is_read = false) ORDER BY created_at DESC LIMIT $2`, [q.unreadOnly ?? false, q.limit ?? 30])).rows.map(toN);
      const unread = (await c.query('SELECT count(*)::int AS n FROM notifications WHERE is_read = false')).rows[0].n;
      return { items, unreadCount: unread };
    });
  }
  @Post('read-all') @HttpCode(200) readAll(@CurrentUser() u: AuthUser) {
    return this.db.withUser(u.uid, async (c) => ({ updated: (await c.query('UPDATE notifications SET is_read = true, read_at = now() WHERE is_read = false')).rowCount }));
  }
  @Post(':id/read') @HttpCode(200) read(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.db.withUser(u.uid, async (c) => ({ updated: (await c.query('UPDATE notifications SET is_read = true, read_at = COALESCE(read_at, now()) WHERE notification_id = $1', [id])).rowCount }));
  }
}
@Module({ controllers: [NotificationsController] })
export class NotificationsModule {}
