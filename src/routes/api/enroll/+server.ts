import { json } from '@sveltejs/kit';
import { and, arrayOverlaps, eq, gt, isNull, lt, sql as dsql } from 'drizzle-orm';
import { enrollRequest } from '$lib/protocol';
import { schoolOfTarget } from '$lib/server/audit';
import { normalizeEnrollToken, publicKeyFromRaw, sha256Hex } from '$lib/server/core/crypto';
import { hardwareMacs, sameBoard } from '$lib/server/core/device-identity';
import { db } from '$lib/server/db';
import { auditLog, device, enrollmentToken } from '$lib/server/db/schema';
import { gatewayUrl, secrets } from '$lib/server/secrets';
import type { RequestHandler } from './$types';

/**
 * Board enrollment. The agent posts a one-time/limited token plus its fresh Ed25519
 * public key. A board re-imaged in the same school keeps its device id; it is recognised
 * by a shared hardware MAC (serials alone collide: many OEMs ship one serial for all units).
 */
export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	const body = enrollRequest.safeParse(await request.json().catch(() => null));
	if (!body.success) return json({ error: 'invalid request' }, { status: 400 });
	const req = body.data;

	try {
		publicKeyFromRaw(req.publicKey);
	} catch {
		return json({ error: 'invalid public key' }, { status: 400 });
	}

	const macs = hardwareMacs(req.macs);
	const serial = req.serial.trim() || `unknown-${macs[0] ?? req.macs[0] ?? req.hostname}`;

	// Consume one token use and upsert the device in a single transaction, so a failure never
	// burns a use without enrolling a board.
	const result = await db.transaction(async (tx) => {
		const [token] = await tx
			.update(enrollmentToken)
			.set({ uses: dsql`${enrollmentToken.uses} + 1` })
			.where(
				and(
					eq(enrollmentToken.tokenHash, sha256Hex(normalizeEnrollToken(req.token))),
					isNull(enrollmentToken.revokedAt),
					gt(enrollmentToken.expiresAt, new Date()),
					lt(enrollmentToken.uses, enrollmentToken.maxUses)
				)
			)
			.returning();
		if (!token) return null;

		const candidates = macs.length
			? await tx
					.select({ id: device.id, serial: device.serial, macs: device.macs })
					.from(device)
					.where(
						and(
							eq(device.schoolId, token.schoolId),
							isNull(device.revokedAt),
							arrayOverlaps(device.macs, macs)
						)
					)
			: [];
		const existing = candidates.find((d) => sameBoard(d, { serial, macs }));

		let deviceId: string;
		if (existing) {
			await tx
				.update(device)
				.set({
					publicKey: req.publicKey,
					hostname: req.hostname,
					macs: req.macs,
					serial,
					agentVersion: req.agentVersion,
					enrollmentTokenId: token.id
				})
				.where(eq(device.id, existing.id));
			deviceId = existing.id;
		} else {
			const [created] = await tx
				.insert(device)
				.values({
					schoolId: token.schoolId,
					roomId: token.roomId,
					name: req.hostname,
					hostname: req.hostname,
					serial,
					macs: req.macs,
					publicKey: req.publicKey,
					agentVersion: req.agentVersion,
					enrollmentTokenId: token.id
				})
				.returning({ id: device.id });
			deviceId = created.id;
		}

		return { token, deviceId, reenrolled: !!existing };
	});

	if (!result) return json({ error: 'invalid or expired token' }, { status: 403 });

	// getClientAddress() throws when ADDRESS_HEADER is configured but absent; a missing audit
	// IP must not fail an otherwise-successful enrollment.
	let ip: string | undefined;
	try {
		ip = getClientAddress();
	} catch {
		ip = undefined;
	}
	await db.insert(auditLog).values({
		action: result.reenrolled ? 'device.reenrolled' : 'device.enrolled',
		targetType: 'device',
		targetId: result.deviceId,
		schoolId: await schoolOfTarget({ type: 'device', id: result.deviceId }, null),
		details: { hostname: req.hostname, serial, macs, token: result.token.label },
		ip
	});

	return json({
		deviceId: result.deviceId,
		gatewayUrl: gatewayUrl('/agent'),
		signingPublicKey: secrets.signer.publicKeyBase64
	});
};
