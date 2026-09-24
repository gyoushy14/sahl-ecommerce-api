/**
 * Standalone DataSource for typeorm CLI + seed scripts.
 *
 *   npm run migration:run   → typeorm-ts-node-commonjs migration:run -d src/database/data-source.ts
 *   npm run seed            → ts-node src/database/seed.ts (imports this)
 *
 * It loads .env itself so the CLI does not depend on Nest's ConfigModule.
 */
import 'dotenv/config';
import { DataSource } from 'typeorm';
import { entities, parseDatabaseUrl } from './typeorm.options';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL is required to run migrations/seeds. Copy .env.example to .env first.');
}

const { host, port, username, password, database } = parseDatabaseUrl(databaseUrl);

export default new DataSource({
  type: 'postgres',
  host,
  port,
  username,
  password,
  database,
  entities,
  migrations: [__dirname + '/migrations/*{.ts,.js}'],
  synchronize: false,
  logging: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
});