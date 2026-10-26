// Apply the committed SQL migrations in drizzle/ (dev, CI and production).
// Schema changes only ever reach a database this way: `drizzle-kit push` is not used.
//   bun run db:migrate
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { join } from 'node:path';
import { createDb } from '../src/lib/server/db/client';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
const { db, client } = createDb(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });

await migrate(db, { migrationsFolder: join(import.meta.dirname, '..', 'drizzle') });
console.log('migrations applied');
await client.end();
