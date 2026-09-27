import { describe, expect, it } from 'vitest';
import {
	bucketOf,
	countStatuses,
	deriveJobStatus,
	elapsed,
	finishedPercent,
	moveCount,
	snippet,
	statusesOf
} from './status';

describe('bucketOf / statusesOf', () => {
	it('groups sent and acked as running, queued as pending', () => {
		expect(bucketOf('sent')).toBe('running');
		expect(bucketOf('acked')).toBe('running');
		expect(bucketOf('queued')).toBe('pending');
		expect(bucketOf('failed')).toBe('failed');
		expect(statusesOf('running')).toEqual(['sent', 'acked']);
		expect(statusesOf('expired')).toEqual(['expired']);
	});
});

describe('deriveJobStatus', () => {
	it('is running while anything is queued or in flight', () => {
		expect(deriveJobStatus(countStatuses(['succeeded', 'queued']))).toBe('running');
		expect(deriveJobStatus(countStatuses(['failed', 'acked']))).toBe('running');
	});
	it('reports failures when failed or expired commands remain', () => {
		expect(deriveJobStatus(countStatuses(['succeeded', 'failed']))).toBe('failures');
		expect(deriveJobStatus(countStatuses(['succeeded', 'expired', 'cancelled']))).toBe('failures');
	});
	it('is completed when everything succeeded (cancelled ones do not count as failures)', () => {
		expect(deriveJobStatus(countStatuses(['succeeded', 'succeeded', 'cancelled']))).toBe(
			'completed'
		);
	});
	it('is cancelled when every command was cancelled', () => {
		expect(deriveJobStatus(countStatuses(['cancelled', 'cancelled']))).toBe('cancelled');
	});
});

describe('counts', () => {
	it('computes the finished share', () => {
		expect(finishedPercent(countStatuses(['succeeded', 'queued', 'failed', 'sent']))).toBe(50);
		expect(finishedPercent(countStatuses([]))).toBe(0);
	});
	it('moves a command between buckets without mutating', () => {
		const before = countStatuses(['queued', 'queued']);
		const after = moveCount(before, 'queued', 'acked');
		expect(after.pending).toBe(1);
		expect(after.running).toBe(1);
		expect(before.pending).toBe(2);
		expect(moveCount(before, 'sent', 'acked')).toBe(before);
	});
});

describe('formatting', () => {
	it('formats elapsed time', () => {
		expect(elapsed(42_000)).toBe('42s');
		expect(elapsed(187_000)).toBe('3:07');
		expect(elapsed(3_729_000)).toBe('1:02:09');
		expect(elapsed(null)).toBe('—');
	});
	it('takes the first non-empty line of output', () => {
		expect(snippet('\n  E: Unable to locate package foo\nmore')).toBe(
			'E: Unable to locate package foo'
		);
		expect(snippet('x'.repeat(100), 10)).toBe('xxxxxxxxx…');
		expect(snippet(null)).toBe('');
	});
});
