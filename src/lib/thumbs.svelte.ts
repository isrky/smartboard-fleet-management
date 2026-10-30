// One shared 1 Hz clock for every live board tile.
//
// A screenful of boards would otherwise start a timer per tile, and a hidden tab would keep
// asking the boards for frames. Tiles read `thumbClock.tick` and recompute their image URL;
// the tick does not advance while the tab is in the background.
export const thumbClock = $state({ tick: 0 });

let started = false;

export function startThumbClock() {
	if (started || typeof document === 'undefined') return;
	started = true;
	setInterval(() => {
		if (document.visibilityState === 'visible') thumbClock.tick += 1;
	}, 1000);
	// Catch up as soon as the tab becomes visible again instead of waiting for the next tick.
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') thumbClock.tick += 1;
	});
}
