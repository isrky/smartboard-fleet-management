import { building } from '$app/environment';
import { env } from '$env/dynamic/private';
import { createDb } from './client';

// During `vite build` SvelteKit imports server modules to analyse routes; there is no
// database then. postgres.js connects lazily, so a placeholder URL is never used.
if (!env.DATABASE_URL && !building) throw new Error('DATABASE_URL is not set');

export const { db, client: sql } = createDb(env.DATABASE_URL || 'postgres://build@localhost/build');
export * as schema from './schema';
