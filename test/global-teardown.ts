/**
 * jest globalTeardown: the schema + data stay in the test database between
 * runs (tests truncate their own tables in beforeEach helpers).
 */
export default async function globalTeardown(): Promise<void> {
  // nothing to clean up — the test DB is disposable by design
}