// Minimal typings for the parts of noVNC's RFB class we use (the package ships no types).
// See node_modules/@novnc/novnc/docs/API.md.
declare module '@novnc/novnc' {
	export type RFBOptions = {
		shared?: boolean;
		credentials?: { username?: string; password?: string; target?: string };
		repeaterID?: string;
		wsProtocols?: string[];
	};

	export default class RFB extends EventTarget {
		constructor(target: HTMLElement, urlOrChannel: string | WebSocket, options?: RFBOptions);
		viewOnly: boolean;
		scaleViewport: boolean;
		clipViewport: boolean;
		resizeSession: boolean;
		focusOnClick: boolean;
		showDotCursor: boolean;
		background: string;
		qualityLevel: number;
		compressionLevel: number;
		readonly capabilities: { power: boolean };
		disconnect(): void;
		sendCtrlAltDel(): void;
		sendCredentials(credentials: { username?: string; password?: string; target?: string }): void;
		focus(options?: FocusOptions): void;
		blur(): void;
	}
}
