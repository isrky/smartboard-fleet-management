// Sign-in throttling. Calling `auth.api.signInEmail` directly skips better-auth's HTTP rate limiter,
// so the mobile login needs its own. In memory is enough: there is one mobile API process.

type Bucket = { count: number; resetAt: number };

export class AttemptLimiter {
	private buckets = new Map<string, Bucket>();

	constructor(
		private readonly max: number,
		private readonly windowMs: number,
		private readonly now: () => number = Date.now
	) {}

	/** Count an attempt. Returns 0 when allowed, else the seconds to wait. */
	take(key: string): number {
		const now = this.now();
		if (this.buckets.size > 10_000) this.prune(now);
		const bucket = this.buckets.get(key);
		if (!bucket || bucket.resetAt <= now) {
			this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
			return 0;
		}
		if (bucket.count >= this.max) return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
		bucket.count++;
		return 0;
	}

	/** Give one attempt back (it succeeded, so it was not a guess). */
	release(key: string) {
		const bucket = this.buckets.get(key);
		if (bucket && --bucket.count <= 0) this.buckets.delete(key);
	}

	/** Forget a key, e.g. an account that has just signed in. */
	clear(key: string) {
		this.buckets.delete(key);
	}

	private prune(now: number) {
		for (const [key, bucket] of this.buckets) if (bucket.resetAt <= now) this.buckets.delete(key);
	}
}
