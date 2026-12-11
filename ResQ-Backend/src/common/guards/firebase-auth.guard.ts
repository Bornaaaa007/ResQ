import { CanActivate, ExecutionContext, HttpException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC } from '../decorators';
import { AuthedRequest } from '../types';
import { FirebaseGateway, TokenError } from '../../firebase/firebase-admin.service';

/** Global guard. Every route is protected unless marked @Public(). The identity is the VERIFIED Firebase UID only. */
@Injectable()
export class FirebaseAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly firebase: FirebaseGateway) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    const m = typeof header === 'string' ? /^Bearer\s+([A-Za-z0-9\-_=]+\.[A-Za-z0-9\-_=]+\.[A-Za-z0-9\-_=]*)$/.exec(header) : null;
    if (!m) throw new HttpException({ code: 'AUTH_MISSING_TOKEN', message: 'Authorization: Bearer <Firebase ID token> is required' }, 401);
    try { req.user = await this.firebase.verifyIdToken(m[1]); return true; }
    catch (e) {
      if (e instanceof TokenError) throw new HttpException({ code: e.code, message: e.message }, e.code === 'AUTH_UNAVAILABLE' ? 503 : 401);
      throw e;
    }
  }
}
