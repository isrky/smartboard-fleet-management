// CSV export of the audit log with the same filters as the page, streamed in keyset batches
// so large exports never sit in memory.
import { and, desc, lt } from 'drizzle-orm';
import { audit } from '$lib/server/audit';
import { db } from '$lib/server/db';
import { auditLog } from '$lib/server/db/schema';
import { authorize } from '$lib/server/rbac';
import { csvRow } from '../csv';
import { auditWhere, parseFilters } from '$lib/server/core/audit-filter';
import type { RequestHandler } from './$types';

const BATCH = 1000;
const HEADER = [
	'id',
	'time',
	'user_email',
	'user_id',
	'action',
	'target_type',
	'target_id',
	'ip',
	'details'
];

export const GET: RequestHandler = async (event) => {
	const scope = authorize(event.locals, 'audit');
	const filters = parseFilters(event.url);
	const where = auditWhere(scope, filters);
	await audit(event, 'audit.export', undefined, { filters });

	const encoder = new TextEncoder();
	let cursor: number | null = null;

	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			// BOM so spreadsheet apps read Turkish characters as UTF-8.
			controller.enqueue(encoder.encode('﻿' + csvRow(HEADER)));
		},
		async pull(controller) {
			try {
				const rows = await db
					.select()
					.from(auditLog)
					.where(and(where, cursor !== null ? lt(auditLog.id, cursor) : undefined))
					.orderBy(desc(auditLog.id))
					.limit(BATCH);
				if (rows.length === 0) {
					controller.close();
					return;
				}
				cursor = rows[rows.length - 1].id;
				controller.enqueue(
					encoder.encode(
						rows
							.map((r) =>
								csvRow([
									r.id,
									r.ts,
									r.userEmail,
									r.userId,
									r.action,
									r.targetType,
									r.targetId,
									r.ip,
									r.details ? JSON.stringify(r.details) : null
								])
							)
							.join('')
					)
				);
				if (rows.length < BATCH) controller.close();
			} catch (err) {
				controller.error(err);
			}
		}
	});

	const stamp = new Date().toISOString().slice(0, 10);
	return new Response(stream, {
		headers: {
			'content-type': 'text/csv; charset=utf-8',
			'content-disposition': `attachment; filename="tebesir-denetim-${stamp}.csv"`,
			'cache-control': 'no-store'
		}
	});
};
