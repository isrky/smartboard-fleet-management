// Request/response helpers shared by the mobile API's route files.
import { inArray, sql as dsql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { Scope } from '../../src/lib/server/core/permissions';
import { env } from './env';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CORS: Record<string, string> = {
	'access-control-allow-origin': '*',
	'access-control-allow-headers': 'authorization, content-type',
	'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS'
};

/** `code` is machine readable; `messages.ts` turns it into the Turkish text the apps show. */
export class HttpError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		readonly detail?: string,
		/** Seconds, for 429. */
		readonly retryAfter?: number
	) {
		super(code);
	}
}

export function fail(status: number, code: string, detail?: string): never {
	throw new HttpError(status, code, detail);
}

/** Report the first problem of a parsed form as `<area>.<field>`, e.g. `rule.threshold`. */
export function failForm(
	area: string,
	errors: Partial<Record<string, string>>,
	status = 400
): never {
	const [field, value] = Object.entries(errors)[0] ?? ['_', undefined];
	throw new HttpError(status, `${area}.${field}`, value);
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', ...CORS, ...headers }
	});
}

export function uuidOrNull(value: unknown): string | null {
	return typeof value === 'string' && UUID.test(value) ? value : null;
}

export function uuidList(value: unknown, max: number): string[] {
	if (!Array.isArray(value)) return [];
	const ids = value.filter((v): v is string => typeof v === 'string' && UUID.test(v));
	return [...new Set(ids)].slice(0, max);
}

export type Input = Record<string, unknown>;

export function asInput(value: unknown): Input {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as Input) : {};
}

export async function readBody(req: Request): Promise<Input> {
	return asInput(await req.json().catch(() => null));
}

export function text(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

export function bool(value: unknown): boolean {
	return value === true || value === 'true' || value === 'on';
}

/**
 * JSON input as the FormData the web console's parsers take, so both accept the same values.
 * null/undefined count as "not filled in"; arrays become repeated fields.
 */
export function toForm(input: Input): FormData {
	const form = new FormData();
	for (const [key, value] of Object.entries(input)) {
		if (value === null || value === undefined) continue;
		if (Array.isArray(value)) for (const item of value) form.append(key, String(item));
		else if (typeof value !== 'object') form.set(key, String(value));
	}
	return form;
}

/** Restrict `column` (a school id) to the caller's schools; no schools must match nothing. */
export function schoolWhere(scope: Scope, column: AnyColumn): SQL | undefined {
	if (scope.schoolIds === null) return undefined;
	if (scope.schoolIds.length === 0) return dsql`false`;
	return inArray(column, scope.schoolIds);
}

/** `%term%` with the user's own wildcards escaped. */
export function likePattern(term: string): string {
	return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

const sockets = new WeakMap<Request, string>();

/** Remember the peer address of a request; `clientIp` falls back to it. */
export function setSocketAddress(req: Request, address: string | undefined) {
	if (address) sockets.set(req, address);
}

export function clientIp(req: Request): string | null {
	const socket = sockets.get(req) ?? null;
	if (!env.addressHeader) return socket;
	const value = req.headers.get(env.addressHeader);
	if (!value) return socket;
	if (env.addressHeader !== 'x-forwarded-for') return value.trim() || socket;
	// Only the entries our own proxies appended (from the right) can be trusted.
	const hops = value.split(',').map((h) => h.trim());
	return hops[hops.length - env.xffDepth] || socket;
}
