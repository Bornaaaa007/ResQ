import { CanActivate, ExecutionContext, HttpException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSION } from '../decorators';
import { AuthedRequest } from '../types';
import { DatabaseService } from '../../database/database.service';

/** RBAC check against the database (roles/permissions tables), so revoking a role takes effect immediately. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly db: DatabaseService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const need = this.reflector.getAllAndOverride<string>(PERMISSION, [ctx.getHandler(), ctx.getClass()]);
    if (!need) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.user) return false;
    const ok = await this.db.withUser(req.user.uid, async (c) => (await c.query('SELECT fn_has_permission($1) AS ok', [need])).rows[0].ok);
    if (!ok) throw new HttpException({ code: 'FORBIDDEN', message: `Requires permission ${need}` }, 403);
    return true;
  }
}
