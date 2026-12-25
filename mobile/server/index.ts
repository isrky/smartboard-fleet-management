// Tebeşir mobile API. The native iOS/Android clients talk to this Bun server instead of the
// SvelteKit HTML/form endpoints. It uses the same database, sessions, RBAC rules, audit log,
// tickets and gateway channels as the web console; the shared rules live in src/lib/server/core.
import { MAX_FILE_BYTES } from '../../src/lib/server/core/file-store';
import { handle } from './app';
import { sql } from './context';
import { env } from './env';
import { setSocketAddress } from './http';
import { closePointers } from './pointer';

const server = Bun.serve({
	port: env.port,
	hostname: env.host,
	// Uploads: the largest file plus its multipart envelope.
	maxRequestBodySize: MAX_FILE_BYTES + 1024 * 1024,
	// Bun's default (10 s) would cut slow uploads short.
	idleTimeout: 120,
	fetch(req, srv) {
		setSocketAddress(req, srv.requestIP(req)?.address);
		// Live streams stay open for as long as the app does.
		if (new URL(req.url).pathname === '/api/v1/stream') srv.timeout(req, 0);
		return handle(req);
	}
});

console.log(`Tebeşir mobile API listening on http://${server.hostname}:${server.port}`);
console.log(
	`web: ${env.webOrigin} · gateway: ${env.gateway}${env.devTunnel ? ` · mock tunnel: ${env.devTunnel}` : ''}`
);

async function shutdown() {
	closePointers();
	await server.stop(true);
	await sql.end({ timeout: 5 });
	process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
