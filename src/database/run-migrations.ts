/**
 * Programmatic migration runner (used in production containers where the
 * TS-based typeorm CLI is not available):
 *
 *   node dist/database/run-migrations.js
 *
 * Scope: initialize the DataSource, apply pending migrations, disconnect.
 */
import 'dotenv/config';
import dataSource from './data-source';

async function run(): Promise<void> {
  await dataSource.initialize();
  console.log('Running migrations...');
  const applied = await dataSource.runMigrations();
  console.log(`Migrations applied: ${applied.length}`);
  if (applied.length > 0) {
    for (const migration of applied) console.log(`  - ${migration.name}`);
  } else {
    console.log('  (none pending)');
  }
  await dataSource.destroy();
}

run().catch((err) => {
  console.error('Migration run failed:', err);
  process.exit(1);
});