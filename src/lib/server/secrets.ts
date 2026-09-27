import { building } from '$app/environment';
import { env } from '$env/dynamic/private';
import { resolveSecrets } from './core/secrets';

// Build-time route analysis has no secrets; a throwaway value keeps imports working.
export const secrets = resolveSecrets(
	building && !env.BETTER_AUTH_SECRET ? { BETTER_AUTH_SECRET: 'build-time-placeholder' } : env
);

/** Where agents connect (`wss://host/agent`) and browsers open tunnels (`wss://host/tunnel`). */
export function gatewayUrl(path: '/agent' | '/tunnel') {
	const base = env.GATEWAY_PUBLIC_URL || 'ws://localhost:8787';
	return base.replace(/\/$/, '') + path;
}
