import knexFactory, { Knex } from 'knex';
import * as path from 'path';
import { config } from '../config';

export function migrationConfig(): Knex.MigratorConfig {
  const isTs = __filename.endsWith('.ts');
  return {
    directory: path.join(__dirname, 'migrations'),
    loadExtensions: [isTs ? '.ts' : '.js'],
    tableName: 'knex_migrations',
  };
}

export function createKnex(databaseUrl = config.databaseUrl): Knex {
  return knexFactory({
    client: 'pg',
    connection: databaseUrl,
    pool: { min: 0, max: 10 },
    migrations: migrationConfig(),
  });
}

export const KNEX = Symbol('KNEX');
