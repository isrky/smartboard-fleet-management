// Plain-language preview of an alert rule, e.g.
// "Uyar: Atatürk Lisesi'ndeki bir tahta 30 dakikadan uzun süre çevrimdışı kalırsa → Kritik → BT e-posta grubu"
import { m } from '$lib/paraglide/messages';
import { label, severityLabel } from '$lib/labels';
import { number } from '$lib/format';
import type { AlertKind } from './rule-kinds';

export type SentenceInput = {
	kind: AlertKind;
	threshold: number;
	durationMin: number;
	severity: string;
	schoolName: string | null;
	channelNames: string[];
};

export function ruleCondition(r: SentenceInput): string {
	const board = r.schoolName
		? m.alerts_sentence_board_school({ school: r.schoolName })
		: m.alerts_sentence_board_any();
	const boardOf = r.schoolName
		? m.alerts_sentence_board_school_of({ school: r.schoolName })
		: m.alerts_sentence_board_any_of();
	const n = number(r.threshold, Number.isInteger(r.threshold) ? 0 : 1);
	const d = number(r.durationMin);
	switch (r.kind) {
		case 'offline':
			return m.alerts_sentence_offline({ board, n });
		case 'cpu_high':
			return m.alerts_sentence_cpu_high({ board: boardOf, n, d });
		case 'mem_high':
			return m.alerts_sentence_mem_high({ board: boardOf, n, d });
		case 'disk_high':
			return m.alerts_sentence_disk_high({ board: boardOf, n });
		case 'temp_high':
			return m.alerts_sentence_temp_high({ board: boardOf, n, d });
		case 'updates_pending':
			return m.alerts_sentence_updates_pending({ board: boardOf, n });
		case 'forbidden_package':
			return m.alerts_sentence_forbidden_package({ board });
	}
}

export function ruleSentence(r: SentenceInput): string {
	return m.alerts_sentence({
		condition: ruleCondition(r),
		severity: label(severityLabel, r.severity),
		channels: r.channelNames.length ? r.channelNames.join(', ') : m.alerts_sentence_no_channels()
	});
}
