import * as fs from 'fs';
import knexFactory, { Knex } from 'knex';
import * as path from 'path';
import { types } from 'pg';
import { config } from '../config';

// Dates stay 'YYYY-MM-DD' strings (no time zone shifts); numeric columns come back as numbers.
types.setTypeParser(1082, (v: string) => v);
types.setTypeParser(1700, (v: string) => (v === null ? null : parseFloat(v)));

/**
 * Migrations are recorded without their file extension, so the same database
 * works whether they run from TypeScript (development) or compiled JavaScript (servers).
 */
class MigrationSource implements Knex.MigrationSource<string> {
  private readonly dir = path.join(__dirname, 'migrations');
  private readonly ext = __filename.endsWith('.ts') ? '.ts' : '.js';

  async getMigrations() {
    return fs
      .readdirSync(this.dir)
      .filter((f) => f.endsWith(this.ext) && !f.endsWith('.d.ts'))
      .map((f) => f.slice(0, -this.ext.length))
      .sort();
  }
  getMigrationName(name: string) {
    return name;
  }
  async getMigration(name: string): Promise<Knex.Migration> {
    return require(path.join(this.dir, name + this.ext));
  }
}

export function migrationConfig(): Knex.MigratorConfig {
  return { migrationSource: new MigrationSource(), tableName: 'knex_migrations' };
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
