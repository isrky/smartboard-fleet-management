import { describe, expect, it } from 'vitest';
import {
	activeFilterCount,
	defaultFilters,
	filtersToSearch,
	pageCount,
	pageWindow,
	parseFilters,
	schoolOnlyTarget,
	toggleSort,
	withFilters
} from './filters';
import { metricFlags, metricsFromSnapshot, parseRange } from './metrics';

const SCHOOL = '492f71d5-ae61-4850-9587-5607eff0607f';
const p = (s: string) => parseFilters(new URLSearchParams(s));

describe('parseFilters', () => {
	it('returns defaults for an empty query', () => {
		expect(p('')).toEqual(defaultFilters);
	});

	it('distinguishes default school, explicit all and a school id', () => {
		expect(p('').school).toBeUndefined();
		expect(p('school=all').school).toBeNull();
		expect(p(`school=${SCHOOL.toUpperCase()}`).school).toBe(SCHOOL);
		expect(p('school=not-a-uuid').school).toBeUndefined();
	});

	it('rejects unknown enums, bad ids and bad pages', () => {
		const f = p('status=broken&sort=evil&dir=sideways&room=x&page=-3');
		expect(f.status).toBeNull();
		expect(f.sort).toBe('status');
		expect(f.dir).toBe('asc');
		expect(f.room).toBeNull();
		expect(f.page).toBe(1);
	});

	it('parses a full query', () => {
		const f = p(
			`q=%20fizik%20&status=offline&etap=23.4&agent=0.2.0&updates=1&sort=disk&dir=desc&page=3&room=${SCHOOL}`
		);
		expect(f).toMatchObject({
			q: 'fizik',
			status: 'offline',
			etap: '23.4',
			agent: '0.2.0',
			updates: true,
			sort: 'disk',
			dir: 'desc',
			page: 3,
			room: SCHOOL
		});
	});
});

describe('filtersToSearch', () => {
	it('round-trips and omits defaults', () => {
		expect(filtersToSearch(defaultFilters)).toBe('');
		const q = `q=9-A&school=all&status=online&updates=1&sort=temp&dir=desc&page=2`;
		expect(filtersToSearch(p(q))).toBe(q);
	});
});

describe('withFilters / toggleSort', () => {
	it('resets to page 1 unless paging', () => {
		const f = { ...defaultFilters, page: 4 };
		expect(withFilters(f, { q: 'x' }).page).toBe(1);
		expect(withFilters(f, { page: 5 }).page).toBe(5);
	});

	it('flips direction on the same column and starts metrics descending', () => {
		expect(toggleSort(defaultFilters, 'status').dir).toBe('desc');
		expect(toggleSort(defaultFilters, 'name')).toMatchObject({ sort: 'name', dir: 'asc' });
		expect(toggleSort(defaultFilters, 'disk')).toMatchObject({ sort: 'disk', dir: 'desc' });
		expect(toggleSort({ ...defaultFilters, sort: 'disk', dir: 'desc' }, 'status')).toMatchObject({
			sort: 'status',
			dir: 'asc'
		});
	});
});

describe('selection helpers', () => {
	it('uses a school target only when nothing else narrows the list', () => {
		expect(activeFilterCount(defaultFilters)).toBe(0);
		expect(schoolOnlyTarget(defaultFilters, SCHOOL)).toBe(SCHOOL);
		expect(schoolOnlyTarget(defaultFilters, null)).toBeNull();
		expect(schoolOnlyTarget({ ...defaultFilters, updates: true }, SCHOOL)).toBeNull();
	});

	it('computes pages and a compact window', () => {
		expect(pageCount(0)).toBe(1);
		expect(pageCount(51)).toBe(2);
		expect(pageWindow(1, 5)).toEqual([1, 2, 3, 4, 5]);
		expect(pageWindow(6, 12)).toEqual([1, '…', 5, 6, 7, '…', 12]);
		expect(pageWindow(1, 12)).toEqual([1, 2, '…', 12]);
	});
});

describe('metrics', () => {
	const snap = {
		cpuPct: 44,
		load1: 1,
		memUsedMb: 2048,
		memTotalMb: 8192,
		diskUsedGb: 110,
		diskTotalGb: 118,
		tempC: 83,
		uptimeSec: 10,
		activeUser: 'ogretmen',
		screenOn: true,
		volumePct: 50,
		net: []
	};

	it('derives percentages and flags thresholds', () => {
		const m = metricsFromSnapshot(snap)!;
		expect(m.memPct).toBe(25);
		expect(Math.round(m.diskPct)).toBe(93);
		expect(metricFlags(m)).toEqual({ cpu: false, mem: false, disk: true, temp: true });
		expect(metricFlags(null)).toEqual({ cpu: false, mem: false, disk: false, temp: false });
	});

	it('guards against zero totals', () => {
		expect(metricsFromSnapshot({ ...snap, diskTotalGb: 0 })!.diskPct).toBe(0);
		expect(metricsFromSnapshot(null)).toBeNull();
	});

	it('parses chart ranges', () => {
		expect(parseRange('7d')).toBe('7d');
		expect(parseRange('1y')).toBe('6h');
	});
});
