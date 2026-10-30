// One shared clock for every live board tile.
//
// A screenful of boards would otherwise start a timer per tile, and a hidden tab would keep
// asking the boards for frames. Tiles read `thumbClock.tick` and refresh their picture; the
// tick does not advance while the tab is in the background.
//
// The rate is one frame per minute: a preview is there to show what is on the board, not to
// watch it, and every capture costs the board a process and the school some uplink.
const TICK_MS = 60_000;

export const thumbClock = $state({ tick: 0 });

let started = false;

export function startThumbClock() {
	if (started || typeof document === 'undefined') return;
	started = true;
	// First frame right away; waiting a full minute for the opening picture looks broken.
	if (document.visibilityState === 'visible') thumbClock.tick += 1;
	setInterval(() => {
		if (document.visibilityState === 'visible') thumbClock.tick += 1;
	}, TICK_MS);
	// Catch up as soon as the tab becomes visible again instead of waiting for the next tick.
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') thumbClock.tick += 1;
	});
}
