function num(name: string, fallback: number) {
	const v = process.env[name];
	return v ? Number(v) : fallback;
}

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');

export const env = {
	DATABASE_URL: process.env.DATABASE_URL,
	PORT: num('GATEWAY_PORT', 8787),
	HOST: process.env.GATEWAY_HOST ?? '0.0.0.0',
	/** Behind Cloudflare or a reverse proxy, trust CF-Connecting-IP / X-Forwarded-For for the agent's IP. */
	TRUST_PROXY: process.env.GATEWAY_TRUST_PROXY === '1',
	SMTP_URL: process.env.SMTP_URL,
	SMTP_FROM: process.env.SMTP_FROM ?? 'fleet@localhost',
	TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
	/**
	 * Shared secret for the web app's internal calls (`/internal/*`). Falls back to the auth
	 * secret so an existing .env keeps working without new configuration.
	 */
	INTERNAL_TOKEN: process.env.GATEWAY_INTERNAL_TOKEN ?? process.env.BETTER_AUTH_SECRET ?? '',
	PUBLIC_URL: process.env.ORIGIN ?? 'http://localhost:5173'
};
