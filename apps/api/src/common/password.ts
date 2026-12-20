import { BadRequestException } from '@nestjs/common';
import * as crypto from 'crypto';

export function checkPasswordPolicy(password: string, minLength: number): void {
  if (typeof password !== 'string' || password.length < minLength) {
    throw new BadRequestException(`Password must be at least ${minLength} characters`);
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new BadRequestException('Password must contain letters and numbers');
  }
}

export function newToken(): { token: string; hash: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}
