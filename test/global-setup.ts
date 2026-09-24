/**
 * jest globalSetup: runs once before the whole suite (separate process).
 * Applies the test env and runs MIGRATIONS against the test database.
 */
import { applyTestEnv } from './env';

export default async function globalSetup(): Promise<void> {
  applyTestEnv();
  const { default: dataSource } = await import('../src/database/data-source');
  await dataSource.initialize();
  await dataSource.runMigrations();
  await dataSource.destroy();
}