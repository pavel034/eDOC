import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import * as nodemailer from 'nodemailer';
import { config } from '../config';
import { KNEX } from '../db/knex';

/**
 * Sends email through the bank's SMTP gateway. With no SMTP_HOST (development),
 * emails are only logged. Every email is recorded in the `notification` table.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transport = config.smtp.host
    ? nodemailer.createTransport({
        host: config.smtp.host,
        port: config.smtp.port,
        secure: config.smtp.secure,
        auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.password } : undefined,
      })
    : null;

  constructor(@Inject(KNEX) private readonly knex: Knex) {}

  async send(to: string[], subject: string, body: string): Promise<void> {
    let status = 'logged';
    let error: string | null = null;
    if (this.transport) {
      try {
        await this.transport.sendMail({ from: config.smtp.from, to, subject, text: body });
        status = 'sent';
      } catch (e) {
        status = 'failed';
        error = (e as Error).message;
        this.logger.error(`Email to ${to.join(', ')} failed: ${error}`);
      }
    } else {
      this.logger.log(`[email not sent, no SMTP_HOST] to=${to.join(', ')} subject="${subject}"`);
    }
    await this.knex('notification').insert({ recipients: to.join(', '), subject, body, status, error });
  }
}
