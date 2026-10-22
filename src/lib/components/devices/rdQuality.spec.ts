import { describe, expect, it } from 'vitest';
import {
	createQualityController,
	DEFAULT_LEVEL,
	depthForMode,
	EXPERIMENTAL_DEPTH,
	EXPERIMENTAL_SETTINGS,
	levelForMode,
	LEVELS,
	LOW_SCALE,
	MAX_LEVEL,
	scaleForLevel,
	settingsForMode
} from './rdQuality';
import { isRetryableClose } from './tunnel';

const CHUNK = 32 * 1024;

// Feed one screen update of `chunks` full-size messages spread evenly over `ms`, then let it close.
function update(
	ctl: ReturnType<typeof createQualityController>,
	start: number,
	ms: number,
	chunks = 4
) {
	for (let i = 0; i < chunks; i++) ctl.observe(CHUNK, start + (ms * i) / (chunks - 1));
	ctl.observe(100, start + ms + 1); // small trailing message keeps the burst open briefly
	ctl.tick(start + ms + 1000);
}

function make(mode?: Parameters<typeof createQualityController>[0]['mode'], level?: number) {
	const changes: number[] = [];
	const ctl = createQualityController({ onChange: (l) => changes.push(l), mode, level });
	return { ctl, changes };
}

describe('quality controller', () => {
	it('starts balanced in auto mode', () => {
		expect(make().ctl.level).toBe(DEFAULT_LEVEL);
	});

	it('steps down after two slow updates', () => {
		const { ctl, changes } = make();
		update(ctl, 10_000, 800);
		expect(ctl.level).toBe(DEFAULT_LEVEL);
		update(ctl, 13_000, 800);
		expect(ctl.level).toBe(DEFAULT_LEVEL - 1);
		expect(changes).toEqual([DEFAULT_LEVEL - 1]);
	});

	it('steps down at once on a very slow update, even while it is still arriving', () => {
		const { ctl } = make();
		ctl.observe(CHUNK, 10_000);
		ctl.observe(CHUNK, 11_000);
		ctl.tick(11_600);
		expect(ctl.level).toBe(DEFAULT_LEVEL - 1);
	});

	it('respects the down cooldown', () => {
		const { ctl } = make();
		update(ctl, 10_000, 2000);
		expect(ctl.level).toBe(DEFAULT_LEVEL - 1);
		update(ctl, 12_500, 2000); // within 3 s of the last change
		expect(ctl.level).toBe(DEFAULT_LEVEL - 1);
		update(ctl, 16_000, 2000);
		expect(ctl.level).toBe(DEFAULT_LEVEL - 2);
	});

	it('ignores small updates', () => {
		const { ctl } = make();
		for (let t = 10_000; t < 30_000; t += 2000) {
			ctl.observe(1000, t);
			ctl.observe(1000, t + 140);
			ctl.observe(1000, t + 280);
			ctl.tick(t + 1500);
		}
		expect(ctl.level).toBe(DEFAULT_LEVEL);
	});

	it('steps up only after sustained fast updates and the up cooldown', () => {
		const { ctl } = make();
		for (let i = 0; i < 3; i++) update(ctl, 1000 + i * 1500, 50);
		expect(ctl.level).toBe(DEFAULT_LEVEL);
		update(ctl, 1000 + 3 * 1500, 50);
		expect(ctl.level).toBe(DEFAULT_LEVEL + 1);
		const { ctl: c2 } = make();
		update(c2, 10_000, 2000); // step down at ~12 s
		for (let i = 0; i < 6; i++) update(c2, 13_000 + i * 1500, 50);
		expect(c2.level).toBe(DEFAULT_LEVEL - 1); // < 10 s since the change
		for (let i = 0; i < 4; i++) update(c2, 23_000 + i * 1500, 50);
		expect(c2.level).toBe(DEFAULT_LEVEL);
	});

	it('clamps at both ends', () => {
		const low = make('auto', 0).ctl;
		for (let t = 10_000; t < 60_000; t += 4000) update(low, t, 2000);
		expect(low.level).toBe(0);
		const high = make('auto', MAX_LEVEL).ctl;
		for (let t = 10_000; t < 120_000; t += 1500) update(high, t, 50);
		expect(high.level).toBe(MAX_LEVEL);
	});

	it('never adapts in a fixed mode', () => {
		const { ctl, changes } = make('quality');
		expect(ctl.level).toBe(MAX_LEVEL);
		for (let t = 10_000; t < 60_000; t += 4000) update(ctl, t, 2000);
		expect(ctl.level).toBe(MAX_LEVEL);
		ctl.setMode('speed', 60_000);
		expect(ctl.level).toBe(0);
		expect(changes).toEqual([0]);
	});
});

describe('scaleForLevel', () => {
	it('uses the low resolution at or below UI level 2', () => {
		expect(scaleForLevel(0)).toBe(LOW_SCALE);
		expect(scaleForLevel(1)).toBe(LOW_SCALE);
		expect(scaleForLevel(2)).toBeNull();
		expect(scaleForLevel(MAX_LEVEL)).toBeNull();
	});
});

describe('levelForMode', () => {
	it('maps fixed modes and passes auto through', () => {
		expect(levelForMode('speed')).toBe(0);
		expect(levelForMode('balanced')).toBe(DEFAULT_LEVEL);
		expect(levelForMode('quality')).toBe(MAX_LEVEL);
		expect(levelForMode('auto', 1)).toBe(1);
		expect(levelForMode('auto', 99)).toBe(MAX_LEVEL);
	});
});

describe('experimental mode', () => {
	it('reuses the low resolution but spends less CPU on compression', () => {
		expect(levelForMode('experimental')).toBe(0);
		expect(scaleForLevel(levelForMode('experimental'))).toBe(LOW_SCALE);
		expect(settingsForMode('experimental', 0)).toEqual(EXPERIMENTAL_SETTINGS);
		expect(EXPERIMENTAL_SETTINGS.compression).toBeLessThan(LEVELS[0].compression);
		expect(depthForMode('experimental')).toBe(EXPERIMENTAL_DEPTH);
	});

	it('leaves the other modes on the ladder and the default depth', () => {
		expect(depthForMode('auto')).toBeNull();
		expect(depthForMode('speed')).toBeNull();
		expect(settingsForMode('speed', 0)).toEqual(LEVELS[0]);
		expect(settingsForMode('quality', MAX_LEVEL)).toEqual(LEVELS[MAX_LEVEL]);
	});

	it('never adapts in the experimental mode', () => {
		const { ctl } = make('experimental');
		expect(ctl.level).toBe(0);
		for (let t = 10_000; t < 60_000; t += 4000) update(ctl, t, 2000);
		expect(ctl.level).toBe(0);
	});
});

describe('isRetryableClose', () => {
	it('retries network drops only', () => {
		expect(isRetryableClose(1006, '')).toBe(true);
		expect(isRetryableClose(1011, 'agent gone')).toBe(true);
		expect(isRetryableClose(1000, '')).toBe(false);
		expect(isRetryableClose(1000, 'user')).toBe(false);
		expect(isRetryableClose(4404, '')).toBe(false);
		expect(isRetryableClose(4409, '')).toBe(false);
		expect(isRetryableClose(4500, 'consent denied')).toBe(false);
		expect(isRetryableClose(1011, 'wayland_unsupported')).toBe(false);
	});
});
