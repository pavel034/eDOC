import type { AddressInfo } from 'net';
import { JwtService } from '@nestjs/jwt';
import type { Knex } from 'knex';
import { createApp } from '../bootstrap';

export type Json = Record<string, any>;

export interface InProcessApi {
  /** Calls the API as this user, with all its rights, rules and validation. Throws on any error status. */
  as(username: string, method: string, path: string, body?: unknown): Promise<Json>;
  close(): Promise<void>;
}

/**
 * Starts the API inside this process on a free local port, for command-line loaders (demo data, data migration).
 * Each call carries a short-lived token for a named, active user, so records are entered and verified exactly as in the app.
 */
export async function startInProcessApi(knex: Knex): Promise<InProcessApi> {
  process.env.LOG_QUIET = 'true';
  const app = await createApp();
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;
  const jwt = app.get(JwtService);
  const tokens: Record<string, string> = {};
  return {
    async as(username, method, path, body) {
      if (!tokens[username]) {
        const u = await knex('app_user').where({ username, is_active: true }).first('id');
        if (!u) throw new Error(`No active user ${username}`);
        tokens[username] = await jwt.signAsync({ sub: u.id, purpose: 'access' }, { expiresIn: '1h' });
      }
      const r = await fetch(`${base}${path}`, {
        method, headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens[username]}` }, body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await r.text();
      if (!r.ok) {
        let msg = text;
        try { const j = JSON.parse(text); msg = Array.isArray(j.message) ? j.message.join('; ') : (j.message ?? text); } catch { /* keep text */ }
        throw new Error(`${method} ${path} as ${username}: ${r.status} ${msg}`);
      }
      return text ? JSON.parse(text) : {};
    },
    close: () => app.close(),
  };
}
