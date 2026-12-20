import { createKnex } from './knex';
import { seedBank } from './seed';

async function main() {
  const cmd = process.argv[2];
  const knex = createKnex();
  try {
    if (cmd === 'migrate') {
      const [batch, files] = await knex.migrate.latest();
      console.log(files.length ? `Batch ${batch}: ${files.join(', ')}` : 'Database is up to date');
    } else if (cmd === 'rollback') {
      const [batch, files] = await knex.migrate.rollback();
      console.log(`Rolled back batch ${batch}: ${files.join(', ')}`);
    } else if (cmd === 'seed') {
      await seedBank(knex, process.argv[3]);
      console.log('Seed loaded');
    } else {
      console.log('Usage: cli migrate | rollback | seed [bank]');
      process.exitCode = 1;
    }
  } finally {
    await knex.destroy();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
