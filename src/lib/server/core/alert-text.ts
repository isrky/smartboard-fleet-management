// Turkish wording of alerts, for the apps and push notifications.
const alertTexts: [RegExp, string][] = [
	[/^Offline for (\d+) min$/, '$1 dakikadır çevrimdışı'],
	[/^CPU (-?\d+)% for (\d+) min$/, 'İşlemci $2 dakikadır %$1'],
	[/^Memory (-?\d+)% for (\d+) min$/, 'Bellek $2 dakikadır %$1'],
	[/^Temperature (-?\d+)°C$/, 'Sıcaklık $1°C'],
	[/^Disk (\d+)% full$/, 'Disk %$1 dolu'],
	[/^(\d+) updates pending$/, '$1 güncelleme bekliyor'],
	[/^Forbidden packages: (.+)$/, 'Yasak paketler: $1']
];

/** The rule engine (`core/alerts.ts`) stores English sentences. */
export function alertText(message: string): string {
	for (const [pattern, text] of alertTexts)
		if (pattern.test(message)) return message.replace(pattern, text);
	return message;
}
