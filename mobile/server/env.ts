// Mobile API configuration. Kept separate from the SvelteKit app: same Postgres, same better-auth
// tables, same secrets, but a JSON API made for native clients.
const vars = process.env;
const production = vars.NODE_ENV === 'production';

/** Development gets a working default; production must never fall back to a public secret. */
function required(name: string, developmentDefault: string): string {
	const value = vars[name];
	if (value) return value;
	if (production) throw new Error(`${name} is not set`);
	return developmentDefault;
}

export const env = {
	port: Number(vars.MOBILE_PORT ?? 8790),
	host: vars.MOBILE_HOST ?? '127.0.0.1',
	/** Public URL of this API (better-auth baseURL). */
	origin: vars.MOBILE_ORIGIN ?? 'http://127.0.0.1:8790',
	/** Web console origin: webUrl links, and where boards download files and agent binaries. */
	webOrigin: (vars.WEB_ORIGIN ?? 'http://127.0.0.1:5173').replace(/\/$/, ''),
	gateway: (vars.GATEWAY_PUBLIC_URL ?? 'ws://127.0.0.1:8787').replace(/\/$/, ''),
	/** The gateway as this process reaches it, for the pointer relay (`pointer.ts`). */
	internalGateway: (vars.GATEWAY_INTERNAL_URL || vars.GATEWAY_PUBLIC_URL || 'ws://127.0.0.1:8787')
		.replace(/\/$/, '')
		.replace(/^http/, 'ws'),
	/** Dev-only: point remote/terminal tickets at `mobile/scripts/mock-tunnel.ts`. */
	devTunnel: production ? undefined : vars.MOBILE_DEV_TUNNEL?.replace(/\/$/, ''),
	databaseUrl: required('DATABASE_URL', 'postgres://arif@127.0.0.1:5434/local'),
	authSecret: required('BETTER_AUTH_SECRET', 'dev-placeholder-secret-dev-placeholder'),
	tunnelSecret: vars.TUNNEL_TICKET_SECRET,
	signingSeed: vars.SIGNING_KEY_SEED,
	/**
	 * Header the reverse proxy sets to the client's address, as for the web console. Without one the
	 * socket address is used: a header nobody overwrites could be forged by the client.
	 */
	addressHeader: vars.ADDRESS_HEADER?.toLowerCase() || null,
	/** For X-Forwarded-For: how many trusted proxies append to it (counted from the right). */
	xffDepth: Math.max(1, Number(vars.XFF_DEPTH ?? 1) || 1)
};
