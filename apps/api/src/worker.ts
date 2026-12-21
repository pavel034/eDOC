import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { RemindersService } from './monitoring/reminders.service';
import { WorkflowService } from './workflow/workflow.service';
import type { Knex } from 'knex';
import { KNEX, migrationConfig } from './db/knex';

/**
 * Background worker: sends the daily reminder emails and escalates overdue approval steps. Runs as its own container so a slow
 * mail gateway never slows the screens. It checks every five minutes and runs once a day,
 * at the time in the reminders.run_time setting (bank time zone).
 */
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['log', 'warn', 'error'] });
  const reminders = app.get(RemindersService);
  const workflow = app.get(WorkflowService);
  const log = new Logger('Worker');
  // The api container runs the migrations; wait for them so the first run never meets a half-updated database.
  const knex = app.get<Knex>(KNEX);
  for (let i = 0; ; i++) {
    try {
      const [, pending] = await knex.migrate.list(migrationConfig());
      if (!pending.length) break;
      if (i % 6 === 0) log.log(`Waiting for ${pending.length} database update(s) to finish`);
    } catch {
      if (i % 6 === 0) log.log('Waiting for the database');
    }
    await new Promise((r) => setTimeout(r, 10_000));
  }
  const tick = async () => {
    try {
      const r = await reminders.runIfDue();
      if (r) log.log(`Reminder run for ${r.date}: ${r.reminders} reminders in ${r.emails} emails`);
    } catch (e) {
      log.error(`Reminder run failed: ${(e as Error).message}`);
    }
    try {
      const n = await workflow.escalate();
      if (n) log.log(`Escalated ${n} overdue approval step(s)`);
    } catch (e) {
      log.error(`Escalation failed: ${(e as Error).message}`);
    }
  };
  await tick();
  setInterval(tick, 5 * 60 * 1000);
  log.log('eDoc worker started');
  const stop = async () => { await app.close(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
