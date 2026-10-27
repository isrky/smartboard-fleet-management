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
	// The agent could not start x11vnc / the shell; that is a start failure, not a refusal.
	if (reason === 'vnc_unavailable' || reason === 'pty_unavailable')
		return { text: m.devices_rd_err_start(), problem: true };
	if (code === 4500 || reason.includes('refused') || reason.includes('denied'))
		return { text: m.devices_rd_err_refused({ reason: reason || '—' }), problem: true };
	if (code === 4401 || code === 4403) return { text: m.devices_rd_err_ticket(), problem: true };
	if (!everConnected) return { text: m.devices_rd_err_unreachable(), problem: true };
	return { text: m.devices_rd_err_lost({ reason: reason || String(code) }), problem: true };
}

// Whether a close looks like a transient drop worth retrying, rather than a deliberate end (user,
// consent, bad ticket, busy session, offline board, unsupported display).
export function isRetryableClose(code: number, reason: string): boolean {
	const r = reason.toLowerCase();
	// Clean, reasonless close: the other side decided to end the session.
	if (code === 1000 && !reason) return false;
	if (r === 'user' || r === 'browser_closed') return false;
	if (r === 'shell_exited' || r === 'device offline') return false;
	if (code === 4401 || code === 4403) return false; // ticket invalid/expired
	if (code === 4404 || code === 4409) return false; // board offline / session busy
	if (
		['refused', 'denied', 'wayland_unsupported', 'no_display', 'security', 'credentials'].some(
			(s) => r.includes(s)
		)
	)
		return false;
	// Everything else is worth another attempt: network drops (1006), agent reconnects (1011),
	// gateway restarts (1012), and the gateway/agent closing a tunnel because x11vnc stopped
	// (1000 + vnc_closed/vnc_error/agent_disconnected, or 4500 + vnc_unavailable). A fresh session
	// starts a new x11vnc, so the board usually comes right back.
	return true;
}
