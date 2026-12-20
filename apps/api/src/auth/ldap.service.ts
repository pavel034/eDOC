import { Injectable, Logger } from '@nestjs/common';
import { Client } from 'ldapts';
import { config } from '../config';

/**
 * Active Directory sign-in by LDAP bind. The URL and the DN/UPN template come from
 * the environment, so each bank points it at its own domain controllers.
 */
@Injectable()
export class LdapService {
  private readonly logger = new Logger(LdapService.name);

  get configured(): boolean {
    return !!config.ldap.url;
  }

  async verify(username: string, password: string): Promise<boolean> {
    if (!this.configured || !password) return false;
    if (!/^[A-Za-z0-9._-]+$/.test(username)) return false; // keeps the bind DN free of LDAP special characters
    const client = new Client({
      url: config.ldap.url,
      timeout: config.ldap.timeoutMs,
      connectTimeout: config.ldap.timeoutMs,
      tlsOptions: { rejectUnauthorized: config.ldap.tlsRejectUnauthorized },
    });
    try {
      await client.bind(config.ldap.userTemplate.replace('{username}', username), password);
      return true;
    } catch (e) {
      this.logger.warn(`AD bind failed for ${username}: ${(e as Error).message}`);
      return false;
    } finally {
      await client.unbind().catch(() => undefined);
    }
  }
}
