import { createKnex } from './knex';
import { seedBank } from './seed';
import { DEMO_PASSWORD, loadDemo } from './demo';
import { commitImport, planImport, readWorkbook, writeImportTemplate } from './import';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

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
    } else if (cmd === 'demo') {
      const s = await loadDemo(knex, { allowProduction: process.argv.includes('--allow-production'), log: (m) => console.log(`  ${m}`) });
      console.log(`Demo data loaded: ${s.customers} customers, ${s.sanctions} sanctions, ${s.checklists} checklists, ${s.sscs} SSCs, ${s.vaultFiles} vault files.`);
      if (s.branches.length) console.log(`New branches: ${s.branches.join(', ')}`);
      if (s.users.length) console.log(`New users (password ${DEMO_PASSWORD}): ${s.users.join(', ')}`);
      if (s.skippedUsers.length) console.log(`Already there, left unchanged: ${s.skippedUsers.join(', ')}`);
    } else if (cmd === 'import-template') {
      const file = process.argv[3] ?? 'edoc-import-template.xlsx';
      await writeImportTemplate(file);
      console.log(`Template written to ${file}`);
    } else if (cmd === 'import') {
      const file = process.argv[3];
      const maker = arg('maker');
      const checker = arg('checker');
      if (!file || !maker || !checker) throw new Error('Usage: cli import <file.xlsx> --maker <username> --checker <username> [--commit]');
      const plan = await planImport(knex, await readWorkbook(file));
      const sanctions = plan.customers.reduce((n, c) => n + c.sanctions.length, 0);
      console.log(`Read ${plan.customers.length} customers and ${sanctions} sanctions.`);
      for (const c of plan.customers.filter((x) => x.skip)) console.log(`  skip ${c.row.ref} ${c.row.name}: ${c.skip}`);
      if (plan.errors.length) {
        console.log(`${plan.errors.length} problem(s) to fix in the file:`);
        plan.errors.forEach((e) => console.log(`  ${e}`));
        process.exitCode = 1;
      } else if (!process.argv.includes('--commit')) {
        console.log('No problems found. Nothing was written; run again with --commit to load it.');
      } else {
        const r = await commitImport(knex, plan, maker, checker, (m) => console.log(`  ${m}`));
        console.log(`Loaded ${r.customers} customers, ${r.sanctions} sanctions, ${r.checklists} checklists. Skipped ${r.skipped.length}, failed ${r.failed.length}.`);
        if (r.failed.length) {
          console.log('Failed (anything listed above it for that customer was already saved; finish it in the app):');
          r.failed.forEach((f) => console.log(`  ${f}`));
          process.exitCode = 1;
        }
      }
    } else {
      console.log('Usage: cli migrate | rollback | seed [bank] | demo [--allow-production] | import-template [file] | import <file> --maker <user> --checker <user> [--commit]');
      process.exitCode = 1;
    }
  } finally {
    await knex.destroy();
  }
}

main().then(() => process.exit()).catch((e) => {
  console.error(e);
  process.exit(1);
});
