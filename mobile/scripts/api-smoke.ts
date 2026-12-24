// Smoke-test the experimental mobile API end to end. Run while the API, web and gateway are up:
//   bun mobile/scripts/api-smoke.ts
const BASE = process.env.MOBILE_API ?? 'http://127.0.0.1:8790';
const EMAIL = process.env.MOBILE_EMAIL ?? 'admin@okul.k12.tr';
const PASSWORD = process.env.MOBILE_PASSWORD ?? 'change-me-please';

const login = await fetch(`${BASE}/api/v1/login`, {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ email: EMAIL, password: PASSWORD })
});
const auth = (await login.json()) as { token?: string; user?: unknown };
if (!login.ok || !auth.token) {
	console.error('login failed', login.status, auth);
	process.exit(1);
}
console.log('login ok:', (auth.user as { role?: string })?.role);

const headers = { authorization: `Bearer ${auth.token}` };
async function get(path: string) {
	const res = await fetch(`${BASE}${path}`, { headers });
	const body = await res.json().catch(() => null);
	if (!res.ok) {
		console.error(`FAIL ${path}`, res.status, body);
		process.exitCode = 1;
		return null;
	}
	return body;
}

const me = (await get('/api/v1/me')) as { user: { role: string }; schools: unknown[] } | null;
if (me) console.log('me:', me.user.role, 'schools', me.schools.length);

const overview = (await get('/api/v1/overview')) as {
	counts: Record<string, number>;
	attention: unknown[];
} | null;
if (overview)
	console.log('overview counts:', overview.counts, 'attention', overview.attention.length);

const devices = (await get('/api/v1/devices?status=online')) as {
	items: { id: string; name: string; status: string }[];
	total: number;
} | null;
if (devices) {
	console.log(
		'devices:',
		devices.total,
		'first:',
		devices.items[0]?.name,
		devices.items[0]?.status
	);
	const first = devices.items[0];
	if (first) {
		const detail = (await get(`/api/v1/devices/${first.id}?range=6h`)) as {
			metrics: unknown[];
			commands: unknown[];
			can: Record<string, boolean>;
		} | null;
		if (detail)
			console.log(
				'device detail: metrics',
				detail.metrics.length,
				'commands',
				detail.commands.length,
				'can',
				detail.can
			);
	}
}

const alerts = (await get('/api/v1/alerts?tab=active')) as {
	total: number;
	counts: Record<string, number>;
	items: { id: string; status: string; severity: string }[];
} | null;
if (alerts) console.log('alerts:', alerts.total, 'counts', alerts.counts);

const options = (await get('/api/v1/commands/options')) as { kinds: string[] } | null;
if (options) console.log('command kinds:', options.kinds.length);

const jobs = (await get('/api/v1/jobs')) as { items: unknown[] } | null;
if (jobs) console.log('jobs:', jobs.items.length);

const automations = (await get('/api/v1/automations')) as unknown[] | null;
if (automations) console.log('automations:', automations.length);

const schedules = (await get('/api/v1/schedules')) as unknown[] | null;
if (schedules) console.log('schedules:', schedules.length);

const schools = (await get('/api/v1/schools')) as { schools: { devices: number }[] } | null;
if (schools)
	console.log(
		'schools:',
		schools.schools.length,
		'devices',
		schools.schools.reduce((n, s) => n + s.devices, 0)
	);

const software = (await get('/api/v1/software')) as Record<string, unknown> | null;
if (software) console.log('software:', software);

const scripts = (await get('/api/v1/scripts')) as unknown[] | null;
if (scripts) console.log('scripts:', scripts.length);

const audit = (await get('/api/v1/audit')) as { total: number } | null;
if (audit) console.log('audit entries:', audit.total);

const users = (await get('/api/v1/users')) as unknown[] | null;
if (users) console.log('users:', users.length);

const extra = [
	'/api/v1/alerts/meta',
	'/api/v1/enrollment',
	'/api/v1/settings',
	'/api/v1/automations/options',
	'/api/v1/schedules/options',
	'/api/v1/software/options',
	'/api/v1/software/detail?tab=updates',
	'/api/v1/software/detail?tab=versions',
	'/api/v1/software/detail?tab=inventory',
	'/api/v1/software/detail?tab=policies'
];
for (const path of extra) {
	const row = (await get(path)) as Record<string, unknown> | null;
	if (row) console.log('extra ok:', path, Object.keys(row).slice(0, 5).join(','));
}

const firstDevice = (devices as { items: { id: string }[] } | null)?.items[0];
if (firstDevice) {
	const detail = (await get(`/api/v1/devices/${firstDevice.id}?range=6h`)) as {
		options?: { rooms?: unknown[]; groups?: unknown[] };
		can?: Record<string, boolean>;
	} | null;
	if (detail) {
		console.log(
			'device options:',
			detail.options?.rooms?.length,
			'groups',
			detail.options?.groups?.length,
			'can',
			detail.can
		);
	}
}

const schoolList = (await get('/api/v1/schools')) as { schools: { id: string }[] } | null;
if (schoolList?.schools[0]) {
	const detail = (await get(`/api/v1/schools/${schoolList.schools[0].id}`)) as {
		rooms?: unknown[];
		groups?: unknown[];
		boards?: unknown[];
	} | null;
	if (detail)
		console.log(
			'school detail:',
			detail.rooms?.length,
			'rooms',
			detail.groups?.length,
			'groups',
			detail.boards?.length,
			'boards'
		);
}

const scheduleList = (await get('/api/v1/schedules')) as { id: string }[] | null;
if (firstDevice && scheduleList?.length) {
	const effective = (await get(`/api/v1/schedules/effective?board=${firstDevice.id}`)) as {
		winner?: { name?: string } | null;
	} | null;
	if (effective) console.log('effective schedule:', effective.winner?.name ?? 'none');
}

console.log(process.exitCode ? 'SMOKE FAILED' : 'SMOKE OK');

export {};
