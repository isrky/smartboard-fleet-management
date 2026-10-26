// Power schedules are part of the automation area now. Keep the old URL working for bookmarks and
// links: redirect to the schedules tab, carrying the "which schedule applies" board selection.
import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => {
	const q = new URLSearchParams({ tab: 'schedules' });
	const board = url.searchParams.get('board');
	if (board) q.set('board', board);
	redirect(308, `/automation?${q}`);
};
