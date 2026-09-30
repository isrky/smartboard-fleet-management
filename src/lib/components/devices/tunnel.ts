// Shared by the remote desktop and terminal tabs: turn gateway/agent close codes and reasons
// into something a technician can act on.
import { m } from '$lib/paraglide/messages';

export function explainTunnelClose(
	code: number,
	reason: string,
	everConnected: boolean
): { text: string; problem: boolean } {
	if (code === 1000 && !reason) return { text: m.devices_rd_ended(), problem: false };
	if (reason === 'browser_closed' || reason === 'user')
		return { text: m.devices_rd_ended(), problem: false };
	if (reason === 'shell_exited') return { text: m.devices_term_exited(), problem: false };
	if (code === 4404 || reason === 'device offline')
		return { text: m.devices_rd_err_offline(), problem: true };
	if (code === 4409) return { text: m.devices_rd_err_busy(), problem: true };
	if (reason.includes('wayland_unsupported'))
		return { text: m.devices_rd_err_wayland(), problem: true };
	if (code === 4500 || reason.includes('refused') || reason.includes('denied'))
		return { text: m.devices_rd_err_refused({ reason: reason || '—' }), problem: true };
	if (code === 4401 || code === 4403) return { text: m.devices_rd_err_ticket(), problem: true };
	if (!everConnected) return { text: m.devices_rd_err_unreachable(), problem: true };
	return { text: m.devices_rd_err_lost({ reason: reason || String(code) }), problem: true };
}

// Whether a close after a working session looks like a network drop worth retrying, rather than
// a deliberate end (user, consent, ticket, busy, offline board, unsupported display).
export function isRetryableClose(code: number, reason: string): boolean {
	if (code === 1000 || reason === 'browser_closed' || reason === 'user') return false;
	if (reason === 'shell_exited' || reason === 'device offline') return false;
	if ([4401, 4403, 4404, 4409, 4500].includes(code)) return false;
	return !['refused', 'denied', 'wayland_unsupported'].some((r) => reason.includes(r));
}
