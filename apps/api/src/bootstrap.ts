import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Knex } from 'knex';
import { AppModule } from './app.module';
import { KNEX } from './db/knex';
import { syncPermissions } from './db/seed';

export async function createApp(): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: process.env.LOG_QUIET === 'true' ? ['error'] : ['error', 'warn', 'log'] });
  app.set('trust proxy', 1);
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();
  await syncPermissions(app.get<Knex>(KNEX));
  return app;
}
