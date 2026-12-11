import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { AuthedRequest, AuthUser } from '../types';

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const PERMISSION = 'permission';
/** Route needs this RBAC permission; the DATABASE decides (fn_has_permission), not a token claim. */
export const RequirePermission = (code: string) => SetMetadata(PERMISSION, code);
export const CurrentUser = createParamDecorator((_d: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest<AuthedRequest>().user);
