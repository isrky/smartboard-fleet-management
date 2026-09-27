// Small helper for `use:enhance` on admin forms: toast on success, translated toast on failure.
import type { SubmitFunction } from '@sveltejs/kit';
import { toasts } from '$lib/toast.svelte';

type Data = Record<string, unknown> | undefined;

export function submitWithToast(opts: {
	/** Toast text on success (omit for no toast). */
	success?: (data: Data) => string | null;
	/** Translate a failure code (`fail(400, { error })`) into text. */
	error: (code: string | undefined) => string;
	onSuccess?: (data: Data) => void;
	pending?: (busy: boolean) => void;
	/** Reset the form after success (default true). */
	reset?: boolean;
}): SubmitFunction {
	return () => {
		opts.pending?.(true);
		return async ({ result, update }) => {
			opts.pending?.(false);
			if (result.type === 'success') {
				await update({ reset: opts.reset ?? true });
				const text = opts.success?.(result.data);
				if (text) toasts.push('success', text);
				opts.onSuccess?.(result.data);
			} else if (result.type === 'failure') {
				await update({ reset: false });
				const code = result.data?.error;
				toasts.push('error', opts.error(typeof code === 'string' ? code : undefined));
			} else if (result.type === 'error') {
				toasts.push('error', opts.error(undefined));
			} else {
				await update();
			}
		};
	};
}
