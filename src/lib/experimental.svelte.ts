// Hidden experimental mode. The root layout toggles it from the secret key sequence
// (4 → r → f → Enter); feature code reads it to reveal experimental-only options.
// State is per page load: a reload goes back to the safe defaults.
let enabled = $state(false);

export function experimentalEnabled(): boolean {
	return enabled;
}

export function setExperimental(value: boolean): void {
	enabled = value;
}

export function toggleExperimental(): boolean {
	enabled = !enabled;
	return enabled;
}
