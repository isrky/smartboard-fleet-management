import { deriveSecret, Signer } from './crypto';

/**
 * Reads BETTER_AUTH_SECRET, TUNNEL_TICKET_SECRET and SIGNING_KEY_SEED (base64 32-byte
 * Ed25519 seed).
 */
export type SecretsEnv = Record<string, string | undefined>;

/**
 * Resolve shared secrets. Dedicated env vars win; otherwise they are derived from
 * BETTER_AUTH_SECRET so a dev setup works with a single secret. Web and gateway
 * must see the same env for tickets/signatures to match.
 */
export function resolveSecrets(env: SecretsEnv) {
	const master = env.BETTER_AUTH_SECRET;
	if (!master && (!env.TUNNEL_TICKET_SECRET || !env.SIGNING_KEY_SEED)) {
		throw new Error('BETTER_AUTH_SECRET (or TUNNEL_TICKET_SECRET + SIGNING_KEY_SEED) must be set');
	}
	const tunnelSecret = env.TUNNEL_TICKET_SECRET
		? Buffer.from(env.TUNNEL_TICKET_SECRET)
		: deriveSecret(master!, 'tunnel-ticket');
	const seed = env.SIGNING_KEY_SEED
		? Buffer.from(env.SIGNING_KEY_SEED, 'base64')
		: deriveSecret(master!, 'signing-seed');
	return { tunnelSecret, signer: new Signer(seed) };
}
