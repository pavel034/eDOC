import type { Request } from 'express';

/** The signed-in user as every request sees it, loaded fresh from the database on each call. */
export interface AuthUser {
  id: number;
  username: string;
  fullName: string;
  permissions: Set<string>;
  /** 'all' when one of the user's groups grants all branches. */
  branchIds: number[] | 'all';
  homeBranchId: number | null;
  tokenPurpose: 'access' | 'password_change';
}

export interface RequestContext {
  user: AuthUser | null;
  ip?: string;
  userAgent?: string;
}

export type AuthedRequest = Request & { user?: AuthUser };

export function contextOf(req: AuthedRequest): RequestContext {
  return {
    user: req.user ?? null,
    ip: req.ip,
    userAgent: (req.headers['user-agent'] ?? '').toString().slice(0, 300),
  };
}

export function canSeeBranch(user: AuthUser, branchId: number | null | undefined): boolean {
  if (user.branchIds === 'all') return true;
  return branchId != null && user.branchIds.includes(branchId);
}
