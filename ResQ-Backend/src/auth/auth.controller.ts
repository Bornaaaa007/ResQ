import { Body, Controller, Delete, HttpCode, Ip, Headers, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators';
import { AuthUser } from '../common/types';
import { DatabaseService } from '../database/database.service';
import { FirebaseGateway } from '../firebase/firebase-admin.service';
import { CreateSessionDto } from './auth.dto';

@ApiTags('auth') @ApiBearerAuth() @Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(private readonly db: DatabaseService, private readonly firebase: FirebaseGateway) {}

  /** Records session METADATA (device, ip, expiry). Firebase owns the credentials; nothing secret is stored. */
  @Post('session') @HttpCode(201)
  async open(@CurrentUser() u: AuthUser, @Body() dto: CreateSessionDto, @Ip() ip: string, @Headers('user-agent') ua?: string) {
    return this.db.withUser(u.uid, async (c) => {
      const r = await c.query(
        `INSERT INTO auth_sessions (user_id, device_id, expires_at, ip_address, user_agent)
         VALUES ($1, $2, to_timestamp($3), $4::inet, left($5, 200)) RETURNING session_id, issued_at, expires_at`,
        [u.uid, dto.deviceId ?? null, u.exp, ip && /^[0-9a-f:.]+$/i.test(ip) ? ip : null, ua ?? null]);
      return { sessionId: r.rows[0].session_id, issuedAt: r.rows[0].issued_at, expiresAt: r.rows[0].expires_at };
    });
  }

  /** Logout everywhere: marks sessions revoked AND revokes the Firebase refresh tokens (checked on every request). */
  @Delete('session') @HttpCode(200)
  async close(@CurrentUser() u: AuthUser) {
    const n = await this.db.withUser(u.uid, async (c) => (await c.query('UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [u.uid])).rowCount);
    await this.firebase.revokeRefreshTokens(u.uid);
    return { revokedSessions: n };
  }
}
