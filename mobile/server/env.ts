// Experimental mobile backend configuration. Kept separate from the SvelteKit app: same
// Postgres, same better-auth tables, same secrets, but a JSON API made for native clients.
export const env = {
	port: Number(process.env.MOBILE_PORT ?? 8790),
	host: process.env.MOBILE_HOST ?? '127.0.0.1',
	/** Public URL of this API (better-auth baseURL). */
	origin: process.env.MOBILE_ORIGIN ?? 'http://127.0.0.1:8790',
	/** Existing web console origin, used for webUrl links returned alongside tickets. */
	webOrigin: process.env.WEB_ORIGIN ?? 'http://127.0.0.1:5173',
	gateway: (process.env.GATEWAY_PUBLIC_URL ?? 'ws://127.0.0.1:8787').replace(/\/$/, ''),
	/** Dev-only: point remote/terminal tickets at `mobile/scripts/mock-tunnel.ts`. */
	devTunnel: process.env.MOBILE_DEV_TUNNEL?.replace(/\/$/, ''),
	databaseUrl:
		process.env.DATABASE_URL ?? 'postgres://arif@127.0.0.1:5434/local',
	authSecret:
		process.env.BETTER_AUTH_SECRET ?? 'dev-placeholder-secret-dev-placeholder',
	tunnelSecret: process.env.TUNNEL_TICKET_SECRET,
	signingSeed: process.env.SIGNING_KEY_SEED
};
