// How enrollment recognises a board it already knows (a re-imaged board keeps its device id).
// Serials alone are not trusted: many OEM mainboards ship the same DMI serial on every unit.

/**
 * Lowercased, de-duplicated MACs that identify hardware. Drops all-zero and
 * locally-administered addresses (docker0, veth, bridges, randomized Wi-Fi), which
 * can be shared between boards or change between boots.
 */
export function hardwareMacs(macs: readonly string[]): string[] {
	const out = new Set<string>();
	for (const raw of macs) {
		const mac = raw.trim().toLowerCase().replaceAll('-', ':');
		if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac)) continue;
		if (mac === '00:00:00:00:00:00') continue;
		if (parseInt(mac.slice(0, 2), 16) & 0x02) continue;
		out.add(mac);
	}
	return [...out];
}

/** False for empty serials and the synthetic `unknown-…` fallback. */
export function isRealSerial(serial: string): boolean {
	return serial !== '' && !serial.startsWith('unknown-');
}

/**
 * Whether an existing device is the same physical board as an enrolling one: at least
 * one hardware MAC in common and no conflicting serials. Without hardware MACs we never
 * match — a duplicate row can be deleted, an overwritten board cannot be recovered.
 */
export function sameBoard(
	existing: { serial: string; macs: readonly string[] },
	enrolling: { serial: string; macs: readonly string[] }
): boolean {
	const known = new Set(hardwareMacs(existing.macs));
	if (!hardwareMacs(enrolling.macs).some((m) => known.has(m))) return false;
	if (isRealSerial(existing.serial) && isRealSerial(enrolling.serial)) {
		return existing.serial === enrolling.serial;
	}
	return true;
}
