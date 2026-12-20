import { SetMetadata, createParamDecorator, ExecutionContext } from '@nestjs/common';
import { contextOf, type AuthedRequest } from './auth-user';

export const IS_PUBLIC = 'isPublic';
export const PERMISSIONS_KEY = 'permissions';
export const ALLOW_PASSWORD_CHANGE = 'allowPasswordChange';

/** No sign-in needed. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** The user needs every listed right. */
export const RequirePermissions = (...codes: string[]) => SetMetadata(PERMISSIONS_KEY, codes);

/** Reachable with the short-lived token given to users who must change their password first. */
export const AllowPasswordChange = () => SetMetadata(ALLOW_PASSWORD_CHANGE, true);

/** Injects the request context: signed-in user, IP and user agent, for services and the audit log. */
export const Ctx = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  contextOf(ctx.switchToHttp().getRequest<AuthedRequest>()),
);
