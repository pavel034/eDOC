import 'reflect-metadata';
import { config } from './config';
import { createApp } from './bootstrap';

async function main() {
  const app = await createApp();
  await app.listen(config.port);
  console.log(`eDoc API listening on port ${config.port}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
