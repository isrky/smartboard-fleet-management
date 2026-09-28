import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import { renderInstallScript, renderInvalidScript } from '$lib/server/admin/install-script';
import { normalizeEnrollToken, sha256Hex } from '$lib/server/core/crypto';
import { db } from '$lib/server/db';
import { enrollmentToken } from '$lib/server/db/schema';
import type { RequestHandler } from './$types';

/**
 * `wget -qO- <origin>/i/<code> | sudo sh`: installer with the code baked in. Public like
 * /api/enroll; only checks the token is usable (the use is consumed by the enroll call).
 * A bad code still gets a script, so the board shows an error instead of `sh` doing nothing.
 */
export const GET: RequestHandler = async ({ params, url }) => {
	const token = normalizeEnrollToken(params.code);
	const [active] = await db
		.select({ id: enrollmentToken.id })
		.from(enrollmentToken)
		.where(
			and(
				eq(enrollmentToken.tokenHash, sha256Hex(token)),
				isNull(enrollmentToken.revokedAt),
				gt(enrollmentToken.expiresAt, new Date()),
				lt(enrollmentToken.uses, enrollmentToken.maxUses)
			)
		);
	const script = active
		? renderInstallScript({ origin: url.origin, token })
		: renderInvalidScript();
	return new Response(script, {
		headers: {
			'content-type': 'text/x-shellscript; charset=utf-8',
			'cache-control': 'no-store'
		}
	});
};
