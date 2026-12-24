// Group colour names (daisyUI tokens). Kept out of model.ts so servers without Vite can import it.
export const groupColors = [
	'neutral',
	'primary',
	'secondary',
	'accent',
	'info',
	'success',
	'warning',
	'error'
] as const;
export type GroupColor = (typeof groupColors)[number];
