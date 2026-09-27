import { env } from '$env/dynamic/private';
import { resolveSecrets } from './core/secrets';

export const secrets = resolveSecrets(env);

/** Where agents connect (`wss://host/agent`) and browsers open tunnels (`wss://host/tunnel`). */
export function gatewayUrl(path: '/agent' | '/tunnel') {
	const base = env.GATEWAY_PUBLIC_URL || 'ws://localhost:8787';
	return base.replace(/\/$/, '') + path;
}
