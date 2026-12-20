import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { AccessService } from './access.service';
import type { AuthedRequest } from './auth-user';
import { ALLOW_PASSWORD_CHANGE, IS_PUBLIC, PERMISSIONS_KEY } from './decorators';

/**
 * Global guard. Every route needs a valid token unless marked @Public, and the
 * rights named by @RequirePermissions. Rules live here, in the API, so no screen can skip them.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly access: AccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw new UnauthorizedException('Please sign in');

    let payload: { sub: number; purpose: 'access' | 'password_change' };
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch {
      throw new UnauthorizedException('Your session has ended. Please sign in again.');
    }

    const user = await this.access.load(payload.sub, payload.purpose);
    if (!user) throw new UnauthorizedException('Your account is locked or inactive');
    req.user = user;

    if (payload.purpose === 'password_change' && !this.reflector.getAllAndOverride<boolean>(ALLOW_PASSWORD_CHANGE, targets)) {
      throw new ForbiddenException('You must change your password before continuing');
    }

    const needed = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, targets) ?? [];
    const missing = needed.filter((p) => !user.permissions.has(p));
    if (missing.length) throw new ForbiddenException(`You do not have the right to do this (${missing.join(', ')})`);
    return true;
  }
}
