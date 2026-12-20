import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { RemindersService } from './monitoring/reminders.service';

/**
 * Background worker: sends the daily reminder emails. Runs as its own container so a slow
 * mail gateway never slows the screens. It checks every five minutes and runs once a day,
 * at the time in the reminders.run_time setting (bank time zone).
 */
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['log', 'warn', 'error'] });
  const reminders = app.get(RemindersService);
  const log = new Logger('Worker');
  const tick = async () => {
    try {
      const r = await reminders.runIfDue();
      if (r) log.log(`Reminder run for ${r.date}: ${r.reminders} reminders in ${r.emails} emails`);
    } catch (e) {
      log.error(`Reminder run failed: ${(e as Error).message}`);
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
